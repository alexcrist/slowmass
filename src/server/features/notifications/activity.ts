import type { ActivityCategory } from '../../../shared/notification-categories';
import { EVENT_OVER_AFTER } from '../../membership';
import { avatarVersionColumn } from '../../photos';
// The source index finds recent candidates without aggregating lifetime history.
// Visibility remains authoritative at read time, including when a block hides
// the newest like and the group's visible timestamp must move backwards.
const visibleActor = (alias: string) => `
 EXISTS(SELECT 1 FROM membership m WHERE m.user_id=${alias}.actor_id AND m.status='active')
 AND NOT EXISTS(SELECT 1 FROM block b WHERE (b.blocker_id=${alias}.recipient_id AND b.target_id=${alias}.actor_id) OR (b.blocker_id=${alias}.actor_id AND b.target_id=${alias}.recipient_id))`;
const latestLike = `SELECT n.actor_id FROM activity_source n
 WHERE n.recipient_id=e.recipient_id AND n.event_key=e.event_key AND ${visibleActor('n')}
 ORDER BY n.created_at DESC,n.actor_id DESC LIMIT 1`;
// Event keys name their source, like comment keys: 'event_response:<event>.<member>',
// 'event_message:<message>', 'host_invite:<event>' and 'host_accepted:<event>.<member>'.
// Event activity follows event access: a published event whose creator is
// active and unblocked, which the recipient still hosts or has answered.
// Likes on event activity share the 'comment_like' kind, and so its setting:
// 'event_message_like:<message>.<liker>' and
// 'event_response_like:<event>.<member>.<liker>'.
const likesMessage = `substr(e.event_key,1,19)='event_message_like:'`;
const likesResponse = `substr(e.event_key,1,20)='event_response_like:'`;
const likesEvent = `(e.kind='comment_like' AND (${likesMessage} OR ${likesResponse}))`;
const shownKind = `CASE WHEN ${likesEvent} THEN 'event_like' ELSE e.kind END`;
const eventId = `CASE e.kind WHEN 'event_response' THEN substr(e.event_key,16,36)
 WHEN 'event_message' THEN (SELECT event_id FROM event_message WHERE id=substr(e.event_key,15))
 WHEN 'host_invite' THEN substr(e.event_key,13,36)
 WHEN 'host_accepted' THEN substr(e.event_key,15,36)
 WHEN 'comment_like' THEN CASE WHEN ${likesResponse} THEN substr(e.event_key,21,36)
   WHEN ${likesMessage} THEN (SELECT event_id FROM event_message WHERE id=substr(e.event_key,20,36)) END END`;
// The event message a notification is about.
const sourceMessage = `CASE WHEN e.kind='event_message' THEN substr(e.event_key,15)
 WHEN ${likesEvent} AND ${likesMessage} THEN substr(e.event_key,20,36) END`;
const eventAccess = `ev.state='published'
 AND EXISTS(SELECT 1 FROM membership c WHERE c.user_id=ev.creator_id AND c.status='active')
 AND NOT EXISTS(SELECT 1 FROM block WHERE (blocker_id=e.recipient_id AND target_id=ev.creator_id) OR (blocker_id=ev.creator_id AND target_id=e.recipient_id))`;
const recipientHosts = `EXISTS(SELECT 1 FROM event_host WHERE event_id=ev.id AND user_id=e.recipient_id)`;
// A co-host invitation shows while it can still be accepted: its sender hosts,
// both people stay connected, and the event is current and open. Once
// accepted, it remains as the record of hosting while the recipient hosts.
const hostInvitation = `EXISTS(SELECT 1 FROM event ev WHERE ev.id=substr(e.event_key,13,36) AND ${eventAccess}
 AND (${recipientHosts}
   OR (ev.cancelled_at IS NULL AND COALESCE(ev.ends_at,ev.starts_at+${EVENT_OVER_AFTER})>unixepoch()*1000
     AND EXISTS(SELECT 1 FROM event_host_member_invite i
       JOIN event_host h ON h.event_id=i.event_id AND h.user_id=i.invited_by
       WHERE i.event_id=ev.id AND i.user_id=e.recipient_id AND i.invited_by=e.actor_id AND i.link_id=ev.link_id)
     AND EXISTS(SELECT 1 FROM follow WHERE status='accepted'
       AND ((follower_id=e.actor_id AND target_id=e.recipient_id) OR (follower_id=e.recipient_id AND target_id=e.actor_id))))))`;
// The like row goes when its message or answer does.
const eventLike = `EXISTS(SELECT 1 FROM event ev
 JOIN event_activity_like l ON l.event_id=ev.id AND l.user_id=e.actor_id
   AND l.entry_key=CASE WHEN ${likesMessage} THEN 'm:'||substr(e.event_key,20,36) ELSE 'r:'||e.recipient_id END
 WHERE ev.id=${eventId} AND ${eventAccess}
   AND (${recipientHosts} OR EXISTS(SELECT 1 FROM event_response WHERE event_id=ev.id AND user_id=e.recipient_id)))`;
// New kinds resolve through the source comment, keeping older Workers unaware.
const sourceComment = `CASE e.kind WHEN 'thread_comment' THEN substr(e.event_key,16)
 WHEN 'comment_like' THEN substr(e.event_key,14,36) END`;
const sourcePost = `CASE WHEN e.kind IN ('thread_comment','comment_like')
 THEN (SELECT post_id FROM comment WHERE id=${sourceComment}) ELSE e.post_id END`;
const isSong = `EXISTS(SELECT 1 FROM post_song WHERE post_id=${sourcePost})`;
const commentActivity = `EXISTS(SELECT 1 FROM comment c JOIN post p ON p.id=c.post_id
 JOIN membership owner ON owner.user_id=p.user_id AND owner.status='active'
 WHERE c.id=${sourceComment} AND c.deleted_at IS NULL AND p.state='published'
 AND EXISTS(SELECT 1 FROM avatar WHERE user_id=e.recipient_id)
 AND (p.user_id=e.recipient_id OR EXISTS(SELECT 1 FROM follow
   WHERE follower_id=e.recipient_id AND target_id=p.user_id AND status='accepted'))
 AND NOT EXISTS(SELECT 1 FROM block WHERE (blocker_id=e.recipient_id AND target_id=p.user_id)
   OR (blocker_id=p.user_id AND target_id=e.recipient_id))
 AND ((e.kind='thread_comment' AND c.user_id=e.actor_id)
   OR (e.kind='comment_like' AND c.user_id=e.recipient_id AND EXISTS(SELECT 1 FROM comment_like
     WHERE comment_id=c.id AND user_id=e.actor_id))))`;
const visibleSource = `
 EXISTS(SELECT 1 FROM membership v WHERE v.user_id=e.recipient_id AND v.status='active')
 AND ${visibleActor('e')}
 AND (e.kind='request'
   OR (e.kind IN ('thread_comment','comment_like') AND ${commentActivity})
   OR (${likesEvent} AND ${eventLike})
   OR (e.kind='event_response' AND EXISTS(SELECT 1 FROM event ev
     JOIN event_host h ON h.event_id=ev.id AND h.user_id=e.recipient_id
     JOIN event_response r ON r.event_id=ev.id AND r.user_id=e.actor_id
     WHERE ev.id=substr(e.event_key,16,36) AND ${eventAccess}))
   OR (e.kind='event_message' AND EXISTS(SELECT 1 FROM event ev
     JOIN event_message msg ON msg.event_id=ev.id AND msg.id=substr(e.event_key,15) AND msg.deleted_at IS NULL AND msg.kind!='changed'
     WHERE ${eventAccess}
       AND (EXISTS(SELECT 1 FROM event_host WHERE event_id=ev.id AND user_id=e.recipient_id)
         OR EXISTS(SELECT 1 FROM event_response WHERE event_id=ev.id AND user_id=e.recipient_id))))
   OR (e.kind='host_invite' AND ${hostInvitation})
   OR (e.kind='host_accepted' AND EXISTS(SELECT 1 FROM event ev
     JOIN event_host h ON h.event_id=ev.id AND h.user_id=e.actor_id
     WHERE ev.id=substr(e.event_key,15,36) AND ${eventAccess} AND ${recipientHosts}))
   OR (e.kind='joined'
     AND EXISTS(SELECT 1 FROM membership child WHERE child.user_id=e.actor_id AND child.invited_by=e.recipient_id)
     AND EXISTS(SELECT 1 FROM avatar WHERE user_id=e.actor_id)
     AND EXISTS(SELECT 1 FROM profile WHERE user_id=e.actor_id))
   OR (e.kind='follower'
     AND EXISTS(SELECT 1 FROM follow f WHERE f.follower_id=e.actor_id AND f.target_id=e.recipient_id AND f.status='accepted')
     AND EXISTS(SELECT 1 FROM avatar WHERE user_id=e.actor_id)
     AND EXISTS(SELECT 1 FROM avatar WHERE user_id=e.recipient_id))
   OR (e.kind='post'
     AND EXISTS(SELECT 1 FROM follow f WHERE f.follower_id=e.recipient_id AND f.target_id=e.actor_id AND f.status='accepted')
     AND EXISTS(SELECT 1 FROM post p WHERE p.id=e.post_id AND p.user_id=e.actor_id AND p.state='published'))
   OR (e.kind IN ('likes','comment') AND EXISTS(SELECT 1 FROM post p WHERE p.id=e.post_id AND p.user_id=e.recipient_id AND p.state='published')))`;
const eligible = `${visibleSource}
 AND (e.kind!='likes' OR e.actor_id=(${latestLike}))`;
export type Notification = {
  key: string;
  kind:
    | 'request'
    | 'follower'
    | 'joined'
    | 'likes'
    | 'comment'
    | 'thread_comment'
    | 'comment_like'
    | 'event_like'
    | 'event_response'
    | 'event_message'
    | 'host_invite'
    | 'host_accepted'
    // A followed member's new photo, delivered by push and email only.
    | 'post';
  postId: string | null;
  // Whether that post is a song rather than a photo.
  song: boolean;
  eventId: string | null;
  eventTitle: string | null;
  // The guest's current answer, or the kind of event message.
  response: 'going' | 'maybe' | 'declined' | null;
  messageKind: 'message' | 'cancelled' | null;
  // Whether the recipient of a co-host invitation has accepted it.
  hosting: boolean;
  handle: string | null;
  // The actor's avatar version, for a cacheable avatar URL.
  avatar: string | null;
  // Event activity names people, since guests never choose a username.
  displayName: string | null;
  body: string | null;
  count: number;
  createdAt: number;
  version: number;
  unread: boolean;
  canFollowBack: boolean;
  // A later like group on a post that already has an earlier visible group.
  more: boolean;
};
export function parsePage(
  value: string | undefined,
): { time: number; key: string } | null {
  if (!value) return null;
  if (value.length > 400) throw new Error('Invalid page.');
  try {
    const p = JSON.parse(atob(value));
    if (
      !Number.isSafeInteger(p.time) ||
      p.time < 0 ||
      typeof p.key !== 'string' ||
      p.key.length > 200
    )
      throw new Error();
    return { time: p.time, key: p.key };
  } catch {
    throw new Error('Invalid page.');
  }
}
// Post alerts never appear in Activity, but seeing the photo acknowledges them.
export function validNotificationKey(key: string) {
  return /^(?:(?:request|follower|joined|likes|comment|thread_comment|post):[a-zA-Z0-9-]{1,64}|comment_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_response:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_message:[a-f0-9-]{36}|event_message_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_response_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}\.[a-zA-Z0-9-]{1,64}|host_invite:[a-f0-9-]{36}|host_accepted:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64})$/.test(
    key,
  );
}
// Older open clients cannot render newer kinds; this affects rendering only.
export type ActivityKinds = {
  joined: boolean;
  events: boolean;
  hosting: boolean;
  comments?: boolean;
  eventLikes?: boolean;
};
const allKinds: ActivityKinds = {
  joined: true,
  events: true,
  hosting: true,
  comments: true,
  eventLikes: true,
};
// Post alerts are never listed or counted, whatever the client asks for.
function kindFilter(kinds: ActivityKinds, posts = false) {
  const hidden = [
    ...(posts ? [] : ["'post'"]),
    ...(kinds.comments ? [] : ["'thread_comment'", "'comment_like'"]),
    ...(kinds.joined ? [] : ["'joined'"]),
    ...(kinds.events ? [] : ["'event_response'", "'event_message'"]),
    ...(kinds.hosting ? [] : ["'host_invite'", "'host_accepted'"]),
  ];
  return `e.kind NOT IN (${hidden.join(',')})${kinds.eventLikes ? '' : ` AND NOT ${likesEvent}`}`;
}
// The latest version issued to anyone, or null when Activity has nothing
// unread. Versions only increase, so this bounds what exists now without
// scanning every unread item.
const unreadThrough = (kinds: ActivityKinds) => `CASE WHEN EXISTS(SELECT 1
    FROM activity_read_state r JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE r.recipient_id=? AND r.is_read=0 AND ${kindFilter(kinds)} AND ${visibleSource})
    THEN (SELECT MAX(revision) FROM activity_read_state) END`;
// The newest page also reports `readThrough`, taken in the same statement as
// its items, so opening Activity can read everything up to what it shows and
// nothing that arrives later.
export async function notificationPage(
  db: D1Database,
  actor: string,
  cursor: ReturnType<typeof parsePage>,
  filter: 'all' | 'requests' = 'all',
  kinds = allKinds,
) {
  const newest = !cursor && filter === 'all';
  const rows = await db
    .prepare(
      `WITH chosen AS MATERIALIZED (
    SELECT e.* FROM activity_source e
    WHERE e.recipient_id=? AND ${kindFilter(kinds)} AND ${filter === 'requests' ? "e.kind='request' AND" : ''}
    (e.created_at,e.event_key)<(?,?) AND ${eligible}
    ORDER BY e.created_at DESC,e.event_key DESC LIMIT 21
  ) SELECT e.event_key AS key,${shownKind} AS kind,${sourcePost} AS postId,${isSong} AS song,${eventId} AS eventId,
    (SELECT title FROM event WHERE id=${eventId}) AS eventTitle,
    CASE WHEN e.kind='event_response' THEN (SELECT status FROM event_response WHERE event_id=${eventId} AND user_id=e.actor_id) END AS response,
    (SELECT kind FROM event_message WHERE id=${sourceMessage}) AS messageKind,
    (e.kind='host_invite' AND EXISTS(SELECT 1 FROM event_host WHERE event_id=${eventId} AND user_id=e.recipient_id)) AS hosting,
    CASE WHEN e.kind!='likes' THEN (SELECT handle FROM profile WHERE user_id=e.actor_id) END AS handle,
    CASE WHEN e.kind!='likes' THEN ${avatarVersionColumn('e.actor_id')} END AS avatar,
    CASE WHEN e.kind IN ('event_response','event_message','host_invite','host_accepted') OR ${likesEvent} THEN (SELECT display_name FROM profile WHERE user_id=e.actor_id) END AS displayName,
    CASE WHEN ${likesEvent} THEN (SELECT body FROM event_message WHERE id=${sourceMessage})
      WHEN e.kind IN ('thread_comment','comment_like') THEN (SELECT body FROM comment WHERE id=${sourceComment})
      WHEN e.kind='comment' THEN (SELECT body FROM comment WHERE id=substr(e.event_key,9))
      WHEN e.kind='event_message' THEN (SELECT body FROM event_message WHERE id=substr(e.event_key,15)) END AS body,
    CASE WHEN e.kind='likes' THEN (SELECT COUNT(*) FROM activity_source n WHERE n.recipient_id=e.recipient_id AND n.event_key=e.event_key AND ${visibleActor('n')}) ELSE 1 END AS count,
    e.created_at AS createdAt,
    (e.kind='follower'
      AND NOT EXISTS(SELECT 1 FROM follow f WHERE f.follower_id=e.recipient_id AND f.target_id=e.actor_id)
      AND EXISTS(SELECT 1 FROM activity_read_state r WHERE r.recipient_id=e.recipient_id
        AND r.event_key=e.event_key AND r.actor_id=e.actor_id AND r.follow_back_dismissed=0)) AS canFollowBack,
    (e.kind='likes' AND EXISTS(SELECT 1 FROM activity_source o
      WHERE o.recipient_id=e.recipient_id AND o.event_key>='likes:'||e.post_id
        AND o.event_key<'likes:'||e.post_id||'.' AND o.event_key!=e.event_key
        AND o.created_at<e.created_at AND ${visibleActor('o')})) AS more,
    (SELECT MAX(r.revision) FROM activity_source n JOIN activity_read_state r
      USING(recipient_id,event_key,actor_id)
      WHERE n.recipient_id=e.recipient_id AND n.event_key=e.event_key AND ${visibleActor('n')}) AS version,
    EXISTS(SELECT 1 FROM activity_read_state r JOIN activity_source n USING(recipient_id,event_key,actor_id)
      WHERE r.recipient_id=e.recipient_id AND r.event_key=e.event_key AND r.is_read=0 AND ${visibleActor('n')}) AS unread,
    ${newest ? unreadThrough(kinds) : 'NULL'} AS readThrough
    FROM chosen e
    ORDER BY e.created_at DESC,e.event_key DESC`,
    )
    .bind(
      actor,
      cursor?.time ?? Number.MAX_SAFE_INTEGER,
      cursor?.key ?? '',
      ...(newest ? [actor] : []),
    )
    .all<
      Omit<
        Notification,
        'song' | 'unread' | 'canFollowBack' | 'more' | 'hosting'
      > & {
        song: number;
        unread: number;
        canFollowBack: number;
        more: number;
        hosting: number;
        readThrough: number | null;
      }
    >();
  const items = rows.results.slice(0, 20).map((row) => ({
      key: row.key,
      kind: row.kind,
      postId: row.postId,
      song: Boolean(row.song),
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      response: row.response,
      messageKind: row.messageKind,
      hosting: Boolean(row.hosting),
      handle: row.handle,
      avatar: row.avatar,
      displayName: row.displayName,
      body: row.body,
      count: row.count,
      createdAt: row.createdAt,
      canFollowBack: Boolean(row.canFollowBack),
      more: Boolean(row.more),
      version: row.version,
      unread: Boolean(row.unread),
    })),
    last = items.at(-1);
  return {
    items,
    next:
      rows.results.length > 20 && last
        ? btoa(JSON.stringify({ time: last.createdAt, key: last.key }))
        : null,
    readThrough: rows.results[0]?.readThrough ?? null,
  };
}

// Seek only unread receipts, deduplicate groups, and stop at the badge's 99+ cap.
export async function unreadCount(
  db: D1Database,
  actor: string,
  kinds = allKinds,
) {
  return (
    (await db
      .prepare(
        `SELECT COUNT(*) AS count FROM (
    SELECT DISTINCT r.event_key FROM activity_read_state r
    JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE r.recipient_id=? AND r.is_read=0 AND ${kindFilter(kinds)} AND ${visibleSource} LIMIT 100
  )`,
      )
      .bind(actor)
      .first<number>('count')) ?? 0
  );
}

// What is still unread, so a device can close OS alerts for anything read
// since, on any device, and acknowledge activity seen outside Activity. Each
// key reports its oldest unread version (an alert below it has been read) and
// its newest (what seeing it acknowledges). Follower and joined keys name the
// person by handle, since a profile page knows only that. Post alerts are
// included, though never counted. Bounded like the badge; an incomplete list
// proves nothing about absent keys.
const UNREAD_LIMIT = 100;
export async function unreadKeys(
  db: D1Database,
  actor: string,
  kinds = allKinds,
) {
  const rows = await db
    .prepare(
      `SELECT r.event_key AS key,MIN(r.revision) AS since,MAX(r.revision) AS version,
      CASE WHEN e.kind IN ('follower','joined') THEN (SELECT handle FROM profile WHERE user_id=e.actor_id) END AS handle
    FROM activity_read_state r
    JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE r.recipient_id=? AND r.is_read=0 AND ${kindFilter(kinds, true)} AND ${visibleSource}
    GROUP BY r.event_key LIMIT ${UNREAD_LIMIT + 1}`,
    )
    .bind(actor)
    .all<{
      key: string;
      since: number;
      version: number;
      handle: string | null;
    }>();
  return {
    unread: rows.results.slice(0, UNREAD_LIMIT),
    complete: rows.results.length <= UNREAD_LIMIT,
  };
}

export type ReadReceipt = { key: string; version: number };
export async function markRead(
  db: D1Database,
  actor: string,
  items: ReadReceipt[],
) {
  // Validate the exact observed source version. A stale receipt can clear older
  // visible sources in its group, but never a newer interaction or hidden actor.
  await db
    .prepare(
      `WITH input AS MATERIALIZED (
    SELECT json_extract(value,'$.key') AS key,json_extract(value,'$.version') AS version FROM json_each(?)
  ), valid AS MATERIALIZED (
    SELECT i.key,i.version FROM input i CROSS JOIN activity_read_state r ON r.revision=i.version
    CROSS JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE e.recipient_id=? AND e.event_key=i.key AND ${visibleSource}
  ) UPDATE activity_read_state SET is_read=1 WHERE revision IN (
    SELECT r.revision FROM valid i CROSS JOIN activity_read_state r
    CROSS JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE r.recipient_id=? AND r.event_key=i.key AND r.revision<=i.version
      AND r.is_read=0 AND ${visibleSource}
  )
  `,
    )
    .bind(JSON.stringify(items), actor, actor)
    .run();
}

// Opening Activity reads everything it lists, loaded or not, up to the version
// its newest page reported. Later arrivals, hidden sources and post alerts,
// which Activity never shows, stay unread. The named index holds only unread
// receipts; otherwise SQLite walks the member's whole history by version.
export async function markReadThrough(
  db: D1Database,
  actor: string,
  version: number,
) {
  await db
    .prepare(
      `UPDATE activity_read_state SET is_read=1 WHERE revision IN (
    SELECT r.revision FROM activity_read_state r INDEXED BY activity_unread
    CROSS JOIN activity_source e USING(recipient_id,event_key,actor_id)
    WHERE r.recipient_id=? AND r.is_read=0 AND r.revision<=?
      AND ${kindFilter(allKinds)} AND ${visibleSource}
  )`,
    )
    .bind(actor, version)
    .run();
}

// Exact-version, owner-scoped dismissal is retry-safe and never changes read state.
export async function dismissFollowBack(
  db: D1Database,
  actor: string,
  receipt: ReadReceipt,
) {
  await db
    .prepare(
      `UPDATE activity_read_state SET follow_back_dismissed=1
    WHERE revision=? AND recipient_id=? AND event_key=?
      AND EXISTS(SELECT 1 FROM activity_source e
        WHERE e.recipient_id=activity_read_state.recipient_id
          AND e.event_key=activity_read_state.event_key
          AND e.actor_id=activity_read_state.actor_id
          AND e.kind='follower' AND ${visibleSource})`,
    )
    .bind(receipt.version, actor, receipt.key)
    .run();
}

// The preference category of a source: its kind, except that event messages
// split into ordinary messages, update blasts and cancellations.
const categoryOf = `CASE WHEN e.kind='event_message' THEN COALESCE(
  (SELECT CASE WHEN m.kind='cancelled' THEN 'event_cancelled' WHEN m.blast=1 THEN 'update_blast' ELSE 'event_message' END
    FROM event_message m WHERE m.id=substr(e.event_key,15)),'event_message') ELSE e.kind END`;
export type DescribedNotification = {
  key: string;
  kind: Notification['kind'];
  category: ActivityCategory;
  postId: string | null;
  song: boolean;
  eventId: string | null;
  eventTitle: string | null;
  response: Notification['response'];
  // For likes, the newest visible liker; otherwise the actor.
  handle: string | null;
  displayName: string | null;
  body: string | null;
  count: number;
  // Whether this exact version is still unread, and the member's choices.
  unread: boolean;
  push: boolean;
  email: boolean;
};
// One visible notification for push or email delivery, rechecking the same
// visibility as Activity at send time. Returns null once it is hidden.
export async function describeNotification(
  db: D1Database,
  recipient: string,
  key: string,
  version: number,
): Promise<DescribedNotification | null> {
  const row = await db
    .prepare(
      `SELECT e.event_key AS key,${shownKind} AS kind,c.id AS category,${sourcePost} AS postId,${isSong} AS song,${eventId} AS eventId,
    (SELECT title FROM event WHERE id=${eventId}) AS eventTitle,
    CASE WHEN e.kind='event_response' THEN (SELECT status FROM event_response WHERE event_id=${eventId} AND user_id=e.actor_id) END AS response,
    (SELECT handle FROM profile WHERE user_id=e.actor_id) AS handle,
    (SELECT display_name FROM profile WHERE user_id=e.actor_id) AS displayName,
    CASE WHEN ${likesEvent} THEN (SELECT body FROM event_message WHERE id=${sourceMessage})
      WHEN e.kind IN ('thread_comment','comment_like') THEN (SELECT body FROM comment WHERE id=${sourceComment})
      WHEN e.kind='comment' THEN (SELECT body FROM comment WHERE id=substr(e.event_key,9))
      WHEN e.kind='event_message' THEN (SELECT body FROM event_message WHERE id=substr(e.event_key,15))
      WHEN e.kind='post' THEN (SELECT NULLIF(caption,'') FROM post WHERE id=e.post_id) END AS body,
    CASE WHEN e.kind='likes' THEN (SELECT COUNT(*) FROM activity_source n WHERE n.recipient_id=e.recipient_id AND n.event_key=e.event_key AND ${visibleActor('n')}) ELSE 1 END AS count,
    EXISTS(SELECT 1 FROM activity_read_state r WHERE r.revision=? AND r.recipient_id=e.recipient_id
      AND r.event_key=e.event_key AND r.is_read=0) AS unread,
    COALESCE(p.push,c.push) AS push,COALESCE(p.email,c.email) AS email
    FROM activity_source e
    JOIN notification_category c ON c.id=${categoryOf}
    LEFT JOIN notification_preference p ON p.user_id=e.recipient_id AND p.category=c.id
    WHERE e.recipient_id=? AND e.event_key=? AND ${eligible} LIMIT 1`,
    )
    .bind(version, recipient, key)
    .first<
      Omit<DescribedNotification, 'song' | 'unread' | 'push' | 'email'> & {
        song: number;
        unread: number;
        push: number;
        email: number;
      }
    >();
  return row
    ? {
        ...row,
        song: Boolean(row.song),
        unread: Boolean(row.unread),
        push: Boolean(row.push),
        email: Boolean(row.email),
      }
    : null;
}

// Post alerts exist only to deliver push and email, whose queues drop rows
// after a day, so they are deleted after two, cascading their receipts.
export async function cleanupPostAlerts(db: D1Database) {
  await db
    .prepare(
      `DELETE FROM activity_source WHERE rowid IN(SELECT rowid FROM activity_source
      WHERE kind='post' AND created_at<? ORDER BY created_at LIMIT 1000)`,
    )
    .bind(Date.now() - 2 * 86_400_000)
    .run();
}
