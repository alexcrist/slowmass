import {
  mkdtemp,
  chmod,
  readFile,
  writeFile,
  rm,
  mkdir,
  stat,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { encrypt, readKey } from './archive.mjs';
import { requiredPhotoKeys } from './photo-keys.mjs';
import { BackupFailure, downloadPhotos, r2Reader } from './backup-photos.mjs';
const run = promisify(execFile);
const [targetArg, keyArg] = process.argv.slice(2);
if (!targetArg || !keyArg)
  throw new Error(
    'Usage: node scripts/ops/backup.mjs <new-encrypted-archive> <key-file>',
  );
process.umask(0o077);
const target = resolve(targetArg),
  key = await readKey(resolve(keyArg));
await stat(target).then(
  () => {
    throw new Error('Backup target already exists.');
  },
  (e) => {
    if (e.code !== 'ENOENT') throw e;
  },
);
const started = Date.now();
const dir = await mkdtemp(join(tmpdir(), 'slowmass-backup-'));
await chmod(dir, 0o700);
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
async function wr(...args) {
  try {
    await run(process.execPath, [wrangler, ...args], {
      maxBuffer: 1024 * 1024,
      timeout: 180000,
    });
  } catch (error) {
    if (error.killed)
      throw new BackupFailure('Cloudflare ' + args[0], 'timeout', true);
    throw new Error(
      `Cloudflare operation failed (${args[0]} ${args[1]}). No complete backup created.`,
    );
  }
}
try {
  await mkdir(join(dir, 'photos'));
  const hosted = process.env.SLOWMASS_BACKUP_R2 === 's3';
  const read = hosted
    ? await r2Reader(
        process.env.CLOUDFLARE_ACCOUNT_ID,
        process.env.CLOUDFLARE_API_TOKEN,
      )
    : async (key, path) => {
        await wr(
          'r2',
          'object',
          'get',
          `slowmass-photos/${key}`,
          '--remote',
          '--file',
          path,
        );
        return readFile(path);
      };
  await wr(
    'd1',
    'export',
    'slowmass',
    '--env',
    'production',
    '--remote',
    '--output',
    join(dir, 'database.sql'),
  );
  const sql = await readFile(join(dir, 'database.sql'), 'utf8');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec(sql);
  const keys = requiredPhotoKeys(db);
  db.close();
  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    databaseSha256: createHash('sha256').update(sql).digest('hex'),
    photos: await downloadPhotos(
      keys,
      join(dir, 'photos'),
      read,
      hosted ? 8 : 1,
    ),
  };
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest), {
    mode: 0o600,
  });
  await run('tar', [
    '-czf',
    join(dir, 'payload.tar.gz'),
    '-C',
    dir,
    'database.sql',
    'manifest.json',
    'photos',
  ]);
  await encrypt(join(dir, 'payload.tar.gz'), target, key);
  console.log(
    JSON.stringify({
      elapsedMs: Date.now() - started,
      createdAt: manifest.createdAt,
      photos: manifest.photos.length,
      encryptedBytes: (await stat(target)).size,
    }),
  );
} catch (error) {
  if (!(error instanceof BackupFailure)) throw error;
  console.error(error.message);
  process.exitCode = error.retrySnapshot ? 75 : 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
