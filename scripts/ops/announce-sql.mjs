// SQL for queueing a one-time announcement (see announce.mjs). Values are
// validated here and inlined, because `wrangler d1 execute --command` has no
// bind parameters.

// Last activity of any kind: opening the app (session renewal), posting,
// liking, commenting, following or requesting, answering an event, writing in
// one, or joining. Better Auth stores session times as ISO text.
const lastActive = `MAX(m.joined_at,
  COALESCE((SELECT MAX(CASE typeof(s.updatedAt) WHEN 'text' THEN unixepoch(s.updatedAt)*1000 ELSE s.updatedAt END) FROM session s WHERE s.userId=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM post WHERE user_id=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM post_like WHERE user_id=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM comment WHERE user_id=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM comment_like WHERE user_id=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM follow WHERE follower_id=m.user_id),0),
  COALESCE((SELECT MAX(updated_at) FROM event_response WHERE user_id=m.user_id),0),
  COALESCE((SELECT MAX(created_at) FROM event_message WHERE user_id=m.user_id),0))`;

export function announcementSql({
  announcement,
  inactiveDays,
  limit,
  now,
  queue,
}) {
  if (!/^[a-z0-9-]{1,40}$/.test(announcement))
    throw new Error(
      'Announcement IDs use lowercase letters, digits and hyphens.',
    );
  for (const [name, value, max] of [
    ['inactive days', inactiveDays, 365],
    ['limit', limit, 5000],
  ])
    if (!Number.isSafeInteger(value) || value < 1 || value > max)
      throw new Error(`The ${name} must be a whole number from 1 to ${max}.`);
  if (!Number.isSafeInteger(now)) throw new Error('Invalid time.');
  const key = `announcement:${announcement}`;
  // Active members with a verified email and a profile photo who still want
  // occasional updates, haven't had this one, and have been inactive long
  // enough. Whether anything is waiting for them is decided at send time.
  const eligible = `SELECT m.user_id FROM membership m
    JOIN user u ON u.id=m.user_id AND u.emailVerified=1
    JOIN avatar a ON a.user_id=m.user_id
    JOIN notification_category c ON c.id='announcement'
    LEFT JOIN notification_preference p ON p.user_id=m.user_id AND p.category=c.id
    WHERE m.status='active' AND COALESCE(p.email,c.email)=1
      AND NOT EXISTS(SELECT 1 FROM announcement_sent s WHERE s.announcement='${announcement}' AND s.user_id=m.user_id)
      AND NOT EXISTS(SELECT 1 FROM email_delivery d WHERE d.recipient_id=m.user_id AND d.event_key='${key}')
      AND ${lastActive}<${now - inactiveDays * 86_400_000}
    ORDER BY m.user_id LIMIT ${limit}`;
  return queue
    ? `INSERT OR IGNORE INTO email_delivery(recipient_id,event_key,version,created_at,available_at)
      SELECT user_id,'${key}',NULL,${now},${now} FROM (${eligible})`
    : `SELECT COUNT(*) AS eligible FROM (${eligible})`;
}

// Queues a test copy of an announcement for the one account with this email
// (see announcement.ts for how a preview differs). Prints nothing about it.
export function previewSql({ announcement, email, now }) {
  if (!/^[a-z0-9-]{1,40}$/.test(announcement))
    throw new Error(
      'Announcement IDs use lowercase letters, digits and hyphens.',
    );
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))
    throw new Error('Give the preview account’s email address.');
  if (!Number.isSafeInteger(now)) throw new Error('Invalid time.');
  return `INSERT OR IGNORE INTO email_delivery(recipient_id,event_key,version,created_at,available_at)
    SELECT id,'announcement:${announcement}:preview',NULL,${now},${now} FROM user
    WHERE lower(email)='${email}' AND emailVerified=1`;
}
