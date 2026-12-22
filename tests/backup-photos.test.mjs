import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requiredPhotoKeys } from '../scripts/ops/photo-keys.mjs';
import { downloadPhotos, r2Reader } from '../scripts/ops/backup-photos.mjs';

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));
const account = 'a'.repeat(32);
const key = 'posts/ab.webp';
function mockCloudflare() {
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ result: { id: 'synthetic', status: 'active' } }),
    );
  vi.stubGlobal('fetch', send);
  return send;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('signs R2 reads, retries transport and provider failures and saves only complete bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slowmass-read-'));
  try {
    const send = mockCloudflare()
      .mockRejectedValueOnce(new Error('sensitive provider detail'))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response('test', { headers: { 'content-length': '4' } }),
      );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = await r2Reader(account, 'fake-token');
    const photos = await downloadPhotos([{ object_key: key }], dir, read, 8);
    expect(await readFile(join(dir, photos[0].filename), 'utf8')).toBe('test');
    expect(send).toHaveBeenCalledTimes(5);
    for (const [request] of send.mock.calls.slice(1)) {
      expect(request.url).toBe(
        `https://${account}.r2.cloudflarestorage.com/slowmass-photos/${key}`,
      );
      expect(request.headers.get('authorization')).toMatch(
        /^AWS4-HMAC-SHA256 Credential=synthetic\//,
      );
      expect(request.redirect).toBe('error');
    }
    expect(log).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /sensitive|fake-token|ab.webp/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 15000);

it.each([
  [403, false],
  [404, true],
])(
  'does not repeat HTTP %i on the same snapshot',
  async (status, retrySnapshot) => {
    const send = mockCloudflare().mockResolvedValueOnce(
      new Response('sensitive', { status }),
    );
    const read = await r2Reader(account, 'fake-token');
    await expect(read(key)).rejects.toMatchObject({
      retrySnapshot,
      message: `R2 download failed (${status}). No complete backup created.`,
    });
    expect(send).toHaveBeenCalledTimes(2);
  },
);

it('bounds parallelism and drains the other workers after failure', async () => {
  const keys = Array.from({ length: 20 }, (_, i) => ({
    object_key: `posts/${i}.webp`,
  }));
  let active = 0;
  const read = vi.fn(async (key) => {
    active++;
    try {
      if (key === 'posts/0.webp') throw new Error('failed');
      await new Promise((resolve) => setImmediate(resolve));
      return Buffer.from('test');
    } finally {
      active--;
    }
  });
  await expect(downloadPhotos(keys, 'unused', read, 8)).rejects.toThrow(
    'failed',
  );
  expect(read).toHaveBeenCalledTimes(8);
  expect(active).toBe(0);
});

it('requests one fresh snapshot after four truncated downloads', async () => {
  const send = mockCloudflare().mockImplementation(
    async () => new Response('x', { headers: { 'content-length': '2' } }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const read = await r2Reader(account, 'fake-token');
  await expect(read(key)).rejects.toMatchObject({ retrySnapshot: true });
  expect(send).toHaveBeenCalledTimes(5);
});

it('rejects an oversized response before writing bytes', async () => {
  mockCloudflare().mockResolvedValueOnce(
    new Response(null, { headers: { 'content-length': '8388609' } }),
  );
  const read = await r2Reader(account, 'fake-token');
  await expect(read(key)).rejects.toMatchObject({ retrySnapshot: false });
});
it('leaves song covers, which are never stored, out of backups', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE post(object_key TEXT,state TEXT);
    CREATE TABLE avatar(object_key TEXT);
    INSERT INTO post VALUES('posts/a.webp','published'),('song/b','published')`);
  expect(requiredPhotoKeys(db).map((row) => row.object_key)).toEqual([
    'posts/a.webp',
  ]);
});
