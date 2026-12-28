import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import type { Env } from '../../env';
import type { EventAppearance } from '../../../shared/event-appearance';
import {
  calendarFile,
  type CalendarEvent,
} from '../../../shared/event-calendar';
export {
  originalAppearance,
  parseAppearance,
} from '../../../shared/event-appearance';
import { PhotoError, avatarVersionColumn, processPhoto } from '../../photos';
import {
  readPhoto,
  releaseStorage,
  reservePhoto,
  reserveStorage,
} from '../../photos/storage';
import {
  EVENT_OVER_AFTER,
  eventAccess,
  eventResponse,
  invitationTokenHash,
  newInvitationCredential,
} from '../../membership';

const overAt = `COALESCE(e.ends_at,e.starts_at+${EVENT_OVER_AFTER})`;
// Preserve the previous Worker's constrained column across deployment/rollback.
// Use the same effective value for reads, creation retries and save guards.
const eventFont = (alias: 'event' | 'e') =>
  `COALESCE(${alias}.font_pairing_v2,CASE ${alias}.font_pairing
    WHEN 'poster' THEN 'bungee-shade' WHEN 'rounded' THEN 'fascinate-inline'
    WHEN 'geometric' THEN 'monoton' ELSE ${alias}.font_pairing END)`;
// The same for themes: retired color themes map to their closest theme.
const eventTheme = (alias: 'event' | 'e') =>
  `COALESCE(${alias}.theme,CASE ${alias}.color_theme
    WHEN 'pool' THEN 'pool' WHEN 'lilac' THEN 'pool'
    WHEN 'after-hours' THEN 'disco' WHEN 'wine' THEN 'disco'
    WHEN 'evergreen' THEN 'starlight'
    WHEN 'citrus' THEN 'golden-hour' WHEN 'cherry' THEN 'golden-hour' WHEN 'candlelight' THEN 'golden-hour'
    ELSE 'original' END)`;
const blocked = (a: string, b: string) =>
  `EXISTS(SELECT 1 FROM block WHERE (blocker_id=${a} AND target_id=${b}) OR (blocker_id=${b} AND target_id=${a}))`;
// Every read and write rechecks the creator, the viewer, blocks and publication.
const available = `e.state='published'
 AND EXISTS(SELECT 1 FROM membership c WHERE c.user_id=e.creator_id AND c.status='active')`;
const usable = `${available}
 AND EXISTS(SELECT 1 FROM membership vm WHERE vm.user_id=viewer.id AND vm.status='active')
 AND NOT ${blocked('viewer.id', 'e.creator_id')}`;
const hosting = `EXISTS(SELECT 1 FROM event_host WHERE event_id=e.id AND user_id=viewer.id)`;
const answered = `EXISTS(SELECT 1 FROM event_response WHERE event_id=e.id AND user_id=viewer.id)`;
const opened = `EXISTS(SELECT 1 FROM event_access a WHERE a.event_id=e.id AND a.user_id=viewer.id AND a.link_id=e.link_id)`;
// Opening the current link shows the event; answering (or hosting) also shows
// who else answered and the activity log, and outlasts a new link version.
const viewing = `${usable} AND (${hosting} OR ${answered} OR ${opened})`;
const participating = `${usable} AND (${hosting} OR ${answered})`;
const hostOf = `${usable} AND ${hosting}`;
// Hosts, including pending ones, per event; this bounds host fan-out.
export const MAX_EVENT_HOSTS = 10;
const connected = (a: string, b: string) =>
  `EXISTS(SELECT 1 FROM follow WHERE status='accepted'
    AND ((follower_id=${a} AND target_id=${b}) OR (follower_id=${b} AND target_id=${a})))`;
// A pending member invitation is usable only while its sender still hosts,
// both people remain connected and unblocked, and its event link is current.
const memberInvitation = `EXISTS(SELECT 1 FROM event_host_member_invite i
  JOIN event_host h ON h.event_id=i.event_id AND h.user_id=i.invited_by
  JOIN membership im ON im.user_id=i.invited_by AND im.status='active'
  JOIN avatar ia ON ia.user_id=i.invited_by
  WHERE i.event_id=e.id AND i.user_id=viewer.id AND i.link_id=e.link_id
    AND ${connected('i.invited_by', 'viewer.id')}
    AND NOT ${blocked('i.invited_by', 'viewer.id')}
    AND NOT ${blocked('i.invited_by', 'e.creator_id')})`;
const promotable = `e.cancelled_at IS NULL AND ${overAt}>?
 AND EXISTS(SELECT 1 FROM avatar WHERE user_id=viewer.id)
 AND ${memberInvitation}
 AND (SELECT COUNT(*) FROM event_host WHERE event_id=e.id)<${MAX_EVENT_HOSTS}`;

export type ResponseStatus = 'going' | 'maybe' | 'declined';
export const statuses: readonly ResponseStatus[] = [
  'going',
  'maybe',
  'declined',
];
export function parseStatus(value: unknown): ResponseStatus | null {
  return statuses.includes(value as ResponseStatus)
    ? (value as ResponseStatus)
    : null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function validId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}
export function validLinkToken(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9]{48}$/.test(value);
}

export type EventDetails = {
  title: string;
  description: string;
  location: string;
  startsAt: number;
  endsAt: number | null;
  timeZone: string;
};
const earliest = Date.UTC(2000, 0, 1);
const latest = Date.UTC(2100, 0, 1);
function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export function parseDetails(value: unknown): EventDetails | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const { title, description, location, startsAt, endsAt, timeZone } = input;
  if (
    typeof title !== 'string' ||
    typeof description !== 'string' ||
    typeof location !== 'string' ||
    typeof timeZone !== 'string' ||
    !Number.isSafeInteger(startsAt) ||
    (endsAt !== null && !Number.isSafeInteger(endsAt))
  )
    return null;
  const start = startsAt as number;
  const end = endsAt as number | null;
  const details = {
    title: title.trim(),
    description: description.trim(),
    location: location.trim(),
    startsAt: start,
    endsAt: end,
    timeZone,
  };
  return details.title &&
    details.title.length <= 120 &&
    details.description.length <= 4000 &&
    details.location.length <= 300 &&
    timeZone.length <= 64 &&
    validTimeZone(timeZone) &&
    start >= earliest &&
    start < latest &&
    (end === null || (end > start && end <= start + 30 * 86400000))
    ? details
    : null;
}

export async function createEvent(
  env: Env,
  actor: string,
  id: string,
  details: EventDetails,
  appearance: EventAppearance,
): Promise<'pending' | 'published' | 'conflict' | 'limit'> {
  const prior = await existingEvent(env.DB, id, actor, details, appearance);
  if (prior) return prior;
  const credential = await newInvitationCredential();
  const now = Date.now();
  // Creating, hosting and the creation allowance commit together; a retry with
  // the same ID, details and appearance converges on the first write.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO event(id,creator_id,title,description,location,starts_at,ends_at,time_zone,theme,font_pairing_v2,link_id,link_hash,link_encrypted,created_at)
      SELECT ?,m.user_id,?,?,?,?,?,?,?,?,?,?,?,? FROM membership m JOIN avatar a ON a.user_id=m.user_id
      WHERE m.user_id=? AND m.status='active'
        AND (SELECT COUNT(*) FROM event WHERE creator_id=m.user_id AND created_at>?)<10
      ON CONFLICT DO NOTHING`,
    ).bind(
      id,
      details.title,
      details.description,
      details.location,
      details.startsAt,
      details.endsAt,
      details.timeZone,
      appearance.theme,
      appearance.fontPairing,
      crypto.randomUUID(),
      credential.hash,
      await symmetricEncrypt({ key: env.AUTH_SECRET!, data: credential.token }),
      now,
      actor,
      now - 86400000,
    ),
    env.DB.prepare(
      `INSERT INTO event_host(event_id,user_id,created_at)
      SELECT id,creator_id,created_at FROM event WHERE id=? AND creator_id=? AND state='pending'
      ON CONFLICT DO NOTHING`,
    ).bind(id, actor),
  ]);
  return (
    (await existingEvent(env.DB, id, actor, details, appearance)) ?? 'limit'
  );
}
async function existingEvent(
  db: D1Database,
  id: string,
  actor: string,
  details: EventDetails,
  appearance: EventAppearance,
) {
  const row = await db
    .prepare(
      `SELECT creator_id AS creator,state,title,description,location,starts_at AS startsAt,
      ends_at AS endsAt,time_zone AS timeZone,${eventTheme('event')} AS theme,
      ${eventFont('event')} AS fontPairing FROM event WHERE id=?`,
    )
    .bind(id)
    .first<
      EventDetails & EventAppearance & { creator: string; state: string }
    >();
  if (!row) return null;
  return row.creator === actor &&
    row.state !== 'deleted' &&
    row.title === details.title &&
    row.description === details.description &&
    row.location === details.location &&
    row.startsAt === details.startsAt &&
    row.endsAt === details.endsAt &&
    row.timeZone === details.timeZone &&
    row.theme === appearance.theme &&
    row.fontPairing === appearance.fontPairing
    ? (row.state as 'pending' | 'published')
    : 'conflict';
}

// Hosts upload a cover photo for a pending event or replace a published one.
export async function saveEventPhoto(
  env: Env,
  actor: string,
  id: string,
  upload: string,
  request: Request,
) {
  if (!env.IMAGES)
    throw new PhotoError('Photo processing is unavailable.', 503);
  const host = await env.DB.prepare(
    `WITH viewer AS (SELECT ? AS id) SELECT e.id FROM event e CROSS JOIN viewer
    WHERE e.id=? AND e.state IN ('pending','published') AND e.cancelled_at IS NULL
      AND EXISTS(SELECT 1 FROM membership vm WHERE vm.user_id=viewer.id AND vm.status='active')
      AND ${hosting}`,
  )
    .bind(actor, id)
    .first();
  if (!host) return 'missing';
  const state = await reservePhoto(env.DB, actor, `event/${upload}`, 2);
  if (state !== 'reserved') return state;
  try {
    const photo = await processPhoto(env.IMAGES, await readPhoto(request));
    const thumbnail =
      photo.width <= 480 && photo.height <= 480
        ? photo
        : await processPhoto(env.IMAGES, photo.bytes, 480);
    const key = `events/${crypto.randomUUID()}.webp`;
    const thumbnailKey =
      thumbnail === photo ? key : `events/${crypto.randomUUID()}.webp`;
    // Each storage reservation records cleanup intent before R2 receives bytes.
    await reserveStorage(env.DB, actor, key, photo.bytes.length);
    await env.PHOTOS.put(key, photo.bytes, {
      httpMetadata: { contentType: 'image/webp' },
    });
    if (thumbnailKey !== key) {
      await reserveStorage(env.DB, actor, thumbnailKey, thumbnail.bytes.length);
      await env.PHOTOS.put(thumbnailKey, thumbnail.bytes, {
        httpMetadata: { contentType: 'image/webp' },
      });
    }
    const now = Date.now();
    // The old cover is queued only when the replacement below will apply.
    const replaceable = `id=? AND state IN ('pending','published') AND cancelled_at IS NULL
      AND EXISTS(SELECT 1 FROM event_host h JOIN membership m ON m.user_id=h.user_id AND m.status='active'
        WHERE h.event_id=event.id AND h.user_id=?)`;
    const saved = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO photo_cleanup(object_key,not_before) SELECT object_key,? FROM event
        WHERE ${replaceable} AND object_key IS NOT NULL ON CONFLICT DO NOTHING`,
      ).bind(now, id, actor),
      env.DB.prepare(
        `INSERT INTO photo_cleanup(object_key,not_before) SELECT thumbnail_key,? FROM event
        WHERE ${replaceable} AND thumbnail_key IS NOT NULL ON CONFLICT DO NOTHING`,
      ).bind(now, id, actor),
      env.DB.prepare(
        `UPDATE event SET state='published',object_key=?,thumbnail_key=?,width=?,height=?
        WHERE ${replaceable}`,
      ).bind(key, thumbnailKey, photo.width, photo.height, id, actor),
      env.DB.prepare(
        "UPDATE photo_attempt SET state=CASE WHEN EXISTS(SELECT 1 FROM event WHERE id=? AND object_key=?) THEN 'done' ELSE 'failed' END WHERE id=?",
      ).bind(id, key, `${actor}:event/${upload}`),
      env.DB.prepare(
        'DELETE FROM photo_cleanup WHERE object_key IN (?,?) AND EXISTS(SELECT 1 FROM event WHERE id=? AND object_key=? AND thumbnail_key=?)',
      ).bind(key, thumbnailKey, id, key, thumbnailKey),
    ]);
    return saved[2].meta.changes ? 'done' : 'missing';
  } catch (error) {
    await env.DB.prepare(
      "UPDATE photo_attempt SET state='failed' WHERE id=? AND state='pending'",
    )
      .bind(`${actor}:event/${upload}`)
      .run();
    throw error;
  }
}

type EventRow = EventDetails &
  EventAppearance & {
    id: string;
    cancelledAt: number | null;
    width: number;
    height: number;
  };
const listColumns = `e.id,e.title,e.location,e.starts_at AS startsAt,
 e.ends_at AS endsAt,e.time_zone AS timeZone,e.cancelled_at AS cancelledAt,e.width,e.height,
 ${eventTheme('e')} AS theme,${eventFont('e')} AS fontPairing`;
const detailColumns = `${listColumns},e.description`;
type ListRow = Omit<EventRow, 'description'>;
function publicSummary(row: ListRow) {
  const { cancelledAt, theme, fontPairing, ...details } = row;
  return {
    ...details,
    appearance: { theme, fontPairing },
    cancelled: cancelledAt !== null,
    thumbnailUrl: `/media/events/${row.id}?size=thumb`,
  };
}
function publicDetails({ description, ...row }: EventRow) {
  return {
    ...publicSummary(row),
    description,
    over: (row.endsAt ?? row.startsAt + EVENT_OVER_AFTER) <= Date.now(),
    photoUrl: `/media/events/${row.id}`,
  };
}
type Host = {
  handle: string;
  displayName: string;
  hasAvatar: boolean;
  avatar: string | null;
  // The creator always stays a host; other hosts can be removed or leave.
  isCreator: boolean;
  isViewer: boolean;
};
type Flag = 'hasAvatar' | 'isCreator' | 'isViewer';
async function hosts(db: D1Database, id: string, viewer: string) {
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT p.handle,p.display_name AS displayName,
      EXISTS(SELECT 1 FROM avatar a WHERE a.user_id=h.user_id) AS hasAvatar,
      ${avatarVersionColumn('h.user_id')} AS avatar,
      h.user_id=(SELECT creator_id FROM event WHERE id=h.event_id) AS isCreator,
      h.user_id=viewer.id AS isViewer
      FROM event_host h CROSS JOIN viewer JOIN profile p ON p.user_id=h.user_id
      JOIN membership m ON m.user_id=h.user_id AND m.status='active'
      WHERE h.event_id=? AND NOT ${blocked('viewer.id', 'h.user_id')}
      ORDER BY h.created_at,h.user_id LIMIT ${MAX_EVENT_HOSTS}`,
    )
    .bind(viewer, id)
    .all<Omit<Host, Flag> & Record<Flag, number>>();
  return rows.results.map((row) => ({
    ...row,
    hasAvatar: Boolean(row.hasAvatar),
    isCreator: Boolean(row.isCreator),
    isViewer: Boolean(row.isViewer),
  }));
}
type HostMember = {
  id: string;
  handle: string;
  displayName: string;
  avatar: string;
  hasAvatar: true;
};
async function pendingHosts(db: D1Database, id: string, viewer: string) {
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT p.user_id AS id,p.handle,p.display_name AS displayName,substr(a.object_key,9,12) AS avatar
    FROM event e CROSS JOIN viewer JOIN event_host_member_invite i ON i.event_id=e.id
    JOIN profile p ON p.user_id=i.user_id JOIN avatar a ON a.user_id=i.user_id
    JOIN membership m ON m.user_id=i.user_id AND m.status='active'
    WHERE e.id=? AND ${hostOf} AND NOT ${blocked('viewer.id', 'i.user_id')}
    ORDER BY i.created_at,i.user_id LIMIT ${MAX_EVENT_HOSTS}`,
    )
    .bind(viewer, id)
    .all<Omit<HostMember, 'hasAvatar'>>();
  return rows.results.map((row) => ({ ...row, hasAvatar: true as const }));
}
// Search only the actor's accepted connections, with indexed relationship
// lookups, literal name matching and explicit pages of twenty.
export async function hostCandidates(
  db: D1Database,
  actor: string,
  id: string,
  query: string,
  after: string,
) {
  const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id), connections AS (
      SELECT target_id AS id FROM follow CROSS JOIN viewer WHERE follower_id=viewer.id AND status='accepted'
      UNION SELECT follower_id FROM follow CROSS JOIN viewer WHERE target_id=viewer.id AND status='accepted'
    ) SELECT p.user_id AS id,p.handle,p.display_name AS displayName,substr(a.object_key,9,12) AS avatar
    FROM connections c JOIN profile p ON p.user_id=c.id JOIN avatar a ON a.user_id=c.id
    JOIN membership m ON m.user_id=c.id AND m.status='active' CROSS JOIN viewer
    JOIN event e ON e.id=? WHERE ${hostOf} AND e.cancelled_at IS NULL AND ${overAt}>?
      AND EXISTS(SELECT 1 FROM avatar WHERE user_id=viewer.id)
      AND p.handle>? AND (p.handle LIKE ? ESCAPE '\\' OR p.display_name LIKE ? ESCAPE '\\')
      AND NOT ${blocked('viewer.id', 'c.id')} AND NOT ${blocked('e.creator_id', 'c.id')}
      AND NOT EXISTS(SELECT 1 FROM event_host WHERE event_id=e.id AND user_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM event_host_member_invite WHERE event_id=e.id AND user_id=c.id)
    ORDER BY p.handle LIMIT 21`,
    )
    .bind(actor, id, Date.now(), after, pattern, pattern)
    .all<Omit<HostMember, 'hasAvatar'>>();
  const items = rows.results
    .slice(0, 20)
    .map((row) => ({ ...row, hasAvatar: true as const }));
  return {
    items,
    next: rows.results.length > 20 ? items.at(-1)!.handle : null,
  };
}
const visibleResponder = `JOIN membership rm ON rm.user_id=r.user_id AND rm.status='active'
 JOIN profile rp ON rp.user_id=r.user_id`;

type DetailRow = EventRow & {
  isHost: number;
  isCreator: number;
  hostInvited: number;
  hostInviter: string | null;
  response: ResponseStatus | null;
  link: string | null;
} & Record<ResponseStatus, number | null>;
function eventRead(
  db: D1Database,
  viewer: string,
  target: { id: string } | { linkHash: string },
) {
  return db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT ${detailColumns},
      ${hosting} AS isHost,e.creator_id=viewer.id AS isCreator,
      NOT ${hosting} AND ${promotable} AS hostInvited,
      (SELECT p.display_name FROM event_host_member_invite i JOIN profile p ON p.user_id=i.invited_by
        WHERE i.event_id=e.id AND i.user_id=viewer.id) AS hostInviter,
      (SELECT status FROM event_response WHERE event_id=e.id AND user_id=viewer.id) AS response,
      e.link_encrypted AS link,
      ${statuses
        .map(
          (
            status,
          ) => `CASE WHEN ${hosting} OR ${answered} THEN (SELECT COUNT(*) FROM event_response r ${visibleResponder}
        WHERE r.event_id=e.id AND r.status='${status}' AND NOT ${blocked('viewer.id', 'r.user_id')}) END AS ${status}`,
        )
        .join(',')}
      FROM event e CROSS JOIN viewer WHERE ${'id' in target ? 'e.id' : 'e.link_hash'}=? AND ${viewing}`,
    )
    .bind(viewer, Date.now(), 'id' in target ? target.id : target.linkHash);
}
// Accepting is retry-safe: the pending invitation goes once its member is a host.
export async function acceptHosting(
  db: D1Database,
  viewer: string,
  id: string,
) {
  const now = Date.now();
  const [, , , host] = await db.batch([
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) INSERT INTO event_host(event_id,user_id,created_at)
        SELECT e.id,viewer.id,? FROM event e CROSS JOIN viewer
        WHERE e.id=? AND ${viewing} AND ${promotable}
        ON CONFLICT DO NOTHING`,
      )
      .bind(viewer, now, id, now),
    db
      .prepare(
        `DELETE FROM event_host_member_invite WHERE event_id=? AND user_id=?
        AND EXISTS(SELECT 1 FROM event_host WHERE event_id=? AND user_id=?)`,
      )
      .bind(id, viewer, id, viewer),
    // A new host has accepted, so later invitations notify normally again.
    db
      .prepare(
        `UPDATE event_access SET hosting_declined_at=NULL WHERE event_id=? AND user_id=?
        AND hosting_declined_at IS NOT NULL
        AND EXISTS(SELECT 1 FROM event_host WHERE event_id=? AND user_id=?)`,
      )
      .bind(id, viewer, id, viewer),
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) SELECT 1 AS host FROM event e CROSS JOIN viewer
        WHERE e.id=? AND ${hostOf}`,
      )
      .bind(viewer, id),
  ]);
  return host.results.length > 0;
}
// Declining removes only the member's own invitation; shared guest access stays.
// It is remembered on that access, so a later invitation to this event arrives
// in Activity without an alert.
export async function declineHosting(
  db: D1Database,
  viewer: string,
  id: string,
) {
  await db.batch([
    db
      .prepare(
        `UPDATE event_access SET hosting_declined_at=? WHERE event_id=? AND user_id=?
        AND EXISTS(SELECT 1 FROM event_host_member_invite WHERE event_id=? AND user_id=?)`,
      )
      .bind(Date.now(), id, viewer, id, viewer),
    db
      .prepare(
        'DELETE FROM event_host_member_invite WHERE event_id=? AND user_id=?',
      )
      .bind(id, viewer),
  ]);
}

// Return only portrait data and the combined headcount, never a pageable list.
async function previewGuests(db: D1Database, viewer: string, id: string) {
  const { results } = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id)
     SELECT COUNT(*) OVER () AS total, substr(trim(rp.display_name),1,1) AS initial,
       CASE WHEN EXISTS(SELECT 1 FROM avatar WHERE user_id=r.user_id) THEN rp.handle END AS avatarHandle,
       ${avatarVersionColumn('r.user_id')} AS avatar
     FROM event e CROSS JOIN viewer JOIN event_response r ON r.event_id=e.id ${visibleResponder}
     WHERE e.id=? AND ${viewing} AND r.status IN ('going','maybe')
       AND NOT ${blocked('viewer.id', 'r.user_id')}
     ORDER BY r.status,r.updated_at DESC,r.user_id DESC LIMIT 12`,
    )
    .bind(viewer, id)
    .all<{
      total: number;
      initial: string;
      avatarHandle: string | null;
      avatar: string | null;
    }>();
  return {
    total: results[0]?.total ?? 0,
    portraits: results.map(({ initial, avatarHandle, avatar }) => ({
      initial,
      avatarHandle,
      avatar,
    })),
  };
}

export async function findEvent(env: Env, viewer: string, id: string) {
  const row = await eventRead(env.DB, viewer, { id }).first<DetailRow>();
  return eventView(env, viewer, row);
}

// Record the current link version and read the authorized event in one
// transaction. Hosts and repeat visitors may legitimately write no rows.
export async function openEvent(env: Env, viewer: string, token: string) {
  const target = { linkHash: await invitationTokenHash(token) };
  const [, read] = await env.DB.batch<DetailRow>([
    eventAccess(env.DB, viewer, target),
    eventRead(env.DB, viewer, target),
  ]);
  return eventView(env, viewer, read.results[0] ?? null);
}

async function eventView(env: Env, viewer: string, row: DetailRow | null) {
  if (!row) return null;
  const {
    isHost,
    isCreator,
    hostInvited,
    hostInviter,
    response,
    link,
    going,
    maybe,
    declined,
    ...event
  } = row;
  const [eventHosts, guestPreview, pendingHostMembers, url] = await Promise.all(
    [
      hosts(env.DB, event.id, viewer),
      !isHost && !response ? previewGuests(env.DB, viewer, event.id) : null,
      isHost ? pendingHosts(env.DB, event.id, viewer) : [],
      linkUrl(env, link),
    ],
  );
  return {
    ...publicDetails(event),
    hosts: eventHosts,
    // Older loaded clients expect a string array; never put member objects in it.
    pendingHosts: [],
    guestPreview,
    pendingHostMembers,
    // Only hosts and people who answered see how others answered.
    counts:
      going === null || maybe === null || declined === null
        ? null
        : { going, maybe, declined },
    // Everyone who can see the event can share its one URL. There is none when
    // the credential cannot be recovered (after a restore quarantine).
    url,
    viewer: {
      isHost: Boolean(isHost),
      isCreator: Boolean(isCreator),
      // A connected host invited this member; they can accept or decline.
      hostInvited: Boolean(hostInvited),
      // The inviting host's name, only while the invitation is usable.
      hostInvitedBy: hostInvited ? hostInviter : null,
      response,
    },
  };
}

export async function eventCalendar(env: Env, viewer: string, id: string) {
  const event = await env.DB.prepare(
    `WITH viewer AS (SELECT ? AS id)
      SELECT e.id,e.title,e.description,e.location,e.starts_at AS startsAt,
        e.ends_at AS endsAt,e.time_zone AS timeZone
      FROM event e CROSS JOIN viewer
      WHERE e.id=? AND ${viewing} AND e.cancelled_at IS NULL`,
  )
    .bind(viewer, id)
    .first<CalendarEvent>();
  return event ? calendarFile(event, env.APP_ORIGIN, Date.now()) : null;
}

// Sending an invitation also shares ordinary guest access, so it appears in
// the recipient's Events list. Membership attribution is never changed.
export async function addHost(
  db: D1Database,
  actor: string,
  id: string,
  userId: string,
) {
  const now = Date.now();
  const eligible = `${hostOf} AND e.cancelled_at IS NULL AND ${overAt}>?
    AND EXISTS(SELECT 1 FROM avatar WHERE user_id=viewer.id)
    AND EXISTS(SELECT 1 FROM membership WHERE user_id=target.id AND status='active')
    AND EXISTS(SELECT 1 FROM avatar WHERE user_id=target.id)
    AND ${connected('viewer.id', 'target.id')}
    AND NOT ${blocked('viewer.id', 'target.id')} AND NOT ${blocked('e.creator_id', 'target.id')}`;
  const [, , result] = await db.batch([
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id), target AS (SELECT ? AS id)
      INSERT INTO event_host_member_invite(event_id,user_id,invited_by,link_id,created_at)
      SELECT e.id,target.id,viewer.id,e.link_id,? FROM event e CROSS JOIN viewer CROSS JOIN target
      WHERE e.id=? AND ${eligible}
        AND NOT EXISTS(SELECT 1 FROM event_host WHERE event_id=e.id AND user_id=target.id)
        AND (SELECT COUNT(*) FROM event_host WHERE event_id=e.id)
          +(SELECT COUNT(*) FROM event_host_member_invite WHERE event_id=e.id)<${MAX_EVENT_HOSTS}
      ON CONFLICT DO NOTHING`,
      )
      .bind(actor, userId, now, id, now),
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id), target AS (SELECT ? AS id)
      INSERT INTO event_access(event_id,user_id,link_id,created_at)
      SELECT e.id,target.id,e.link_id,? FROM event e CROSS JOIN viewer CROSS JOIN target
      JOIN event_host_member_invite i ON i.event_id=e.id AND i.user_id=target.id AND i.link_id=e.link_id
      WHERE e.id=? AND ${eligible}
      ON CONFLICT(event_id,user_id) DO UPDATE SET link_id=excluded.link_id,created_at=excluded.created_at
      WHERE link_id!=excluded.link_id`,
      )
      .bind(actor, userId, now, id, now),
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id), target AS (SELECT ? AS id)
      SELECT 1 FROM event e CROSS JOIN viewer CROSS JOIN target WHERE e.id=? AND ${eligible}
      AND (EXISTS(SELECT 1 FROM event_host_member_invite WHERE event_id=e.id AND user_id=target.id AND link_id=e.link_id)
        OR EXISTS(SELECT 1 FROM event_host WHERE event_id=e.id AND user_id=target.id))`,
      )
      .bind(actor, userId, id, now),
  ]);
  return result.results.length > 0;
}
// Removing a pending member invitation twice is a successful no-op for hosts.
export async function removePendingHost(
  db: D1Database,
  actor: string,
  id: string,
  userId: string,
) {
  const [, host] = await db.batch([
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) DELETE FROM event_host_member_invite WHERE event_id=? AND user_id=?
      AND EXISTS(SELECT 1 FROM event e CROSS JOIN viewer WHERE e.id=event_host_member_invite.event_id AND ${hostOf})`,
      )
      .bind(actor, id, userId),
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) SELECT 1 FROM event e CROSS JOIN viewer WHERE e.id=? AND ${hostOf}`,
      )
      .bind(actor, id),
  ]);
  return host.results.length > 0;
}
// Any host removes another host except the creator; hosts can also leave.
// Succeeds once that person no longer hosts, so retries converge.
export async function removeHost(
  db: D1Database,
  actor: string,
  id: string,
  handle: string,
) {
  const target = `(SELECT user_id FROM profile WHERE handle=?)`;
  const [, removed] = await db.batch([
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) DELETE FROM event_host WHERE event_id=? AND user_id=${target}
        AND EXISTS(SELECT 1 FROM event e CROSS JOIN viewer WHERE e.id=event_host.event_id
          AND e.creator_id!=event_host.user_id AND (${hostOf} OR viewer.id=event_host.user_id))`,
      )
      .bind(actor, id, handle),
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) SELECT 1 AS removed FROM viewer
        WHERE NOT EXISTS(SELECT 1 FROM event_host WHERE event_id=? AND user_id=${target})
          AND (viewer.id=${target}
            OR EXISTS(SELECT 1 FROM event e WHERE e.id=? AND ${hostOf}))`,
      )
      .bind(actor, id, handle, handle, id),
  ]);
  return removed.results.length > 0;
}

// A link authorizes only the preview before sign-in. Never select private
// details here. Known members still respect blocks with the creator.
const previewable = `${available} AND (? IS NULL OR NOT ${blocked('?', 'e.creator_id')})`;
// Link unfurling deliberately selects only the public title. Never reuse the
// signed-in event view or put private details into the HTML document.
export async function eventShareTitle(
  db: D1Database,
  token: string,
  viewer: string | null = null,
) {
  return db
    .prepare(
      `SELECT e.title FROM event e WHERE e.link_hash=? AND ${previewable}`,
    )
    .bind(await invitationTokenHash(token), viewer, viewer, viewer)
    .first<string>('title');
}

export async function checkLink(
  db: D1Database,
  token: string,
  viewer: string | null = null,
) {
  const row = await db
    .prepare(
      `SELECT e.id,e.title,e.starts_at AS startsAt,e.time_zone AS timeZone,e.width,e.height,
      ${eventTheme('e')} AS theme,${eventFont('e')} AS fontPairing,
      e.cancelled_at IS NULL AND ${overAt}>?
        AND EXISTS(SELECT 1 FROM avatar WHERE user_id=e.creator_id) AS open FROM event e
      WHERE e.link_hash=? AND ${previewable}`,
    )
    .bind(Date.now(), await invitationTokenHash(token), viewer, viewer, viewer)
    .first<
      EventAppearance & {
        id: string;
        title: string;
        startsAt: number;
        timeZone: string;
        width: number;
        height: number;
        open: number;
      }
    >();
  return row
    ? {
        id: row.id,
        open: Boolean(row.open),
        preview: {
          appearance: {
            theme: row.theme,
            fontPairing: row.fontPairing,
          },
          title: row.title,
          date: new Intl.DateTimeFormat('en-US', {
            timeZone: row.timeZone,
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          }).format(row.startsAt),
          width: row.width,
          height: row.height,
        },
      }
    : null;
}

// Fetch the already processed cover thumbnail, rechecking the current link
// even when its immutable bytes are warm in the internal image cache.
export async function eventPreviewMediaKey(
  db: D1Database,
  token: string,
  viewer: string | null = null,
) {
  const row = await db
    .prepare(
      `SELECT e.thumbnail_key AS key FROM event e
    WHERE e.link_hash=? AND ${previewable}`,
    )
    .bind(await invitationTokenHash(token), viewer, viewer, viewer)
    .first<{ key: string }>();
  return row?.key ?? null;
}

// Covers load with the session after the same access checks as a read.
export async function eventMediaKey(
  db: D1Database,
  viewer: string,
  id: string,
  size: 'full' | 'thumb',
) {
  const row = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT e.object_key AS full,e.thumbnail_key AS thumb
      FROM event e CROSS JOIN viewer WHERE e.id=? AND ${viewing}`,
    )
    .bind(viewer, id)
    .first<{ full: string; thumb: string }>();
  return row?.[size] ?? null;
}

export async function respond(
  db: D1Database,
  actor: string,
  id: string,
  status: ResponseStatus,
) {
  const result = await eventResponse(db, actor, id, status).run();
  return result.meta.changes > 0;
}

type Person = {
  handle: string;
  displayName: string;
  hasAvatar: boolean;
  avatar: string | null;
};
const person = (user: string) => `rp.handle,rp.display_name AS displayName,
 EXISTS(SELECT 1 FROM avatar WHERE user_id=${user}) AS hasAvatar,
 ${avatarVersionColumn(user)} AS avatar`;
type Cursor = { time: number; key: string };
export function parseCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  if (value.length > 400) throw new Error('Invalid page.');
  try {
    const cursor = JSON.parse(atob(value)) as Cursor;
    if (
      !Number.isSafeInteger(cursor.time) ||
      cursor.time < 0 ||
      typeof cursor.key !== 'string' ||
      cursor.key.length > 100
    )
      throw new Error();
    return { time: cursor.time, key: cursor.key };
  } catch {
    throw new Error('Invalid page.');
  }
}
const encodeCursor = (cursor: Cursor) => btoa(JSON.stringify(cursor));

export async function listGuests(
  db: D1Database,
  viewer: string,
  id: string,
  status: ResponseStatus,
  cursor: Cursor | null,
) {
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT ${person('r.user_id')},r.updated_at AS time,r.user_id AS key
      FROM event e CROSS JOIN viewer JOIN event_response r ON r.event_id=e.id ${visibleResponder}
      WHERE e.id=? AND ${participating} AND r.status=?
        AND (r.updated_at,r.user_id)<(?,?) AND NOT ${blocked('viewer.id', 'r.user_id')}
      ORDER BY r.updated_at DESC,r.user_id DESC LIMIT 31`,
    )
    .bind(
      viewer,
      id,
      status,
      cursor?.time ?? Number.MAX_SAFE_INTEGER,
      cursor?.key ?? '',
    )
    .all<Omit<Person, 'hasAvatar'> & Cursor & { hasAvatar: number }>();
  const items = rows.results.slice(0, 30);
  const last = items.at(-1);
  return {
    items: items.map(({ time, key, hasAvatar, ...person }) => {
      void time;
      void key;
      return { ...person, hasAvatar: Boolean(hasAvatar) };
    }),
    next:
      rows.results.length > 30 && last
        ? encodeCursor({ time: last.time, key: last.key })
        : null,
  };
}

// A message the viewer may read: undeleted, from an active, unblocked
// member, and for an update blast with an audience, addressed to the viewer's
// current answer unless the viewer hosts or sent it. Hosts read every message.
const readableMessage = `m.deleted_at IS NULL AND m.kind!='changed'
 AND EXISTS(SELECT 1 FROM membership WHERE user_id=m.user_id AND status='active')
 AND NOT ${blocked('viewer.id', 'm.user_id')}
 AND (m.audience IS NULL OR m.user_id=viewer.id
   OR EXISTS(SELECT 1 FROM event_host WHERE event_id=m.event_id AND user_id=viewer.id)
   OR EXISTS(SELECT 1 FROM event_response WHERE event_id=m.event_id AND user_id=viewer.id
     AND instr(','||m.audience||',',','||status||',')>0))`;

// People who like an entry, except inactive ones and those the viewer blocks or
// is blocked by.
const visibleLiker = `JOIN membership lm ON lm.user_id=l.user_id AND lm.status='active'
 WHERE l.event_id=entry.event_id AND l.entry_key=entry.key AND NOT ${blocked('viewer.id', 'l.user_id')}`;
const likeColumns = `(SELECT COUNT(*) FROM event_activity_like l ${visibleLiker}) AS likeCount,
 EXISTS(SELECT 1 FROM event_activity_like WHERE event_id=entry.event_id AND entry_key=entry.key AND user_id=viewer.id) AS liked`;
// One log entry, by its key, where the viewer may read it. Binds the viewer,
// event and key.
const readableEntry = `WITH viewer AS (SELECT ? AS id), target AS (SELECT ? AS event_id,? AS key), entry AS (
  SELECT e.id AS event_id,target.key FROM target JOIN event e ON e.id=target.event_id CROSS JOIN viewer
  WHERE ${participating} AND (
    (substr(target.key,1,2)='m:' AND EXISTS(SELECT 1 FROM event_message m
      WHERE m.id=substr(target.key,3) AND m.event_id=e.id AND ${readableMessage}))
    OR (substr(target.key,1,2)='r:' AND EXISTS(SELECT 1 FROM event_response r ${visibleResponder}
      WHERE r.event_id=e.id AND r.user_id=substr(target.key,3) AND NOT ${blocked('viewer.id', 'r.user_id')}))))`;
export function validEntryKey(key: string) {
  return /^(?:m:[a-f0-9-]{36}|r:[a-zA-Z0-9_-]{1,64})$/.test(key);
}
export async function entryLikeCounts(
  db: D1Database,
  viewer: string,
  id: string,
  key: string,
) {
  return db
    .prepare(`${readableEntry} SELECT ${likeColumns} FROM entry,viewer`)
    .bind(viewer, id, key)
    .first<{ likeCount: number; liked: number }>();
}
export async function setEntryLike(
  db: D1Database,
  viewer: string,
  id: string,
  key: string,
  liked: boolean,
) {
  await (
    liked
      ? db
          .prepare(
            `${readableEntry} INSERT INTO event_activity_like(event_id,entry_key,user_id,created_at)
            SELECT entry.event_id,entry.key,viewer.id,? FROM entry,viewer WHERE true ON CONFLICT DO NOTHING`,
          )
          .bind(viewer, id, key, Date.now())
      : db
          .prepare(
            `${readableEntry} DELETE FROM event_activity_like WHERE user_id=(SELECT id FROM viewer)
            AND (event_id,entry_key) IN (SELECT event_id,key FROM entry)`,
          )
          .bind(viewer, id, key)
  ).run();
  return entryLikeCounts(db, viewer, id, key);
}
export async function entryLikePage(
  db: D1Database,
  viewer: string,
  id: string,
  key: string,
  after: string,
) {
  const rows = await db
    .prepare(
      `${readableEntry} SELECT ${person('l.user_id')} FROM entry CROSS JOIN viewer
      CROSS JOIN event_activity_like l JOIN profile rp ON rp.user_id=l.user_id ${visibleLiker} AND rp.handle>?
      ORDER BY rp.handle LIMIT 21`,
    )
    .bind(viewer, id, key, after)
    .all<Omit<Person, 'hasAvatar'> & { hasAvatar: number }>();
  return {
    items: rows.results
      .slice(0, 20)
      .map((row) => ({ ...row, hasAvatar: Boolean(row.hasAvatar) })),
    next: rows.results.length > 20 ? rows.results[19].handle : null,
  };
}

// Answers (latest per guest) and messages, newest first. Each side reads at
// most one page through its own index before the merge.
export async function eventLog(
  db: D1Database,
  viewer: string,
  id: string,
  cursor: Cursor | null,
) {
  const time = cursor?.time ?? Number.MAX_SAFE_INTEGER;
  const key = cursor?.key ?? '';
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id), allowed AS MATERIALIZED (
        SELECT e.id FROM event e CROSS JOIN viewer WHERE e.id=? AND ${participating}
      ), answers AS MATERIALIZED (
        SELECT 'response' AS kind,NULL AS id,r.status AS status,'' AS body,r.updated_at AS time,
          'r:'||r.user_id AS key,${person('r.user_id')},0 AS canDelete,0 AS blast,NULL AS audience,
          NULL AS photoWidth,NULL AS photoHeight
        FROM allowed CROSS JOIN event_response r ON r.event_id=allowed.id CROSS JOIN viewer ${visibleResponder}
        WHERE (r.updated_at,'r:'||r.user_id)<(?,?) AND NOT ${blocked('viewer.id', 'r.user_id')}
        ORDER BY r.updated_at DESC,r.user_id DESC LIMIT 21
      ), messages AS MATERIALIZED (
        SELECT m.kind,m.id,NULL AS status,m.body,m.created_at AS time,'m:'||m.id AS key,
          ${person('m.user_id')},
          m.kind='message' AND (m.user_id=viewer.id OR EXISTS(SELECT 1 FROM event_host WHERE event_id=m.event_id AND user_id=viewer.id)) AS canDelete,
          m.blast,m.audience,
          CASE WHEN m.photo_key IS NOT NULL THEN m.photo_width END AS photoWidth,
          CASE WHEN m.photo_key IS NOT NULL THEN m.photo_height END AS photoHeight
        FROM allowed CROSS JOIN event_message m ON m.event_id=allowed.id CROSS JOIN viewer
        JOIN profile rp ON rp.user_id=m.user_id
        WHERE ${readableMessage} AND (m.created_at,'m:'||m.id)<(?,?)
        ORDER BY m.created_at DESC,m.id DESC LIMIT 21
      ), entry AS MATERIALIZED (
        SELECT allowed.id AS event_id,merged.* FROM allowed
        CROSS JOIN (SELECT * FROM answers UNION ALL SELECT * FROM messages) merged
        ORDER BY time DESC,key DESC LIMIT 21
      ) SELECT entry.*,${likeColumns} FROM entry,viewer ORDER BY time DESC,key DESC`,
    )
    .bind(viewer, id, time, key, time, key)
    .all<
      {
        kind: 'response' | 'message' | 'cancelled';
        id: string | null;
        status: ResponseStatus | null;
        body: string;
        time: number;
        key: string;
        hasAvatar: number;
        canDelete: number;
        blast: number;
        audience: string | null;
        photoWidth: number | null;
        photoHeight: number | null;
        event_id: string;
        likeCount: number;
        liked: number;
      } & Omit<Person, 'hasAvatar'>
    >();
  const items = rows.results.slice(0, 20);
  const last = items.at(-1);
  return {
    items: items.map(
      ({
        key,
        time,
        hasAvatar,
        canDelete,
        blast,
        audience,
        photoWidth,
        photoHeight,
        event_id: eventId,
        ...item
      }) => ({
        ...item,
        key,
        createdAt: time,
        hasAvatar: Boolean(hasAvatar),
        canDelete: Boolean(canDelete),
        blast: Boolean(blast),
        audience: audience ? (audience.split(',') as ResponseStatus[]) : null,
        photo:
          item.id && photoWidth && photoHeight
            ? {
                url: `/media/events/${eventId}/messages/${item.id}`,
                width: photoWidth,
                height: photoHeight,
              }
            : null,
      }),
    ),
    next:
      rows.results.length > 20 && last
        ? encodeCursor({ time: last.time, key: last.key })
        : null,
  };
}

export type Message = {
  id: string;
  body: string;
  // A processed upload to attach; ordinary messages only.
  photo: string | null;
};
// A message needs text, a photo, or both.
export function parseMessage(value: unknown): Message | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, body, photo } = value as Record<string, unknown>;
  if (!validId(id) || typeof body !== 'string') return null;
  if (photo !== undefined && photo !== null && !validId(photo)) return null;
  const text = body.trim();
  if (text.length > 2000 || (!text && !photo)) return null;
  return { id, body: text, photo: typeof photo === 'string' ? photo : null };
}
// An update blast's audience as stored: canonical order, NULL for everyone.
export function parseAudience(value: unknown): string | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > 3)
    return undefined;
  const chosen = statuses.filter((status) => value.includes(status));
  if (chosen.length !== value.length) return undefined;
  return chosen.length === statuses.length ? null : chosen.join(',');
}
export async function postMessage(
  db: D1Database,
  actor: string,
  event: string,
  message: Message,
) {
  return writeMessage(db, actor, event, message, false, null);
}

// Update blasts per event per day, across all of its hosts. With at most 500
// answers and ten hosts, this bounds blast email per event to about 1,500 a day.
export const UPDATE_BLASTS_PER_DAY = 3;

// An update blast is a host message marked as a blast, sharing the same atomic
// Activity fan-out, deletion rules and daily allowance. Notification triggers
// queue its push alerts and emails, including the sending host's copy. An
// audience limits it to some answers; hosts always receive it.
export async function sendUpdateBlast(
  db: D1Database,
  actor: string,
  event: string,
  id: string,
  body: string,
  audience: string | null,
) {
  return writeMessage(
    db,
    actor,
    event,
    { id, body, photo: null },
    true,
    audience,
  );
}

// A staged photo is attachable for 50 minutes, well before its cleanup entry
// (an hour after storage) can remove it.
const PHOTO_ATTACH_WINDOW = 50 * 60 * 1000;

async function writeMessage(
  db: D1Database,
  actor: string,
  event: string,
  { id, body, photo }: Message,
  blast: boolean,
  audience: string | null,
) {
  const allowed = blast
    ? `${hostOf} AND e.cancelled_at IS NULL`
    : participating;
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        `WITH viewer AS (SELECT ? AS id)
      INSERT INTO event_message(id,event_id,user_id,kind,body,created_at,blast,audience,photo_key,photo_width,photo_height)
      SELECT ?,e.id,viewer.id,'message',?,?,?,?,u.object_key,u.width,u.height FROM event e CROSS JOIN viewer
      LEFT JOIN event_photo_upload u ON u.user_id=viewer.id AND u.id=? AND u.event_id=e.id
      WHERE e.id=? AND ${allowed}
        AND (? IS NULL OR (u.object_key IS NOT NULL AND u.created_at>?
          AND EXISTS(SELECT 1 FROM stored_object WHERE object_key=u.object_key)))
        AND (SELECT COUNT(*) FROM event_message WHERE user_id=viewer.id AND created_at>?)<100
        AND (?=0 OR (SELECT COUNT(*) FROM event_message WHERE event_id=e.id AND blast=1 AND created_at>?)<${UPDATE_BLASTS_PER_DAY})
      ON CONFLICT DO NOTHING`,
      )
      .bind(
        actor,
        id,
        body,
        now,
        Number(blast),
        audience,
        photo,
        event,
        photo,
        now - PHOTO_ATTACH_WINDOW,
        now - 86400000,
        Number(blast),
        now - 86400000,
      ),
    // The attached photo now lives as long as its message.
    db
      .prepare(
        `DELETE FROM photo_cleanup WHERE object_key=(SELECT photo_key FROM event_message
        WHERE id=? AND user_id=? AND deleted_at IS NULL AND photo_key IS NOT NULL)`,
      )
      .bind(id, actor),
  ]);
  // A retried request succeeds only for the same author, event, text, photo,
  // kind and audience, so an ordinary message never becomes a blast or the reverse.
  return Boolean(
    await db
      .prepare(
        `WITH viewer AS (SELECT ? AS id)
        SELECT 1 FROM event_message m JOIN event e ON e.id=m.event_id CROSS JOIN viewer
        WHERE m.id=? AND e.id=? AND m.user_id=viewer.id AND m.kind='message'
          AND m.body=? AND m.blast=? AND m.audience IS ? AND m.deleted_at IS NULL
          AND m.photo_key IS (SELECT object_key FROM event_photo_upload WHERE user_id=viewer.id AND id=?)
          AND ${allowed}`,
      )
      .bind(actor, id, event, body, Number(blast), audience, photo)
      .first(),
  );
}

// Anyone who can post in an event can stage one processed photo for a
// message. A retry with the same upload ID converges on the first result.
export async function saveMessagePhoto(
  env: Env,
  actor: string,
  event: string,
  upload: string,
  request: Request,
) {
  if (!env.IMAGES)
    throw new PhotoError('Photo processing is unavailable.', 503);
  const eligible = `WITH viewer AS (SELECT ? AS id) SELECT e.id FROM event e CROSS JOIN viewer
    WHERE e.id=? AND ${participating}`;
  if (!(await env.DB.prepare(eligible).bind(actor, event).first()))
    return 'missing';
  const attempt = `event-message/${upload}`;
  const state = await reservePhoto(env.DB, actor, attempt);
  if (state !== 'reserved') return state;
  try {
    const photo = await processPhoto(env.IMAGES, await readPhoto(request));
    const key = `events/messages/${crypto.randomUUID()}.webp`;
    await reserveStorage(env.DB, actor, key, photo.bytes.length);
    await env.PHOTOS.put(key, photo.bytes, {
      httpMetadata: { contentType: 'image/webp' },
    });
    const saved = await env.DB.batch([
      env.DB.prepare(
        `WITH viewer AS (SELECT ? AS id)
        INSERT INTO event_photo_upload(user_id,id,event_id,object_key,width,height,created_at)
        SELECT viewer.id,?,e.id,?,?,?,? FROM event e CROSS JOIN viewer
        WHERE e.id=? AND ${participating} ON CONFLICT DO NOTHING`,
      ).bind(actor, upload, key, photo.width, photo.height, Date.now(), event),
      env.DB.prepare(
        "UPDATE photo_attempt SET state=CASE WHEN EXISTS(SELECT 1 FROM event_photo_upload WHERE user_id=? AND id=? AND object_key=?) THEN 'done' ELSE 'failed' END WHERE id=?",
      ).bind(actor, upload, key, `${actor}:${attempt}`),
    ]);
    return saved[0].meta.changes ? 'done' : 'missing';
  } catch (error) {
    await env.DB.prepare(
      "UPDATE photo_attempt SET state='failed' WHERE id=? AND state='pending'",
    )
      .bind(`${actor}:${attempt}`)
      .run();
    throw error;
  }
}

// A message photo is visible exactly where its message is.
export async function messagePhotoKey(
  db: D1Database,
  viewer: string,
  event: string,
  message: string,
) {
  const row = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT m.photo_key AS photoKey
      FROM event e CROSS JOIN viewer JOIN event_message m ON m.event_id=e.id
      WHERE e.id=? AND m.id=? AND m.photo_key IS NOT NULL AND ${participating}
        AND ${readableMessage}`,
    )
    .bind(viewer, event, message)
    .first<{ photoKey: string }>();
  return row?.photoKey ?? null;
}
// Authors and hosts can remove ordinary messages.
export async function deleteMessage(
  db: D1Database,
  actor: string,
  event: string,
  id: string,
) {
  const result = await db
    .prepare(
      `UPDATE event_message SET body='',deleted_at=COALESCE(deleted_at,?)
      WHERE id=? AND event_id=? AND kind='message' AND (user_id=? OR EXISTS(
        SELECT 1 FROM event_host h JOIN membership m ON m.user_id=h.user_id AND m.status='active'
        WHERE h.event_id=event_message.event_id AND h.user_id=?))`,
    )
    .bind(Date.now(), id, event, actor, actor)
    .run();
  return Boolean(result.meta.changes);
}

// Compare the host's last read in the write itself. Identical retries succeed,
// but an old draft cannot overwrite another host's different saved appearance.
// This touches no event details and creates no activity or push work.
export async function updateAppearance(
  db: D1Database,
  actor: string,
  id: string,
  appearance: EventAppearance,
  expected: EventAppearance,
) {
  const result = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id)
    UPDATE event SET theme=?,font_pairing_v2=?
    WHERE id=? AND cancelled_at IS NULL
      AND ((${eventTheme('event')}=? AND ${eventFont('event')}=?) OR (${eventTheme('event')}=? AND ${eventFont('event')}=?))
      AND EXISTS(SELECT 1 FROM event e CROSS JOIN viewer WHERE e.id=event.id AND ${hostOf})`,
    )
    .bind(
      actor,
      appearance.theme,
      appearance.fontPairing,
      id,
      expected.theme,
      expected.fontPairing,
      appearance.theme,
      appearance.fontPairing,
    )
    .run();
  return result.meta.changes > 0;
}

// Detail edits are silent. Hosts send notifications explicitly.
export async function updateEvent(
  db: D1Database,
  actor: string,
  id: string,
  details: EventDetails,
) {
  const current = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id) SELECT ${detailColumns} FROM event e CROSS JOIN viewer
      WHERE e.id=? AND ${hostOf} AND e.cancelled_at IS NULL`,
    )
    .bind(actor, id)
    .first<EventRow>();
  if (!current) return false;
  const result = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id)
        UPDATE event SET title=?,description=?,location=?,starts_at=?,ends_at=?,time_zone=?
        WHERE id=? AND state='published' AND cancelled_at IS NULL
          AND starts_at=? AND ends_at IS ? AND time_zone=? AND location=?
          AND title=? AND description=?
          AND EXISTS(SELECT 1 FROM event e CROSS JOIN viewer WHERE e.id=event.id AND ${hostOf})`,
    )
    .bind(
      actor,
      details.title,
      details.description,
      details.location,
      details.startsAt,
      details.endsAt,
      details.timeZone,
      id,
      current.startsAt,
      current.endsAt,
      current.timeZone,
      current.location,
      current.title,
      current.description,
    )
    .run();
  return result.meta.changes > 0;
}
export async function cancelEvent(
  db: D1Database,
  actor: string,
  id: string,
  messageId: string,
) {
  await db.batch([
    db
      .prepare(
        `UPDATE event SET cancelled_at=? WHERE id=? AND state='published' AND cancelled_at IS NULL
        AND EXISTS(SELECT 1 FROM event_host h JOIN membership m ON m.user_id=h.user_id AND m.status='active'
          WHERE h.event_id=event.id AND h.user_id=?)`,
      )
      .bind(Date.now(), id, actor),
    db
      .prepare(
        `INSERT INTO event_message(id,event_id,user_id,kind,created_at)
        SELECT ?,?,?,'cancelled',? WHERE changes()=1 ON CONFLICT DO NOTHING`,
      )
      .bind(messageId, id, actor, Date.now()),
  ]);
  // Cancelling twice is a successful no-op.
  return Boolean(
    await db
      .prepare(
        `WITH viewer AS (SELECT ? AS id) SELECT 1 FROM event e CROSS JOIN viewer
        WHERE e.id=? AND ${hostOf} AND e.cancelled_at IS NOT NULL`,
      )
      .bind(actor, id)
      .first(),
  );
}

// Keep the event/link identity for permanent join provenance. Deletion and
// cleanup intent commit together; uploads cannot publish over a deleted row.
// Only the active creator may delete, including an already deleted retry.
export async function deleteEvent(db: D1Database, actor: string, id: string) {
  const owned = `id=? AND creator_id=?
    AND EXISTS(SELECT 1 FROM membership WHERE user_id=event.creator_id AND status='active')`;
  const now = Date.now();
  const results = await db.batch([
    ...['object_key', 'thumbnail_key'].map((column) =>
      db
        .prepare(
          `INSERT INTO photo_cleanup(object_key,not_before)
          SELECT ${column},? FROM event WHERE ${owned} AND ${column} IS NOT NULL
          ON CONFLICT DO NOTHING`,
        )
        .bind(now, id, actor),
    ),
    db
      .prepare(
        `UPDATE event SET state='deleted',title='Deleted event',description='',location='',
          object_key=NULL,thumbnail_key=NULL,link_encrypted=NULL WHERE ${owned}`,
      )
      .bind(id, actor),
  ]);
  return results[2].meta.changes > 0;
}

// Hosts and people who answered see how many chose each answer; anyone else
// who can see the event sees only the combined headcount, as on its page.
const answerCount = (status: ResponseStatus) =>
  `CASE WHEN ${hosting} OR ${answered} THEN (SELECT COUNT(*) FROM event_response r ${visibleResponder}
    WHERE r.event_id=e.id AND r.status='${status}' AND NOT ${blocked('viewer.id', 'r.user_id')}) END`;

// Upcoming lists open events soonest first. Past lists finished and cancelled
// events, most recent start first, so a cancellation leaves Upcoming at once.
export async function listEvents(
  db: D1Database,
  viewer: string,
  when: 'upcoming' | 'past',
  cursor: Cursor | null,
) {
  const now = Date.now();
  const upcoming = when === 'upcoming';
  const rows = await db
    .prepare(
      `WITH viewer AS (SELECT ? AS id), mine AS MATERIALIZED (
        SELECT h.event_id FROM viewer CROSS JOIN event_host h ON h.user_id=viewer.id
        UNION SELECT r.event_id FROM viewer CROSS JOIN event_response r ON r.user_id=viewer.id
        UNION SELECT a.event_id FROM viewer CROSS JOIN event_access a ON a.user_id=viewer.id
      ) SELECT ${listColumns},${hosting} AS isHost,NOT ${hosting} AND ${promotable} AS hostInvited,
        (SELECT status FROM event_response WHERE event_id=e.id AND user_id=viewer.id) AS response,
        ${answerCount('going')} AS going,${answerCount('maybe')} AS maybe,
        CASE WHEN NOT ${hosting} AND NOT ${answered} THEN (SELECT COUNT(*) FROM event_response r ${visibleResponder}
          WHERE r.event_id=e.id AND r.status IN ('going','maybe')
          AND NOT ${blocked('viewer.id', 'r.user_id')}) END AS guests
      FROM mine CROSS JOIN event e ON e.id=mine.event_id CROSS JOIN viewer
      WHERE ${viewing} AND ${
        upcoming
          ? `${overAt}>? AND e.cancelled_at IS NULL`
          : `(${overAt}<=? OR e.cancelled_at IS NOT NULL)`
      }
        AND (e.starts_at,e.id)${upcoming ? '>' : '<'}(?,?)
      ORDER BY e.starts_at ${upcoming ? 'ASC' : 'DESC'},e.id ${upcoming ? 'ASC' : 'DESC'} LIMIT 21`,
    )
    .bind(
      viewer,
      now,
      now,
      cursor?.time ??
        (upcoming ? Number.MIN_SAFE_INTEGER : Number.MAX_SAFE_INTEGER),
      cursor?.key ?? '',
    )
    .all<
      ListRow & {
        isHost: number;
        hostInvited: number;
        response: ResponseStatus | null;
        going: number | null;
        maybe: number | null;
        guests: number | null;
      }
    >();
  const items = rows.results.slice(0, 20);
  const last = items.at(-1);
  return {
    items: items.map(
      ({ isHost, hostInvited, response, going, maybe, guests, ...event }) => ({
        ...publicSummary(event),
        isHost: Boolean(isHost),
        hostInvited: Boolean(hostInvited),
        response,
        counts: going === null || maybe === null ? null : { going, maybe },
        guests: guests ?? (going ?? 0) + (maybe ?? 0),
      }),
    ),
    next:
      rows.results.length > 20 && last
        ? encodeCursor({ time: last.startsAt, key: last.id })
        : null,
  };
}

// Server-visible links let crawlers fetch the limited title/cover preview.
// Older fragment links keep the same credential and remain usable.
async function linkUrl(env: Env, encrypted: string | null) {
  if (!encrypted) return null;
  try {
    const token = await symmetricDecrypt({
      key: env.AUTH_SECRET!,
      data: encrypted,
    });
    return `${env.APP_ORIGIN}/event/${token}`;
  } catch {
    return null;
  }
}
export async function cleanupEvents(db: D1Database, bucket: R2Bucket) {
  const now = Date.now();
  const due = await db
    .prepare(
      "SELECT object_key FROM photo_cleanup WHERE object_key LIKE 'events/%' AND not_before<=? ORDER BY not_before LIMIT 2",
    )
    .bind(now)
    .all<{ object_key: string }>();
  for (const row of due.results) {
    if (
      await db
        .prepare(
          `SELECT 1 FROM event WHERE object_key=?1 OR thumbnail_key=?1
          UNION ALL SELECT 1 FROM event_message m JOIN event e ON e.id=m.event_id
          WHERE m.photo_key=?1 AND m.deleted_at IS NULL AND e.state='published'`,
        )
        .bind(row.object_key)
        .first()
    ) {
      // A key still in use is not due; drop its entry so it cannot block the
      // queue. Deleting the event or message queues the key again.
      await db
        .prepare('DELETE FROM photo_cleanup WHERE object_key=?')
        .bind(row.object_key)
        .run();
      continue;
    }
    try {
      await bucket.delete(row.object_key);
      await releaseStorage(db, row.object_key);
      await db
        .prepare('DELETE FROM photo_cleanup WHERE object_key=?')
        .bind(row.object_key)
        .run();
    } catch {
      /* Retry on next scheduled pass. */
    }
  }
  // Drafts whose photo never arrived stop holding a link after a day;
  // expired or ineligible co-host invitations are removed in bounded batches.
  await db.batch([
    db
      .prepare(
        "UPDATE event SET state='deleted',link_encrypted=NULL WHERE id IN(SELECT id FROM event WHERE state='pending' AND created_at<? LIMIT 50)",
      )
      .bind(now - 86400000),
    db
      .prepare(
        'DELETE FROM event_claim WHERE token_hash IN(SELECT token_hash FROM event_claim WHERE expires_at<=? LIMIT 100)',
      )
      .bind(now),
    // Staged message photos left unattached; their objects clean up separately.
    db
      .prepare(
        'DELETE FROM event_photo_upload WHERE rowid IN(SELECT rowid FROM event_photo_upload WHERE created_at<? LIMIT 100)',
      )
      .bind(now - 86400000),
    // Retired email invitations never grant access; drain their addresses.
    db.prepare(
      'DELETE FROM event_host_invite WHERE rowid IN(SELECT rowid FROM event_host_invite LIMIT 100)',
    ),
    db
      .prepare(
        `DELETE FROM event_host_member_invite WHERE rowid IN(
      SELECT i.rowid FROM event_host_member_invite i JOIN event e ON e.id=i.event_id
      WHERE e.state!='published' OR e.cancelled_at IS NOT NULL OR ${overAt}<=?
        OR i.link_id!=e.link_id
        OR NOT EXISTS(SELECT 1 FROM membership WHERE user_id=i.user_id AND status='active')
        OR NOT EXISTS(SELECT 1 FROM membership WHERE user_id=i.invited_by AND status='active')
        OR NOT EXISTS(SELECT 1 FROM event_host WHERE event_id=i.event_id AND user_id=i.invited_by)
        OR NOT ${connected('i.invited_by', 'i.user_id')}
        OR ${blocked('i.invited_by', 'i.user_id')} OR ${blocked('e.creator_id', 'i.user_id')}
      LIMIT 100)`,
      )
      .bind(now),
  ]);
}
