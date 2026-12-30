import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import { testRuntime } from './support/runtime';

// Temporary: delete once production has applied migration 0047.
let runtime: Awaited<ReturnType<typeof testRuntime>>;
beforeAll(async () => {
  runtime = await testRuntime(false, false, undefined, undefined, 46);
});
afterAll(async () => {
  await runtime?.worker.dispose();
});

it('backfills Find order and keeps the previous Worker’s writes working', async () => {
  const { db } = runtime;
  const day = 86400000;
  const now = Date.now();
  const profile = (id: string, created: number) =>
    db
      .prepare(
        'INSERT INTO profile(user_id,handle,display_name,created_at) VALUES(?1,?1,?1,?2)',
      )
      .bind(id, created);
  const photo = (id: string) =>
    db
      .prepare(
        "INSERT INTO avatar(user_id,object_key,width,height) VALUES(?1,'avatars/'||?1,1,1)",
      )
      .bind(id);
  const opened = Math.floor(now / 1000) * 1000 - 5 * day;
  await db.batch([
    profile('alice', now - 200 * day),
    profile('bob', now - 100 * day),
    profile('carol', now - 90 * day),
    photo('alice'),
    photo('bob'),
    db
      .prepare("UPDATE session SET updatedAt=? WHERE id='alice'")
      .bind(new Date(opened).toISOString()),
    db.prepare("DELETE FROM session WHERE id='bob'"),
    db.prepare("UPDATE session SET updatedAt=? WHERE id='carol'").bind(opened),
  ]);
  const sql = await readFile('migrations/0047_find_order.sql', 'utf8');
  await db.batch(unstable_splitSqlQuery(sql).map((part) => db.prepare(part)));
  const read = async () =>
    (
      await db
        .prepare(
          'SELECT user_id AS id,listed_at AS listed,last_opened_at AS opened,dormant FROM profile ORDER BY user_id',
        )
        .all()
    ).results;
  expect(await read()).toEqual([
    { id: 'alice', listed: now - 200 * day, opened, dormant: 0 },
    { id: 'bob', listed: now - 100 * day, opened: now - 100 * day, dormant: 0 },
    { id: 'carol', listed: null, opened, dormant: 0 },
  ]);
  // The previous Worker names no new columns; triggers fill them.
  await db.batch([profile('david', now), photo('david'), photo('carol')]);
  for (const row of (await read()).slice(2))
    expect(Number(row.listed)).toBeGreaterThan(now - 60000);
});
