import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { cleanupAccounts } from '../src/server/features/account';
import { announcementSql, previewSql } from '../scripts/ops/announce-sql.mjs';
import {
  seedProfilePhotos,
  testRuntime,
  type SentEmail,
} from './support/runtime';

let runtime: Awaited<ReturnType<typeof testRuntime>>;
let sent: SentEmail[];
beforeAll(async () => {
  runtime = await testRuntime(false, false, async (email) => {
    sent.push(email);
    return { status: 200, body: '{"MessageId":"synthetic"}' };
  });
});
afterAll(async () => {
  await runtime.worker.dispose();
});

const DAY = 86_400_000;
// Join times are immutable, so the queue runs as if a month from now, when
// bob, carol and david have just opened the app. alice last opened it ten
// days before today. bob asked to follow alice; alice follows carol and
// david, who posted since.
const later = Date.now() + 30 * DAY;
beforeEach(async () => {
  sent = [];
  await runtime.reset();
  for (const id of ['alice', 'bob', 'carol', 'david'])
    await runtime.request(id, '/api/people/self', 'PUT', {
      handle: id,
      displayName: id,
      bio: '',
    });
  await seedProfilePhotos(runtime.db);
  const now = Date.now();
  const away = now - 10 * DAY;
  const post = (id: string, user: string, at: number) =>
    runtime.db
      .prepare(
        "INSERT INTO post(id,user_id,caption,alt_text,created_at,published_at,state,object_key,width,height) VALUES(?,?,'Synthetic caption','',?,?,'published',?,1,1)",
      )
      .bind(id, user, at, at, `posts/${id}`);
  await runtime.db.batch([
    runtime.db.prepare('DELETE FROM follow'),
    runtime.db
      .prepare("UPDATE session SET updatedAt=? WHERE userId!='alice'")
      .bind(later),
    runtime.db
      .prepare("UPDATE session SET updatedAt=? WHERE userId='alice'")
      .bind(away),
    runtime.db
      .prepare(
        "INSERT INTO follow(follower_id,target_id,status,created_at) VALUES('bob','alice','pending',?),('alice','carol','accepted',?),('alice','david','accepted',?)",
      )
      .bind(now, away - DAY, away - DAY),
    post('old', 'carol', away - DAY),
    post('c1', 'carol', now - 3 * DAY),
    post('c2', 'carol', now - 2 * DAY),
    post('d1', 'david', now - DAY),
  ]);
});

function sql(queue: boolean, announcement = 'holiday-2026') {
  return announcementSql({
    announcement,
    inactiveDays: 7,
    limit: 100,
    now: later,
    queue,
  });
}
async function eligible() {
  return runtime.db.prepare(sql(false)).first<number>('eligible');
}
async function queue(announcement = 'holiday-2026') {
  const queued = (await runtime.db.prepare(sql(true, announcement)).run()).meta
    .changes;
  // Rows are due at the queue's "now", which these tests move a month ahead.
  await runtime.db.prepare('UPDATE email_delivery SET available_at=0').run();
  return queued;
}
async function cron() {
  expect(
    (await (await runtime.worker.getWorker()).scheduled({ cron: '* * * * *' }))
      .outcome,
  ).toBe('ok');
}

it('queues inactive members once and describes what is waiting for them', async () => {
  expect(await eligible()).toBe(1);
  expect(await queue()).toBe(1);
  // Already queued.
  expect(await eligible()).toBe(0);
  await cron();
  expect(sent).toHaveLength(1);
  const [email] = sent;
  expect(email.to).toEqual(['alice@example.com']);
  expect(email.subject).toBe('slowmass juicy content');
  expect(email.text).toContain(
    'Haven’t seen you around in a while (10 days)... Might I tempt you with this *juicy* content?',
  );
  expect(email.text).not.toContain('Happy holidays');
  expect(email.text).not.toContain('notification-settings');
  expect(email.text).toContain(
    'Unsubscribe: http://localhost:8787/#unsubscribe/',
  );
  expect(email.html).toContain('>Unsubscribe</a>');
  expect(email.text).toContain('1 person asked to follow you.');
  expect(email.text).toContain(
    'david and carol posted 3 photos since you were last here.',
  );
  // Test members all join at once; see the joined-count test below.
  expect(email.text).not.toContain('joined slowmass');
  expect(email.text).toContain('http://localhost:8787/#notifications');
  expect(email.text).not.toContain('Synthetic caption');
  const token = /#unsubscribe\/(\S+)/.exec(email.text)![1];
  expect(token.startsWith('alice.announcement.')).toBe(true);
  expect(email.html).toContain('<strong>david and carol</strong>');
  expect(email.html).toContain('<em>juicy</em>');
  expect(email.html).toContain('Open slowmass');
  expect(email.html).not.toContain('Synthetic caption');
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM announcement_sent WHERE announcement='holiday-2026' AND user_id='alice'",
      )
      .first('n'),
  ).toBe(1);

  // Never twice: not queued again, and a stray row is not sent.
  expect(await eligible()).toBe(0);
  await runtime.db
    .prepare(
      "INSERT INTO email_delivery(recipient_id,event_key,version,created_at,available_at) VALUES('alice','announcement:holiday-2026',NULL,?,0)",
    )
    .bind(Date.now())
    .run();
  await cron();
  expect(sent).toHaveLength(1);

  // The link turns off occasional updates only, so later ones skip alice.
  expect(
    await (
      await runtime.request(null, '/api/unsubscribe', 'POST', { token })
    ).json(),
  ).toEqual({ category: 'announcement' });
  const preferences = (
    (await (
      await runtime.request('alice', '/api/notifications/preferences')
    ).json()) as {
      preferences: { category: string; push: boolean; email: boolean }[];
    }
  ).preferences;
  expect(preferences.at(-1)).toEqual({
    category: 'announcement',
    push: false,
    email: false,
  });
  expect(preferences.find((p) => p.category === 'update_blast')?.email).toBe(
    true,
  );
  expect(
    await runtime.db.prepare(sql(false, 'next-one')).first('eligible'),
  ).toBe(0);
});

it('leaves out requests and photos the member could not see', async () => {
  await runtime.db.batch([
    runtime.db.prepare(
      "INSERT INTO block(blocker_id,target_id,created_at) VALUES('alice','bob',1),('david','alice',1)",
    ),
  ]);
  await queue();
  await cron();
  expect(sent).toHaveLength(1);
  expect(sent[0].text).not.toContain('asked to follow you');
  expect(sent[0].text).toContain(
    'carol posted 2 photos since you were last here.',
  );
  expect(sent[0].text).toContain('http://localhost:8787/#feed');
});

it('skips members with nothing waiting and announcements it does not know', async () => {
  await runtime.db.batch([
    runtime.db.prepare("DELETE FROM follow WHERE target_id='alice'"),
    runtime.db.prepare("DELETE FROM post WHERE user_id IN('carol','david')"),
  ]);
  await queue();
  await cron();
  expect(sent).toEqual([]);
  // Nothing was sent, so a later queue may try again.
  expect(await eligible()).toBe(1);
  await runtime.db
    .prepare(
      "INSERT INTO follow(follower_id,target_id,status,created_at) VALUES('bob','alice','pending',?)",
    )
    .bind(Date.now())
    .run();
  await queue('not-written-yet');
  await cron();
  expect(sent).toEqual([]);
});

it('only counts members who are inactive, have a photo, and want updates', async () => {
  await runtime.db
    .prepare("UPDATE session SET updatedAt=? WHERE userId='alice'")
    .bind(new Date(Date.now() - 10 * DAY).toISOString())
    .run();
  // Better Auth's ISO session times count like milliseconds do.
  expect(await eligible()).toBe(1);
  await runtime.db
    .prepare(
      "INSERT INTO post_like(post_id,user_id,created_at) VALUES('c1','alice',?)",
    )
    .bind(later - DAY)
    .run();
  expect(await eligible()).toBe(0);
  await runtime.db.prepare("DELETE FROM post_like WHERE user_id='alice'").run();
  await runtime.db.prepare("DELETE FROM avatar WHERE user_id='alice'").run();
  expect(await eligible()).toBe(0);
  await seedProfilePhotos(runtime.db);
  expect(
    (
      await runtime.request('alice', '/api/notifications/preferences', 'PUT', {
        category: 'announcement',
        push: false,
        email: false,
      })
    ).status,
  ).toBe(200);
  expect(await eligible()).toBe(0);
  expect(() =>
    announcementSql({
      announcement: "x'; DROP TABLE user; --",
      inactiveDays: 7,
      limit: 1,
      now: 0,
      queue: true,
    }),
  ).toThrow();
});

it('removes a deleted account’s announcement record', async () => {
  await queue();
  await cron();
  expect(
    (
      await runtime.request('alice', '/api/me', 'DELETE', {
        confirmation: 'DELETE',
      })
    ).status,
  ).toBe(200);
  await cleanupAccounts(runtime.db);
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM announcement_sent WHERE user_id='alice'",
      )
      .first('n'),
  ).toBe(0);
});

it('counts members with a photo who joined after the recipient', async () => {
  // Join times are immutable, so a member who joins later is new.
  const now = Date.now() + 1000;
  await runtime.db.batch([
    runtime.db
      .prepare(
        "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES('erin','erin','erin@example.com',1,?,?),('fay','fay','fay@example.com',1,?,?)",
      )
      .bind(now, now, now, now),
    runtime.db
      .prepare(
        "INSERT INTO invitation(id,inviter_id,recipient_email,created_at,expires_at) VALUES('erin','alice','erin@example.com',?,?),('fay','alice','fay@example.com',?,?)",
      )
      .bind(now, now + DAY, now, now + DAY),
    runtime.db
      .prepare(
        "INSERT INTO membership(user_id,invited_by,invitation_id,joined_at) VALUES('erin','alice','erin',?),('fay','alice','fay',?)",
      )
      .bind(now, now),
  ]);
  await runtime.db
    .prepare(
      "INSERT INTO profile(user_id,handle,display_name,created_at) VALUES('erin','erin','erin',?),('fay','fay','fay',?)",
    )
    .bind(now, now)
    .run();
  // Only erin finishes setup with a photo.
  await seedProfilePhotos(runtime.db);
  await runtime.db.prepare("DELETE FROM avatar WHERE user_id='fay'").run();
  await queue();
  await cron();
  expect(sent[0].text).toContain('1 person joined slowmass since you did.');
  expect(sent[0].html).toContain('<strong>1 person</strong> joined slowmass');
});

it('sends a preview to one account without using up its announcement', async () => {
  const preview = async () => {
    const sql = previewSql({
      announcement: 'holiday-2026',
      email: 'alice@example.com',
      now: Date.now(),
    });
    expect((await runtime.db.prepare(sql).run()).meta.changes).toBe(1);
    await cron();
  };
  await queue();
  await cron();
  // Already sent, and recently active: a preview still goes out.
  await runtime.db
    .prepare("UPDATE session SET updatedAt=? WHERE userId='alice'")
    .bind(Date.now())
    .run();
  await preview();
  expect(sent).toHaveLength(2);
  expect(sent[1].subject).toBe('slowmass juicy content');
  // Photos from the last 30 days, including the one before alice's last open.
  expect(sent[1].text).toContain(
    'david and carol posted 4 photos since you were last here.',
  );
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM announcement_sent WHERE user_id='alice'",
      )
      .first('n'),
  ).toBe(1);
  expect(() =>
    previewSql({ announcement: 'holiday-2026', email: "x'@y.co", now: 0 }),
  ).toThrow();
});
