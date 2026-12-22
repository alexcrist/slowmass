import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { testRuntime, seedProfilePhotos } from './support/runtime';
import { cleanupAccounts } from '../src/server/features/account';
import { backfillThumbnail, refreshSongs } from '../src/server/features/posts';
import type { Env } from '../src/server/env';

const colors = { background: '#d7d9ca', ink: '#1e2225', muted: '#575c5e' };
const artworkId = '84a147b5-48e7-4607-b0c4-8bee15101bfd';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let runtime: Awaited<ReturnType<typeof testRuntime>>;
let calls: string[];
let status: number;
let title: string;

// Simulated TIDAL boundary with synthetic catalog entries.
function track(trackId: string) {
  return {
    id: trackId,
    type: 'tracks',
    attributes: { title, version: trackId === '2' ? 'Live' : null },
    relationships: {
      artists: { data: [{ id: 'a1', type: 'artists' }] },
      albums: { data: [{ id: 'b1', type: 'albums' }] },
    },
  };
}
const included = [
  { id: 'a1', type: 'artists', attributes: { name: 'Synthetic Artist' } },
  {
    id: 'b1',
    type: 'albums',
    attributes: {},
    relationships: { coverArt: { data: [{ id: 'c1', type: 'artworks' }] } },
  },
  {
    id: 'c1',
    type: 'artworks',
    attributes: {
      files: [
        {
          href: `https://resources.tidal.com/images/${artworkId.replaceAll('-', '/')}/1280x1280.jpg`,
        },
      ],
    },
  },
];
async function tidal(request: Request) {
  const url = new URL(request.url);
  calls.push(url.hostname + url.pathname);
  if (url.hostname === 'auth.tidal.com')
    return {
      status: 200,
      body: JSON.stringify({ access_token: 'synthetic', expires_in: 14400 }),
    };
  if (status !== 200) return { status, body: '{}' };
  if (url.hostname === 'resources.tidal.com')
    return { status: 200, body: `cover ${url.pathname}`, type: 'image/jpeg' };
  if (url.pathname === '/v2/searchResults')
    return {
      status: 200,
      body: JSON.stringify({
        data: [
          {
            id: 's',
            type: 'searchResults',
            relationships: {
              tracks: {
                data: ['2', '1', 'missing'].map((id) => ({
                  id,
                  type: 'tracks',
                })),
              },
            },
          },
        ],
        included: [track('1'), track('2'), ...included],
      }),
    };
  const trackId = url.pathname.split('/').at(-1)!;
  return trackId === '404' || trackId === '400'
    ? { status: Number(trackId), body: '{}' }
    : { status: 200, body: JSON.stringify({ data: track(trackId), included }) };
}
beforeAll(async () => {
  runtime = await testRuntime(
    false,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    tidal,
  );
});
afterAll(async () => {
  await runtime?.worker.dispose();
});
beforeEach(async () => {
  calls = [];
  status = 200;
  title = 'Synthetic Song';
  await runtime.reset();
  for (const member of ['alice', 'bob', 'carol'])
    await runtime.request(member, '/api/people/self', 'PUT', {
      handle: member,
      displayName: member,
      bio: '',
    });
  await seedProfilePhotos(runtime.db);
  await runtime.db.prepare('DELETE FROM follow').run();
  await runtime.request('alice', '/api/people/bob/request', 'POST');
  await runtime.request('bob', '/api/people/alice/accept', 'POST');
});
const publish = (
  member: string | null,
  n = 1,
  changes: Record<string, unknown> = {},
) =>
  runtime.request(member, '/api/posts/song', 'POST', {
    id: id(n),
    caption: 'On repeat',
    trackId: '1',
    colors,
    ...changes,
  });
const count = async (sql: string) =>
  (await runtime.db.prepare(sql).first<{ n: number }>())!.n;

it('searches by name in the service’s order and resolves pasted links', async () => {
  const search = async (q: string) => {
    const response = await runtime.request(
      'alice',
      `/api/songs?q=${encodeURIComponent(q)}`,
    );
    return { status: response.status, body: await response.json() };
  };
  expect(await search('synthetic')).toEqual({
    status: 200,
    body: {
      songs: [
        {
          trackId: '2',
          title: 'Synthetic Song (Live)',
          artist: 'Synthetic Artist',
          artworkId,
        },
        {
          trackId: '1',
          title: 'Synthetic Song',
          artist: 'Synthetic Artist',
          artworkId,
        },
      ],
    },
  });
  for (const link of [
    'https://tidal.com/track/7/u',
    'https://tidal.com/browse/track/7?u',
    'Listen: https://tidal.com/album/3/track/7',
  ])
    expect(await search(link)).toMatchObject({
      status: 200,
      body: { songs: [{ trackId: '7' }] },
    });
  for (const missing of ['404', '400'])
    expect((await search(`https://tidal.com/track/${missing}`)).body).toEqual({
      songs: [],
    });
  expect((await search('https://example.com/track/7')).status).toBe(400);
  expect((await search(' ')).status).toBe(400);
  status = 429;
  expect((await search('busy')).status).toBe(429);
  status = 500;
  expect((await search('down')).status).toBe(502);
});
it('limits search and covers to members with a profile photo', async () => {
  await runtime.db.prepare("DELETE FROM avatar WHERE user_id='carol'").run();
  for (const path of ['/api/songs?q=x', `/media/songs/${artworkId}`]) {
    expect((await runtime.request(null, path)).status).toBe(401);
    expect((await runtime.request('carol', path)).status).toBe(409);
    expect((await runtime.request('alice', path)).status).toBe(200);
  }
  for (const path of [
    `/media/songs/${artworkId}?size=huge`,
    '/media/songs/..%2F..%2Fsecret',
    '/media/songs/not-an-id',
  ])
    expect((await runtime.request('alice', path)).status).toBe(404);
  expect((await publish(null)).status).toBe(401);
  expect((await publish('carol')).status).toBe(409);
});
it('publishes a song into the feed with server-verified details', async () => {
  expect(
    await (
      await publish('bob', 1, { title: 'Forged', artist: 'Forged' })
    ).json(),
  ).toEqual({ id: id(1), state: 'published' });
  const feed = (await (
    await runtime.request('alice', '/api/posts')
  ).json()) as {
    items: unknown[];
  };
  expect(feed.items).toHaveLength(1);
  expect(feed.items[0]).toMatchObject({
    id: id(1),
    handle: 'bob',
    caption: 'On repeat',
    mediaUrl: `/media/posts/${id(1)}`,
    thumbnailUrl: `/media/posts/${id(1)}?size=grid`,
    song: {
      trackId: '1',
      title: 'Synthetic Song',
      artist: 'Synthetic Artist',
      colors,
    },
  });
  expect(JSON.stringify(feed)).not.toContain('objectKey');
  expect(JSON.stringify(feed)).not.toContain('songTitle');
});
it('rejects invalid details without publishing', async () => {
  for (const changes of [
    { id: 'x' },
    { trackId: '1/../2' },
    { trackId: 1 },
    { caption: 'x'.repeat(2001) },
    { colors: { ...colors, muted: '#d7d9ca' } },
    { colors: undefined },
  ])
    expect((await publish('bob', 1, changes)).status).toBe(400);
  expect((await publish('bob', 1, { trackId: '404' })).status).toBe(404);
  status = 500;
  expect((await publish('bob')).status).toBe(502);
  expect(await count('SELECT COUNT(*) AS n FROM post')).toBe(0);
  status = 200;
  expect((await publish('bob')).status).toBe(200);
});
it('makes retries and simultaneous requests one post', async () => {
  const responses = await Promise.all([
    publish('bob'),
    publish('bob'),
    publish('bob'),
  ]);
  expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
  expect((await publish('bob')).status).toBe(200);
  expect((await publish('bob', 1, { trackId: '2' })).status).toBe(409);
  expect((await publish('bob', 1, { caption: 'Other' })).status).toBe(409);
  expect((await publish('alice')).status).toBe(409);
  expect(await count('SELECT COUNT(*) AS n FROM post')).toBe(1);
  expect(await count('SELECT COUNT(*) AS n FROM post_song')).toBe(1);
});
it('never turns a photo draft into a song', async () => {
  await runtime.db
    .prepare(
      "INSERT INTO post(id,user_id,caption,alt_text,created_at,state) VALUES(?,'bob','On repeat','',1,'pending')",
    )
    .bind(id(1))
    .run();
  expect((await publish('bob')).status).toBe(409);
  expect(await count('SELECT COUNT(*) AS n FROM post_song')).toBe(0);
});
it('limits songs to ten a day, counting deleted ones, apart from photos', async () => {
  for (let n = 1; n <= 10; n++)
    expect((await publish('bob', n)).status).toBe(200);
  await runtime.request('bob', `/api/posts/${id(1)}`, 'DELETE');
  expect((await publish('bob', 11)).status).toBe(429);
  expect((await publish('alice', 12)).status).toBe(200);
  expect(await count('SELECT COUNT(*) AS n FROM photo_attempt')).toBe(0);
  await runtime.db
    .prepare('UPDATE post_song SET created_at=created_at-86400001')
    .run();
  expect((await publish('bob', 11)).status).toBe(200);
});
it('serves covers only to viewers of the post, from our own origin', async () => {
  await publish('bob');
  const path = `/media/posts/${id(1)}`;
  const response = await runtime.request('alice', path);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('image/jpeg');
  expect(response.headers.get('Cache-Control')).toBe('private, max-age=86400');
  expect(await response.text()).toContain('/1080x1080.jpg');
  expect(
    await (await runtime.request('alice', `${path}?size=grid`)).text(),
  ).toContain('/640x640.jpg');
  const read = async (member: string | null) =>
    (await runtime.request(member, path)).status;
  expect(await read('carol')).toBe(404);
  expect(await read(null)).toBe(404);
  await runtime.request('carol', '/api/people/bob/request', 'POST');
  expect(await read('carol')).toBe(404);
  // A cached cover never outlives access.
  await runtime.db
    .prepare("DELETE FROM follow WHERE follower_id='alice'")
    .run();
  expect(await read('alice')).toBe(404);
  expect(await read('bob')).toBe(200);
  await runtime.request('bob', path.replace('/media', '/api'), 'DELETE');
  expect(await read('bob')).toBe(404);
});
it('allows only TIDAL’s player as a frame', async () => {
  const policy = (await runtime.request('alice', '/api/posts')).headers.get(
    'Content-Security-Policy',
  )!;
  expect(policy).toContain('frame-src https://embed.tidal.com;');
  expect(readFileSync('public/_headers', 'utf8')).toContain(policy);
});
it('erases the song when its post or account is deleted, without photo cleanup', async () => {
  await publish('bob', 1);
  await publish('bob', 2);
  const kept = () =>
    count(
      "SELECT COUNT(*) AS n FROM post_song WHERE track_id!='' OR title!='' OR artist!='' OR artwork_id!=''",
    );
  await runtime.request('bob', `/api/posts/${id(1)}`, 'DELETE');
  expect(await kept()).toBe(1);
  await runtime.db.batch([
    runtime.db.prepare(
      "UPDATE membership SET status='deleted' WHERE user_id='bob'",
    ),
    runtime.db.prepare(
      "INSERT INTO account_deletion(user_id,requested_at) VALUES('bob',1)",
    ),
  ]);
  await cleanupAccounts(runtime.db as unknown as D1Database);
  expect(await kept()).toBe(0);
  expect(
    await count(
      "SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key LIKE 'song/%'",
    ),
  ).toBe(0);
});
it('describes activity about a song as a song', async () => {
  await publish('bob');
  await runtime.request('alice', `/api/interactions/${id(1)}/like`, 'PUT');
  const page = (await (
    await runtime.request('bob', '/api/notifications')
  ).json()) as { items: { kind: string }[] };
  expect(page.items.find((item) => item.kind === 'likes')).toMatchObject({
    song: true,
    postId: id(1),
  });
});
it('refreshes saved details weekly and keeps them through failures', async () => {
  await publish('bob');
  const env = {
    DB: runtime.db,
    TIDAL_CLIENT_ID: 'synthetic-tidal-client',
    TIDAL_CLIENT_SECRET: 'synthetic-tidal-secret',
  } as unknown as Env;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { body, status } = await tidal(new Request(input, init));
    return new Response(body, { status });
  }) as typeof fetch;
  const saved = () =>
    runtime.db
      .prepare('SELECT title,refreshed_at AS at FROM post_song')
      .first<{ title: string; at: number }>();
  try {
    title = 'Renamed';
    await refreshSongs(env);
    expect((await saved())!.title).toBe('Synthetic Song');
    await runtime.db.prepare('UPDATE post_song SET refreshed_at=1').run();
    status = 500;
    await refreshSongs(env);
    expect(await saved()).toEqual({ title: 'Synthetic Song', at: 1 });
    status = 404;
    await refreshSongs(env);
    expect((await saved())!.title).toBe('Synthetic Song');
    expect((await saved())!.at).toBeGreaterThan(1);
    await runtime.db.prepare('UPDATE post_song SET refreshed_at=1').run();
    status = 200;
    await refreshSongs(env);
    expect((await saved())!.title).toBe('Renamed');
  } finally {
    globalThis.fetch = original;
  }
});
it('keeps songs out of thumbnail backfill', async () => {
  await publish('bob');
  await backfillThumbnail({
    DB: runtime.db,
    IMAGES: {},
  } as unknown as Env);
  expect(await count('SELECT COUNT(*) AS n FROM photo_attempt')).toBe(0);
});
