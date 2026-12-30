export type ProfileInput = { handle: string; displayName: string; bio: string };
// A missing username keeps the current one, or generates one for a new profile:
// new members give only a name, which need not be unique.
export type ProfileUpdate = Omit<ProfileInput, 'handle'> & {
  handle: string | null;
};
export function parseProfile(value: unknown): ProfileUpdate | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (
    (input.handle !== undefined && typeof input.handle !== 'string') ||
    typeof input.displayName !== 'string' ||
    (input.bio !== undefined && typeof input.bio !== 'string')
  )
    return null;
  const handle =
    typeof input.handle === 'string' ? input.handle.trim().toLowerCase() : null;
  const displayName = input.displayName.trim();
  const bio = typeof input.bio === 'string' ? input.bio.trim() : '';
  if (
    (handle !== null && !/^[a-z0-9_]{3,30}$/.test(handle)) ||
    !displayName ||
    displayName.length > 60 ||
    bio.length > 500
  )
    return null;
  return { handle, displayName, bio };
}
// These names are literal API routes, not member profile addresses.
const reserved = ['self', 'discover', 'connections'];
export function suggestedHandle(name: string) {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24)
    .replace(/_+$/, '');
  return base.length >= 3 && !reserved.includes(base) ? base : 'member';
}

export async function ownProfile(db: D1Database, id: string) {
  return db
    .prepare(
      'SELECT handle, display_name AS displayName, bio, EXISTS(SELECT 1 FROM avatar WHERE avatar.user_id=profile.user_id) AS hasAvatar, (SELECT substr(object_key,9,12) FROM avatar WHERE avatar.user_id=profile.user_id) AS avatar FROM profile WHERE user_id = ?',
    )
    .bind(id)
    .first<ProfileInput & { hasAvatar: number; avatar: string | null }>();
}

export async function saveProfile(
  db: D1Database,
  id: string,
  update: ProfileUpdate,
) {
  if (update.handle === null) {
    const current = await ownProfile(db, id);
    if (current)
      return saveProfile(db, id, { ...update, handle: current.handle });
    // Try the name, then random suffixes; the unique index arbitrates races.
    const base = suggestedHandle(update.displayName);
    for (const candidate of [
      base,
      ...Array.from(
        { length: 3 },
        () =>
          `${base}_${(crypto.getRandomValues(new Uint32Array(1))[0] % 36 ** 5).toString(36)}`,
      ),
    ])
      if (await saveProfile(db, id, { ...update, handle: candidate }))
        return true;
    return false;
  }
  const input = { ...update, handle: update.handle };
  if (reserved.includes(input.handle)) return false;
  // The single conditional write and unique index arbitrate simultaneous claims.
  const result = await db
    .prepare(
      `INSERT INTO profile (user_id, handle, display_name, bio, created_at)
    SELECT user_id, ?, ?, ?, ? FROM membership WHERE user_id = ? AND status = 'active'
    AND NOT EXISTS (SELECT 1 FROM profile WHERE handle = ? AND user_id != ?)
    ON CONFLICT(user_id) DO UPDATE SET handle = excluded.handle,
    display_name = excluded.display_name, bio = excluded.bio`,
    )
    .bind(
      input.handle,
      input.displayName,
      input.bio,
      Date.now(),
      id,
      input.handle,
      id,
    )
    .run();
  return Boolean(result.meta.changes);
}

export async function canReadProfile(
  db: D1Database,
  viewer: string,
  owner: string,
) {
  return Boolean(
    await db
      .prepare(
        `SELECT 1 FROM membership m JOIN membership v ON v.user_id = ?
    WHERE m.user_id = ? AND m.status = 'active' AND v.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = ? AND target_id = ?) OR (blocker_id = ? AND target_id = ?))
    AND (m.user_id = v.user_id OR EXISTS (SELECT 1 FROM follow WHERE follower_id = v.user_id AND target_id = m.user_id AND status = 'accepted'))`,
      )
      .bind(viewer, owner, viewer, owner, owner, viewer)
      .first(),
  );
}

export async function findProfile(
  db: D1Database,
  viewer: string,
  handle: string,
) {
  const row = await db
    .prepare(
      `SELECT p.user_id, p.handle, p.display_name AS displayName, substr(a.object_key,9,12) AS avatar,
    CASE WHEN p.user_id = ? OR f.status = 'accepted' THEN p.bio ELSE NULL END AS bio,
    CASE WHEN p.user_id = ? THEN 'self' ELSE COALESCE(f.status, 'none') END AS relationship
    FROM profile p JOIN avatar a ON a.user_id=p.user_id JOIN membership m ON m.user_id = p.user_id
    JOIN membership v ON v.user_id = ? AND v.status = 'active'
    LEFT JOIN follow f ON f.target_id = p.user_id AND f.follower_id = ?
      AND EXISTS (SELECT 1 FROM avatar WHERE user_id = f.follower_id)
    WHERE p.handle = ? AND m.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = ? AND target_id = p.user_id) OR (blocker_id = p.user_id AND target_id = ?))`,
    )
    .bind(viewer, viewer, viewer, viewer, handle, viewer, viewer)
    .first<{
      user_id: string;
      handle: string;
      displayName: string;
      avatar: string;
      bio: string | null;
      relationship: 'self' | 'none' | 'pending' | 'accepted';
    }>();
  if (!row) return null;
  const { user_id: id, ...profile } = row;
  return { id, ...profile };
}

export const actions = [
  'request',
  'cancel',
  'accept',
  'deny',
  'unfollow',
  'remove',
  'block',
  'unblock',
] as const;
export type FollowAction = (typeof actions)[number];
export async function changeRelationship(
  db: D1Database,
  actor: string,
  target: string,
  action: FollowAction,
) {
  if (actor === target) return false;
  if (action === 'request') {
    await db
      .prepare(
        `INSERT INTO follow (follower_id, target_id, status, created_at)
      SELECT a.user_id, t.user_id, 'pending', ? FROM profile a JOIN profile t ON t.user_id = ?
      JOIN membership am ON am.user_id = a.user_id AND am.status = 'active'
      JOIN membership tm ON tm.user_id = t.user_id AND tm.status = 'active'
      WHERE a.user_id = ? AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = a.user_id AND target_id = t.user_id) OR (blocker_id = t.user_id AND target_id = a.user_id))
      AND (SELECT COUNT(*) FROM follow WHERE follower_id = a.user_id AND status = 'pending') < 100
      ON CONFLICT DO NOTHING`,
      )
      .bind(Date.now(), target, actor)
      .run();
  } else if (action === 'accept') {
    await db
      .prepare(
        `UPDATE follow SET status = 'accepted' WHERE follower_id = ? AND target_id = ? AND status = 'pending'
      AND EXISTS (SELECT 1 FROM membership WHERE user_id = ? AND status = 'active')
      AND EXISTS (SELECT 1 FROM membership WHERE user_id = ? AND status = 'active')
      AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = ? AND target_id = ?) OR (blocker_id = ? AND target_id = ?))`,
      )
      .bind(target, actor, actor, target, actor, target, target, actor)
      .run();
  } else if (action === 'block') {
    await db.batch([
      db
        .prepare(
          `INSERT INTO block (blocker_id, target_id, created_at) SELECT a.user_id, t.user_id, ? FROM profile a JOIN profile t ON t.user_id = ? WHERE a.user_id = ? ON CONFLICT DO NOTHING`,
        )
        .bind(Date.now(), target, actor),
      db
        .prepare(
          'DELETE FROM follow WHERE (follower_id = ? AND target_id = ?) OR (follower_id = ? AND target_id = ?)',
        )
        .bind(actor, target, target, actor),
    ]);
  } else if (action === 'unblock') {
    await db
      .prepare('DELETE FROM block WHERE blocker_id = ? AND target_id = ?')
      .bind(actor, target)
      .run();
  } else {
    const incoming = action === 'deny' || action === 'remove';
    const pendingOnly = action === 'deny' || action === 'cancel';
    await db
      .prepare(
        `DELETE FROM follow WHERE follower_id = ? AND target_id = ? ${pendingOnly ? "AND status = 'pending'" : ''}`,
      )
      .bind(incoming ? target : actor, incoming ? actor : target)
      .run();
  }
  if (action === 'request')
    return Boolean(
      await db
        .prepare('SELECT 1 FROM follow WHERE follower_id = ? AND target_id = ?')
        .bind(actor, target)
        .first(),
    );
  return true;
}

export type ConnectionKind = 'requests' | 'followers' | 'following' | 'blocked';
export async function listConnections(
  db: D1Database,
  actor: string,
  kind: ConnectionKind,
  after: string,
) {
  return readConnections(db, actor, actor, kind, after);
}

export async function listProfileConnections(
  db: D1Database,
  viewer: string,
  handle: string,
  kind: 'followers' | 'following',
  after: string,
) {
  const profile = await findProfile(db, viewer, handle);
  if (
    !profile ||
    (profile.relationship !== 'self' && profile.relationship !== 'accepted')
  )
    return null;
  return readConnections(db, viewer, profile.id, kind, after);
}

async function readConnections(
  db: D1Database,
  viewer: string,
  owner: string,
  kind: ConnectionKind,
  after: string,
) {
  const incoming = kind === 'requests' || kind === 'followers';
  const query =
    kind === 'blocked'
      ? 'JOIN block f ON f.target_id = p.user_id AND f.blocker_id = owner.user_id'
      : `JOIN follow f ON f.${incoming ? 'follower_id' : 'target_id'} = p.user_id AND f.${incoming ? 'target_id' : 'follower_id'} = owner.user_id AND f.status = '${kind === 'requests' ? 'pending' : 'accepted'}'`;
  const rows = await db
    .prepare(
      `SELECT p.handle, p.display_name AS displayName, substr(a.object_key,9,12) AS avatar FROM profile p JOIN avatar a ON a.user_id=p.user_id
    JOIN membership owner ON owner.user_id = ? AND owner.status = 'active'
    JOIN membership viewer ON viewer.user_id = ? AND viewer.status = 'active'
    JOIN avatar owner_avatar ON owner_avatar.user_id = owner.user_id
    ${query}
    JOIN membership m ON m.user_id = p.user_id AND m.status = 'active'
    WHERE p.handle > ?
    AND (owner.user_id = viewer.user_id OR EXISTS (
      SELECT 1 FROM follow access WHERE access.follower_id = viewer.user_id AND access.target_id = owner.user_id AND access.status = 'accepted'))
    AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = viewer.user_id AND target_id = owner.user_id) OR (blocker_id = owner.user_id AND target_id = viewer.user_id))
    ${kind === 'blocked' ? '' : 'AND NOT EXISTS (SELECT 1 FROM block WHERE (blocker_id = viewer.user_id AND target_id = p.user_id) OR (blocker_id = p.user_id AND target_id = viewer.user_id))'}
    ORDER BY p.handle LIMIT 21`,
    )
    .bind(owner, viewer, after)
    .all<{ handle: string; displayName: string; avatar: string }>();
  return {
    items: rows.results.slice(0, 20),
    next: rows.results.length > 20 ? rows.results[19].handle : null,
  };
}

const DAY_MS = 86400000;
const NEW_PERSON_MS = 30 * DAY_MS;
const DORMANT_MS = 60 * DAY_MS;

export async function discoverPeople(
  db: D1Database,
  actor: string,
  query: string,
  seed: string,
  after: string,
) {
  const now = Date.now();
  const reserved = await db
    .prepare(
      `INSERT INTO "rateLimit"(id,key,count,lastRequest) VALUES(?,?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN lastRequest<=? THEN 1 ELSE count+1 END,lastRequest=CASE WHEN lastRequest<=? THEN excluded.lastRequest ELSE lastRequest END WHERE lastRequest<=? OR count<30`,
    )
    .bind(
      `discovery:${actor}`,
      `discovery:${actor}`,
      now,
      now - 60000,
      now - 60000,
      now - 60000,
    )
    .run();
  if (!reserved.meta.changes) return null;
  // Fuzzy finder semantics: characters may be omitted, but the remaining letters
  // must stay in order. Escape LIKE metacharacters so input is always literal.
  const pattern =
    '%' +
    Array.from(query, (char) =>
      /[%_\\]/.test(char) ? `\\${char}` : char,
    ).join('%') +
    '%';
  // Browsing starts with new people; a search keeps one order for everyone.
  const start = after ? Number(after[0]) : query ? 1 : 0;
  const position = after.slice(2);
  const [listedAt, key] =
    start === 0
      ? position
        ? position.split('.')
        : [String(Number.MAX_SAFE_INTEGER), '']
      : [null, position || seed];
  // ?1 viewer, ?2 query, ?3 pattern, ?4 seed, ?5 new since, ?6 last key,
  // ?7 last listed time (only when starting with new people).
  // New to this viewer: recently listed, and not followed or requested. Like
  // the relationship below, follows count only once the viewer has a photo.
  const isNew = (person: string) =>
    `(${person}.listed_at>?5 AND NOT EXISTS(SELECT 1 FROM follow WHERE follower_id=?1 AND target_id=${person}.user_id
      AND EXISTS(SELECT 1 FROM avatar WHERE user_id=?1)))`;
  // Active people, then dormant ones. Each shuffle starts at the seed and
  // wraps around, as two key ranges.
  const phases = [
    {
      index: 'profile_newest',
      sort: '-p.listed_at',
      where: isNew('p'),
      range: 'p.listed_at>?5',
      resume: 'p.listed_at<=?7 AND (p.listed_at<?7 OR p.discovery_key>?6)',
    },
    ...['p.dormant=0', 'p.dormant=1'].flatMap((group) =>
      [
        // Resuming after the seed needs only the later of the two bounds.
        { range: 'p.discovery_key>?4', resume: 'p.discovery_key>?6' },
        {
          range: 'p.discovery_key<=?4',
          resume: 'p.discovery_key<=?4 AND p.discovery_key>?6',
        },
      ].map(({ range, resume }) => ({
        index: 'profile_directory',
        sort: '0',
        where: `${group} AND (?2!='' OR NOT ${isNew('p')})`,
        range,
        resume,
      })),
    ),
  ];
  const queries = phases.slice(start).map((phase, index) => {
    // INDEXED BY and CROSS JOIN pin the walk to one ordered index; otherwise
    // SQLite may scan and sort every member. The shrinking LIMIT stops a phase
    // from reading anything once the earlier ones have filled the page.
    const found = Array.from(
      { length: index },
      (_, earlier) => `(SELECT COUNT(*) FROM phase${start + earlier})`,
    ).join('+');
    return `phase${start + index} AS MATERIALIZED (
      SELECT p.user_id,p.handle,p.display_name AS displayName,substr(a.object_key,9,12) AS avatar,
        p.listed_at,p.discovery_key AS key,${start + index} AS phase,${phase.sort} AS sort
      FROM profile p INDEXED BY ${phase.index} CROSS JOIN avatar a ON a.user_id=p.user_id CROSS JOIN membership m ON m.user_id=p.user_id AND m.status='active'
      WHERE p.listed_at IS NOT NULL AND ${phase.where} AND ${index > 0 ? phase.range : phase.resume} AND p.user_id!=?1
      AND (?2='' OR p.handle LIKE ?3 ESCAPE '\\' OR lower(p.display_name) LIKE ?3 ESCAPE '\\')
      AND NOT EXISTS(SELECT 1 FROM block WHERE (blocker_id=?1 AND target_id=p.user_id) OR (blocker_id=p.user_id AND target_id=?1))
      ORDER BY ${start + index === 0 ? 'p.listed_at DESC,' : ''}p.discovery_key LIMIT ${found ? `max(0,21-(${found}))` : '21'})`;
  });
  const candidates = phases
    .slice(start)
    .map((_, index) => `SELECT * FROM phase${start + index}`)
    .join(' UNION ALL ');
  const rows = await db
    .prepare(
      `WITH ${queries.join(',')},
      page AS (SELECT * FROM (${candidates}) ORDER BY phase,sort,key LIMIT 21)
    SELECT page.handle,page.displayName,page.avatar,page.listed_at AS listedAt,page.key,page.phase,
      ${isNew('page')} AS isNew,COALESCE(f.status,'none') AS relationship
    FROM page LEFT JOIN follow f ON f.follower_id=?1 AND f.target_id=page.user_id
      AND EXISTS(SELECT 1 FROM avatar WHERE user_id=f.follower_id)
    ORDER BY page.phase,page.sort,page.key`,
    )
    .bind(
      actor,
      query,
      pattern,
      seed,
      now - NEW_PERSON_MS,
      key,
      ...(start === 0 ? [Number(listedAt)] : []),
    )
    .all<{
      handle: string;
      displayName: string;
      avatar: string;
      listedAt: number;
      key: string;
      phase: number;
      isNew: number;
      relationship: 'none' | 'pending' | 'accepted';
    }>();
  const items = rows.results.slice(0, 20);
  const tail = items.at(-1);
  return {
    items: items.map(
      ({ handle, displayName, avatar, isNew, relationship }) => ({
        handle,
        displayName,
        avatar,
        isNew: isNew === 1,
        relationship,
      }),
    ),
    next:
      rows.results.length > 20 && tail
        ? `${tail.phase}:${tail.phase === 0 ? `${tail.listedAt}.` : ''}${tail.key}`
        : null,
  };
}

// Moves people who stopped opening the app to the end of Find. Opening it
// again clears the flag through migration 0047's session triggers.
export async function markDormantPeople(db: D1Database) {
  await db
    .prepare(
      'UPDATE profile SET dormant=1 WHERE user_id IN(SELECT user_id FROM profile WHERE dormant=0 AND last_opened_at<? LIMIT 500)',
    )
    .bind(Date.now() - DORMANT_MS)
    .run();
}

export async function changeRelationshipByHandle(
  db: D1Database,
  actor: string,
  handle: string,
  action: FollowAction,
) {
  if (!(await ownProfile(db, actor))) return 'profile_required';
  // Blocking must remain available even when the target already blocked us.
  const target =
    action === 'block'
      ? await db
          .prepare(
            "SELECT p.user_id AS id FROM profile p JOIN membership m ON m.user_id=p.user_id WHERE p.handle=? AND m.status='active'",
          )
          .bind(handle)
          .first<{ id: string }>()
      : action === 'unblock'
        ? await db
            .prepare(
              'SELECT p.user_id AS id FROM profile p JOIN block b ON b.target_id=p.user_id WHERE p.handle=? AND b.blocker_id=?',
            )
            .bind(handle, actor)
            .first<{ id: string }>()
        : await findProfile(db, actor, handle);
  if (!target)
    return action === 'block' || action === 'unblock' ? 'ok' : 'missing';
  return (await changeRelationship(db, actor, target.id, action))
    ? 'ok'
    : 'unavailable';
}
