import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AwsClient } from 'aws4fetch';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// Never propagate provider errors, which can include keys, URLs or headers.
export class BackupFailure extends Error {
  constructor(stage, status, retrySnapshot = false) {
    super(`${stage} failed (${status}). No complete backup created.`);
    this.retrySnapshot = retrySnapshot;
  }
}

async function request(stage, send, read) {
  for (let attempt = 1; ; attempt++) {
    let status = 'transport';
    try {
      const response = await send(AbortSignal.timeout(30000));
      if (response.status === 200) return await read(response);
      status = response.status;
      await response.body?.cancel();
    } catch (error) {
      if (error instanceof BackupFailure) throw error;
      if (error.name === 'TimeoutError') status = 'timeout';
    }
    const transient =
      typeof status === 'string' ||
      status === 408 ||
      status === 429 ||
      status >= 500;
    if (!transient || attempt === 4)
      throw new BackupFailure(
        stage,
        status,
        transient || (stage === 'R2 download' && status === 404),
      );
    console.error(JSON.stringify({ stage, status, retry: attempt }));
    await sleep((500 + Math.random() * 500) * 2 ** (attempt - 1));
  }
}

export async function r2Reader(account, token) {
  if (!/^[a-f0-9]{32}$/.test(account) || !token)
    throw new BackupFailure('Cloudflare configuration', 'missing or invalid');
  // Cloudflare documents the token ID and SHA-256 of its value as the
  // corresponding S3 credentials. Keep both in memory only.
  const accessKeyId = await request(
    'Account token verification',
    (signal) =>
      fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/tokens/verify`,
        {
          headers: { Authorization: `Bearer ${token}` },
          redirect: 'error',
          signal,
        },
      ),
    async (response) => {
      const { result } = await response.json();
      if (result?.status !== 'active' || !result.id)
        throw new BackupFailure('Account token verification', 'inactive');
      return result.id;
    },
  );
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey: sha256(token),
    region: 'auto',
    service: 's3',
    retries: 0,
  });
  return async (key, path) => {
    const bytes = await request(
      'R2 download',
      (signal) =>
        client.fetch(
          `https://${account}.r2.cloudflarestorage.com/slowmass-photos/${key}`,
          { signal, redirect: 'error' },
        ),
      async (response) => {
        const size = Number(response.headers.get('content-length'));
        if (!Number.isSafeInteger(size) || size < 1 || size > 8 * 1024 * 1024) {
          await response.body?.cancel();
          throw new BackupFailure('R2 download', 'invalid size');
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length !== size) throw new Error('Truncated response');
        return bytes;
      },
    );
    await writeFile(path, bytes);
    return bytes;
  };
}

export async function downloadPhotos(keys, directory, read, concurrency) {
  const started = Date.now();
  const photos = [];
  let failure;
  const pending = keys.values();
  async function worker() {
    for (const { object_key: key } of pending) {
      if (failure) return;
      try {
        if (!/^(posts|avatars|events)\/[a-f0-9-]+\.webp$/.test(key))
          throw new BackupFailure('Photo validation', 'unexpected key');
        const filename = sha256(key) + '.webp';
        const path = join(directory, filename);
        const bytes = await read(key, path);
        if (!bytes.length) throw new BackupFailure('Photo validation', 'empty');
        photos.push({
          key,
          filename,
          bytes: bytes.length,
          sha256: sha256(bytes),
        });
        if (photos.length % 100 === 0)
          console.error(
            JSON.stringify({
              downloaded: photos.length,
              total: keys.length,
              elapsedMs: Date.now() - started,
            }),
          );
      } catch (error) {
        failure ??= error;
        return;
      }
    }
  }
  // Drain in-flight writes before cleanup, including on the first failure.
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (failure) throw failure;
  return photos;
}
