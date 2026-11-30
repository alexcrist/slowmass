// One-time announcements from slowmass. An operator queues one per member in
// email_delivery under `announcement:<id>` (scripts/ops/announce.mjs); the
// email dispatcher builds the message here at send time, from what is waiting
// for the member then. A member gets each announcement at most once:
// announcement_sent records everyone it may have reached.

export const ANNOUNCEMENT_KEY_PREFIX = 'announcement:';

export function isAnnouncementKey(key: string) {
  return key.startsWith(ANNOUNCEMENT_KEY_PREFIX);
}

// `announcement:<id>:preview` is an operator's test copy for one account: it
// ignores whether the announcement was already sent, counts photos from the
// last PREVIEW_DAYS instead of since the last open, and is never recorded.
const PREVIEW_SUFFIX = ':preview';
const PREVIEW_DAYS = 30;
function parseKey(key: string) {
  const rest = key.slice(ANNOUNCEMENT_KEY_PREFIX.length);
  const preview = rest.endsWith(PREVIEW_SUFFIX);
  return {
    id: preview ? rest.slice(0, -PREVIEW_SUFFIX.length) : rest,
    preview,
  };
}

type Waiting = {
  // Pending follow requests from active, unblocked members with a photo.
  requests: number;
  // Photos published since the member last opened the app, by people they
  // follow, newest poster first.
  photos: number;
  posters: string[];
  posterCount: number;
  // Members with a photo who joined after this member. It accompanies the
  // other lines but never sends an email on its own.
  joined: number;
  // Whole days since the member last opened the app, or joined if they never
  // have a session.
  away: number;
};

type Copy = { subject: string; greeting: string; greetingHtml: string };

// Each announcement's own words; what is waiting is the same for all of them.
const announcements: Record<string, (waiting: Waiting) => Copy> = {
  'holiday-2026': (waiting) => ({
    subject: 'slowmass juicy content',
    greeting: `Haven’t seen you around in a while (${days(waiting.away)})... Might I tempt you with this *juicy* content?`,
    greetingHtml: `Haven’t seen you around in a while (${days(waiting.away)})... Might I tempt you with this <em>juicy</em> content?`,
  }),
};

function days(count: number) {
  return count === 1 ? '1 day' : `${count} days`;
}
function people(count: number) {
  return count === 1 ? '1 person' : `${count} people`;
}
function photos(count: number) {
  return `${count} ${count === 1 ? 'photo' : 'photos'}`;
}

// "sam", "sam and priya", "sam, priya and 1 other", "sam, priya and 3 others".
function posterNames(waiting: Waiting) {
  const [first, second] = waiting.posters;
  const others = waiting.posterCount - waiting.posters.length;
  if (!second) return first;
  if (!others) return `${first} and ${second}`;
  return `${first}, ${second} and ${others} ${others === 1 ? 'other' : 'others'}`;
}

// Last app open is the newest session renewal (bootstrap renews at most
// daily). Better Auth stores ISO text; test fixtures store milliseconds.
const lastOpen = `SELECT MAX(CASE typeof(updatedAt) WHEN 'text' THEN unixepoch(updatedAt)*1000 ELSE updatedAt END)
  FROM session WHERE userId=?1`;
const unblocked = (other: string) =>
  `NOT EXISTS(SELECT 1 FROM block b WHERE (b.blocker_id=?1 AND b.target_id=${other}) OR (b.blocker_id=${other} AND b.target_id=?1))`;

async function readWaiting(
  db: D1Database,
  user: string,
  since: number | null,
): Promise<Waiting> {
  const [requests, posters, joined, seen] = await db.batch<{
    handle: string;
    n: number;
    posters: number;
    total: number;
    at: number;
  }>([
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM follow f
        JOIN membership m ON m.user_id=f.follower_id AND m.status='active'
        JOIN avatar a ON a.user_id=f.follower_id
        WHERE f.target_id=?1 AND f.status='pending' AND ${unblocked('f.follower_id')}`,
      )
      .bind(user),
    db
      .prepare(
        `WITH counted AS (
          SELECT pr.handle,COUNT(*) AS n,MAX(p.published_at) AS latest FROM follow f
          JOIN membership m ON m.user_id=f.target_id AND m.status='active'
          JOIN avatar a ON a.user_id=f.target_id
          JOIN profile pr ON pr.user_id=f.target_id
          JOIN post p ON p.user_id=f.target_id AND p.state='published'
            AND p.published_at>COALESCE(?2,(${lastOpen}))
          WHERE f.follower_id=?1 AND f.status='accepted' AND ${unblocked('f.target_id')}
          GROUP BY f.target_id)
        SELECT handle,n,COUNT(*) OVER() AS posters,SUM(n) OVER() AS total
        FROM counted ORDER BY latest DESC LIMIT 2`,
      )
      .bind(user, since),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM membership m
        JOIN avatar a ON a.user_id=m.user_id
        WHERE m.status='active' AND m.joined_at>(SELECT joined_at FROM membership WHERE user_id=?1)`,
      )
      .bind(user),
    db
      .prepare(
        `SELECT COALESCE((${lastOpen}),joined_at) AS at FROM membership WHERE user_id=?1`,
      )
      .bind(user),
  ]);
  const first = posters.results[0];
  return {
    requests: requests.results[0]?.n ?? 0,
    photos: first?.total ?? 0,
    posters: posters.results.map((row) => row.handle),
    posterCount: first?.posters ?? 0,
    joined: joined.results[0]?.n ?? 0,
    away: Math.max(
      0,
      Math.floor(
        (Date.now() - (seen.results[0]?.at ?? Date.now())) / 86_400_000,
      ),
    ),
  };
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export type AnnouncementEmail = {
  subject: string;
  text: string;
  html: string;
};

// The announcement for one member, or null when it is unknown, already sent,
// switched off, or there is nothing waiting to mention. Usernames are the
// only member data it includes; never captions or photos.
export async function describeAnnouncement(
  db: D1Database,
  origin: string,
  user: string,
  key: string,
  unsubscribe: string,
): Promise<AnnouncementEmail | null> {
  const { id, preview } = parseKey(key);
  const copy = Object.hasOwn(announcements, id) ? announcements[id] : null;
  if (!copy) return null;
  const eligible = await db
    .prepare(
      `SELECT 1 FROM membership m
      JOIN avatar a ON a.user_id=m.user_id
      JOIN notification_category c ON c.id='announcement'
      LEFT JOIN notification_preference p ON p.user_id=m.user_id AND p.category=c.id
      WHERE m.user_id=?1 AND m.status='active' AND COALESCE(p.email,c.email)=1
        AND (?3 OR NOT EXISTS(SELECT 1 FROM announcement_sent s WHERE s.announcement=?2 AND s.user_id=m.user_id))`,
    )
    .bind(user, id, preview ? 1 : 0)
    .first();
  if (!eligible) return null;
  const waiting = await readWaiting(
    db,
    user,
    preview ? Date.now() - PREVIEW_DAYS * 86_400_000 : null,
  );
  if (!waiting.requests && !waiting.photos) return null;
  const words = copy(waiting);
  // Each line leads with its subject in bold in the HTML part.
  const lines = [
    waiting.requests
      ? { bold: people(waiting.requests), rest: ' asked to follow you.' }
      : null,
    waiting.photos
      ? {
          bold: posterNames(waiting),
          rest: ` posted ${photos(waiting.photos)} since you were last here.`,
        }
      : null,
    waiting.joined
      ? {
          bold: people(waiting.joined),
          rest: ' joined slowmass since you did.',
        }
      : null,
  ].filter((line) => line !== null);
  // Requests are answered in Activity; otherwise the feed shows the photos.
  const link = `${origin}/${waiting.requests ? '#notifications' : '#feed'}`;
  const text = [
    words.greeting,
    lines.map((line) => line.bold + line.rest).join('\n'),
    `Open slowmass: ${link}`,
    [
      'You’re getting this because you have a slowmass account. Replies go to slowmass, not to other members.',
      `Unsubscribe: ${unsubscribe}`,
    ].join('\n'),
  ].join('\n\n');
  const row = (line: { bold: string; rest: string }) =>
    `<tr><td style="padding:16px 0;border-bottom:1px solid #e5e5e5;font-size:17px;line-height:1.4"><strong>${escapeHtml(line.bold)}</strong>${escapeHtml(line.rest)}</td></tr>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f5f5f5;color:#171717;font-family:'Source Sans 3','Helvetica Neue',Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e5e5">
<tr><td style="padding:36px 40px">
<p style="margin:0 0 24px;font-family:Caveat,'Brush Script MT',cursive;font-weight:700;font-size:36px;line-height:1">slowmass</p>
<p style="margin:0 0 24px;font-size:17px;line-height:1.5">${words.greetingHtml}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e5e5;margin:0 0 28px">${lines.map(row).join('')}</table>
<a href="${escapeHtml(link)}" style="display:inline-block;background:#214c3b;color:#ffffff;text-decoration:none;font-size:17px;font-weight:600;padding:13px 28px;border-radius:6px">Open slowmass</a>
<p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#737373">You’re getting this because you have a slowmass account. <a href="${escapeHtml(unsubscribe)}" style="color:#737373">Unsubscribe</a></p>
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { subject: words.subject, text, html };
}

// Recorded whenever the email may have been delivered, so it is never resent.
export async function recordAnnouncement(
  db: D1Database,
  user: string,
  key: string,
) {
  const { id, preview } = parseKey(key);
  if (preview) return;
  await db
    .prepare(
      'INSERT OR IGNORE INTO announcement_sent(announcement,user_id,sent_at) VALUES(?,?,?)',
    )
    .bind(id, user, Date.now())
    .run();
}
