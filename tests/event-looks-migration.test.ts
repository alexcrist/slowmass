import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import { seedProfilePhotos, testRuntime } from './support/runtime';

// Temporary: protects migration 0043 until production applies it.
it('keeps the previous Worker’s theme edits and everyone-blasts working on the expanded schema', async () => {
  const runtime = await testRuntime(false, false, undefined, undefined, 42);
  const { db } = runtime;
  try {
    for (const id of ['alice', 'bob', 'carol'])
      await runtime.request(id, '/api/people/self', 'PUT', {
        handle: id,
        displayName: id,
        bio: '',
      });
    await seedProfilePhotos(db);
    await db.batch(
      unstable_splitSqlQuery(
        readFileSync('migrations/0043_event_looks.sql', 'utf8'),
      ).map((sql) => db.prepare(sql)),
    );
    // The previous Worker creates an event with only a color theme.
    const event = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO event(id,creator_id,title,starts_at,time_zone,state,object_key,thumbnail_key,
          width,height,link_id,link_hash,created_at,color_theme)
          VALUES(?,'alice','Dinner',?,'UTC','published','events/a.webp','events/a-t.webp',4,3,?,?,1,'wine')`,
        )
        .bind(event, Date.now() + 86400000, crypto.randomUUID(), 'hash'),
      db
        .prepare(
          "INSERT INTO event_host(event_id,user_id,created_at) VALUES(?,'alice',1)",
        )
        .bind(event),
      db
        .prepare(
          "INSERT INTO event_response(event_id,user_id,status,created_at,updated_at) VALUES(?,'bob','going',1,1),(?,'carol','declined',1,1)",
        )
        .bind(event, event),
    ]);
    const appearance = async () =>
      (
        (await (
          await runtime.request('alice', `/api/events/${event}`)
        ).json()) as {
          event: { appearance: unknown };
        }
      ).event.appearance;
    expect(await appearance()).toEqual({
      theme: 'disco',
      fontPairing: 'original',
    });
    // The current Worker saves a theme; a rollback Worker's edit then wins.
    expect(
      (
        await runtime.request(
          'alice',
          `/api/events/${event}/appearance`,
          'PATCH',
          {
            appearance: { theme: 'starlight', fontPairing: 'original' },
            expected: { theme: 'disco', fontPairing: 'original' },
          },
        )
      ).status,
    ).toBe(200);
    await db
      .prepare("UPDATE event SET color_theme='citrus' WHERE id=?")
      .bind(event)
      .run();
    expect(await appearance()).toEqual({
      theme: 'golden-hour',
      fontPairing: 'original',
    });
    // The previous Worker's blasts have no audience and reach every answer.
    const blast = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO event_message(id,event_id,user_id,kind,body,created_at,blast) VALUES(?,?,'alice','message','Door code',?,1)",
      )
      .bind(blast, event, Date.now())
      .run();
    expect(
      (
        await db
          .prepare(
            'SELECT recipient_id FROM activity_source WHERE event_key=? ORDER BY recipient_id',
          )
          .bind(`event_message:${blast}`)
          .all()
      ).results,
    ).toEqual([{ recipient_id: 'bob' }, { recipient_id: 'carol' }]);
  } finally {
    await runtime.worker.dispose();
  }
});
