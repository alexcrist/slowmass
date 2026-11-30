import { spawnSync } from 'node:child_process';
import { announcementSql } from './announce-sql.mjs';

// Counts, or with --queue queues, a one-time announcement for members who
// have been inactive for at least --inactive-days. The minute email cron
// sends queued rows (20 a minute) and skips members with nothing waiting.
// Prints counts only, never member data.
const usage =
  'Usage: npm run announce -- <announcement> [--inactive-days N] [--limit N] [--queue] [--remote]';
const args = process.argv.slice(2);
const options = { inactiveDays: 7, limit: 5000, queue: false, remote: false };
let announcement;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--queue') options.queue = true;
  else if (arg === '--remote') options.remote = true;
  else if (arg === '--inactive-days') options.inactiveDays = Number(args[++i]);
  else if (arg === '--limit') options.limit = Number(args[++i]);
  else if (!announcement && !arg.startsWith('--')) announcement = arg;
  else {
    console.error(usage);
    process.exit(1);
  }
}
if (!announcement) {
  console.error(usage);
  process.exit(1);
}
let sql;
try {
  sql = announcementSql({ announcement, ...options, now: Date.now() });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const result = spawnSync(
  process.execPath,
  [
    'node_modules/wrangler/bin/wrangler.js',
    'd1',
    'execute',
    'slowmass',
    ...(options.remote ? ['--env', 'production', '--remote'] : ['--local']),
    `--command=${sql}`,
    '--json',
  ],
  { encoding: 'utf8' },
);
if (result.status !== 0) {
  console.error(
    'Announcement query failed; check Cloudflare access and migrations.',
  );
  process.exit(1);
}
const [output] = JSON.parse(result.stdout);
if (options.queue) console.log(`Queued: ${output.meta.changes}`);
else console.log(`Eligible: ${output.results[0].eligible}`);
