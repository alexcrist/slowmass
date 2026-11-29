import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Env } from '../../env';
import { getActiveSession } from '../../auth';
import { authConfigured } from '../../auth/options';
import { BUG_REPORTS_PER_DAY, parseBugReport, submitBugReport } from './index';

export const bugReports = new Hono<{ Bindings: Env }>();
bugReports.use(
  '*',
  bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: 'Request is too large.' }, 413),
  }),
);

bugReports.post('/', async (c) => {
  if (!authConfigured(c.env))
    return c.json({ error: 'Sign-in is not available yet.' }, 503);
  const session = await getActiveSession(c.env, c.req.raw.headers);
  if (!session) return c.json({ error: 'Sign in to continue.' }, 401);
  const report = parseBugReport(await c.req.json().catch(() => null));
  if (!report)
    return c.json(
      { error: 'Describe the bug in 2,000 characters or fewer.' },
      400,
    );
  const result = await submitBugReport(
    c.env,
    session.user.id,
    report,
    c.req.header('User-Agent') ?? '',
  );
  if (result === 'limited')
    return c.json(
      {
        error: `You can send ${BUG_REPORTS_PER_DAY} bug reports a day. Try again tomorrow.`,
      },
      429,
    );
  if (result === 'conflict')
    return c.json({ error: 'Could not send the report. Try again.' }, 409);
  return c.json({ ok: true });
});
