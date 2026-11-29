import type { Env } from '../../env';
import { sendOperatorEmail } from '../../email';
import { rootMemberEmail } from '../../membership';

export const BUG_REPORT_MAX_LENGTH = 2000;
export const BUG_REPORTS_PER_DAY = 10;
const USER_AGENT_MAX_LENGTH = 300;
const DAY = 86400000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type BugReportInput = { id: string; body: string };

// Validates untrusted input; length counts characters as SQLite does.
export function parseBugReport(value: unknown): BugReportInput | null {
  if (!value || typeof value !== 'object') return null;
  const { id, body } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !ID.test(id) || typeof body !== 'string')
    return null;
  const text = body.trim();
  const length = [...text].length;
  return length && length <= BUG_REPORT_MAX_LENGTH ? { id, body: text } : null;
}

// Stores a report and emails it to the operator. A retry with the same ID
// returns 'duplicate' without storing or emailing again. Any member may
// report, with or without a profile photo, up to the rolling daily limit.
export async function submitBugReport(
  env: Env,
  userId: string,
  report: BugReportInput,
  userAgent: string,
): Promise<'sent' | 'duplicate' | 'limited' | 'conflict'> {
  const now = Date.now();
  const agent = [...userAgent].slice(0, USER_AGENT_MAX_LENGTH).join('');
  // One statement checks the limit and inserts, so concurrent submissions
  // cannot exceed it.
  const inserted = await env.DB.prepare(
    `INSERT INTO bug_report (id, user_id, body, user_agent, created_at)
    SELECT ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM bug_report WHERE user_id=? AND created_at>?) < ?
    ON CONFLICT (id) DO NOTHING`,
  )
    .bind(
      report.id,
      userId,
      report.body,
      agent,
      now,
      userId,
      now - DAY,
      BUG_REPORTS_PER_DAY,
    )
    .run();
  if (!inserted.meta.changes) {
    const owner = await env.DB.prepare(
      'SELECT user_id FROM bug_report WHERE id=?',
    )
      .bind(report.id)
      .first<string>('user_id');
    return owner === null
      ? 'limited'
      : owner === userId
        ? 'duplicate'
        : 'conflict';
  }
  const status = await emailReport(env, userId, report, agent, now);
  await env.DB.prepare('UPDATE bug_report SET email_status=? WHERE id=?')
    .bind(status, report.id)
    .run();
  return 'sent';
}

async function emailReport(
  env: Env,
  userId: string,
  report: BugReportInput,
  agent: string,
  now: number,
) {
  const [to, reporter] = await Promise.all([
    rootMemberEmail(env.DB),
    env.DB.prepare(
      `SELECT u.email, p.handle, p.display_name AS displayName
      FROM user u LEFT JOIN profile p ON p.user_id=u.id WHERE u.id=?`,
    )
      .bind(userId)
      .first<{
        email: string;
        handle: string | null;
        displayName: string | null;
      }>(),
  ]);
  if (!to || !reporter) return 'rejected';
  const who = reporter.handle
    ? `@${reporter.handle} (${reporter.displayName})`
    : 'A member without a profile';
  return sendOperatorEmail(env, {
    to,
    replyTo: reporter.email,
    subject: `slowmass bug report from ${reporter.handle ? `@${reporter.handle}` : 'a member'}`,
    text: `${who} <${reporter.email}> reported a bug. Reply to this email to answer them.\n\n${report.body}\n\nBrowser: ${agent || 'unknown'}\nSent: ${new Date(now).toISOString()}\nReport ID: ${report.id}`,
  });
}
