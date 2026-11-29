import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  testRuntime,
  seedProfilePhotos,
  type SentEmail,
} from './support/runtime';
import { cleanupAccounts } from '../src/server/features/account';

let runtime: Awaited<ReturnType<typeof testRuntime>>;
let sent: SentEmail[];
let sesStatus = 200;
beforeAll(async () => {
  runtime = await testRuntime(false, false, async (email) => {
    sent.push(email);
    return { status: sesStatus, body: '{"MessageId":"synthetic"}' };
  });
});
afterAll(async () => {
  await runtime.worker.dispose();
});
beforeEach(async () => {
  sent = [];
  sesStatus = 200;
  await runtime.reset();
  for (const id of ['alice', 'bob', 'carol'])
    await runtime.request(id, '/api/people/self', 'PUT', {
      handle: id,
      displayName: `${id} name`,
      bio: '',
    });
  await seedProfilePhotos(runtime.db);
  // Carol named herself but has no photo; David has no profile at all.
  await runtime.db.prepare("DELETE FROM avatar WHERE user_id='carol'").run();
});

function report(
  actor: string | null,
  body = 'The like button reset.',
  id: string = crypto.randomUUID(),
) {
  return runtime.request(
    actor,
    '/api/bug-reports',
    'POST',
    { id, body },
    {
      'User-Agent': 'Synthetic Browser/1.0',
    },
  );
}
async function rows(user?: string) {
  return (
    await runtime.db
      .prepare(
        'SELECT id,user_id,body,user_agent,email_status FROM bug_report WHERE ?1 IS NULL OR user_id=?1 ORDER BY created_at',
      )
      .bind(user ?? null)
      .all<{
        id: string;
        user_id: string;
        body: string;
        user_agent: string;
        email_status: string | null;
      }>()
  ).results;
}

it('stores the report and emails the root member with the reporter as reply-to', async () => {
  const id = crypto.randomUUID();
  const response = await report(
    'bob',
    '  Liked a post, then it unliked.\n',
    id,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(await rows()).toEqual([
    {
      id,
      user_id: 'bob',
      body: 'Liked a post, then it unliked.',
      user_agent: 'Synthetic Browser/1.0',
      email_status: 'sent',
    },
  ]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: ['alice@example.com'],
    replyTo: ['bob@example.com'],
    subject: 'slowmass bug report from @bob',
  });
  expect(sent[0].text).toContain('@bob (bob name) <bob@example.com>');
  expect(sent[0].text).toContain('Liked a post, then it unliked.');
  expect(sent[0].text).toContain('Browser: Synthetic Browser/1.0');
  expect(sent[0].text).toContain(`Report ID: ${id}`);
});

it('accepts reports from members without a profile photo or profile', async () => {
  expect((await report('carol')).status).toBe(200);
  expect((await report('david')).status).toBe(200);
  expect(sent.map((email) => email.subject)).toEqual([
    'slowmass bug report from @carol',
    'slowmass bug report from a member',
  ]);
  expect(sent[1].text).toContain(
    'A member without a profile <david@example.com>',
  );
});

it('rejects signed-out, deleted, and expired sessions', async () => {
  expect((await report(null)).status).toBe(401);
  await runtime.db
    .prepare("UPDATE session SET expiresAt=? WHERE userId='bob'")
    .bind(new Date(Date.now() - 1000).toISOString())
    .run();
  expect((await report('bob')).status).toBe(401);
  expect(
    (
      await runtime.request('carol', '/api/me', 'DELETE', {
        confirmation: 'DELETE',
      })
    ).status,
  ).toBe(200);
  expect((await report('carol')).status).toBe(401);
  expect(await rows()).toEqual([]);
  expect(sent).toEqual([]);
});

it('validates the report text and ID', async () => {
  for (const body of ['', '   \n ', 'x'.repeat(2001)])
    expect((await report('bob', body)).status).toBe(400);
  expect((await report('bob', 'Text', 'not-a-uuid')).status).toBe(400);
  expect(
    (await runtime.request('bob', '/api/bug-reports', 'POST', { body: 'Text' }))
      .status,
  ).toBe(400);
  // 2,000 characters, counted as characters rather than UTF-16 units.
  expect((await report('bob', '📷'.repeat(2000))).status).toBe(200);
  expect(await rows()).toHaveLength(1);
});

it('treats a retried report as the same report and refuses another member’s ID', async () => {
  const id = crypto.randomUUID();
  expect((await report('bob', 'First', id)).status).toBe(200);
  expect((await report('bob', 'First', id)).status).toBe(200);
  expect((await report('carol', 'Other', id)).status).toBe(409);
  expect(await rows()).toMatchObject([{ id, user_id: 'bob', body: 'First' }]);
  expect(sent).toHaveLength(1);
});

it('limits each member to ten reports in a rolling day', async () => {
  // Reports older than a day no longer count.
  await runtime.db
    .prepare(
      "INSERT INTO bug_report(id,user_id,body,created_at) VALUES(?,'bob','Old',?)",
    )
    .bind(crypto.randomUUID(), Date.now() - 86400000 - 1000)
    .run();
  const results = await Promise.all(
    Array.from({ length: 12 }, () => report('bob')),
  );
  expect(results.map((response) => response.status).sort()).toEqual([
    ...Array(10).fill(200),
    429,
    429,
  ]);
  const limited = results.find((response) => response.status === 429)!;
  expect(await limited.json()).toEqual({
    error: 'You can send 10 bug reports a day. Try again tomorrow.',
  });
  expect(await rows('bob')).toHaveLength(11);
  expect(sent).toHaveLength(10);
  // Other members keep their own limit.
  expect((await report('carol')).status).toBe(200);
});

it('keeps the report when the email is rejected', async () => {
  sesStatus = 400;
  expect((await report('bob')).status).toBe(200);
  expect(await rows()).toMatchObject([{ email_status: 'rejected' }]);
});

it('stores the report without email when the root account is deleted', async () => {
  await runtime.db
    .prepare("UPDATE membership SET status='deleted' WHERE user_id='alice'")
    .run();
  expect((await report('bob')).status).toBe(200);
  expect(sent).toEqual([]);
  expect(await rows()).toMatchObject([{ email_status: 'rejected' }]);
});

it('erases a member’s reports when their account is deleted', async () => {
  await report('bob');
  await report('carol');
  expect(
    (
      await runtime.request('bob', '/api/me', 'DELETE', {
        confirmation: 'DELETE',
      })
    ).status,
  ).toBe(200);
  await cleanupAccounts(runtime.db as unknown as D1Database);
  expect((await rows()).map((row) => row.user_id)).toEqual(['carol']);
  expect(
    await runtime.db
      .prepare(
        "SELECT completed_at IS NOT NULL AS done FROM account_deletion WHERE user_id='bob'",
      )
      .first('done'),
  ).toBe(1);
});
