import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, jsonRequest } from '../../api';

const MAX_LENGTH = 2000;

// The report ID stays the same across retries of one report, so a retry after
// a lost response cannot send it twice. It changes only after a confirmed send.
export function BugReportForm() {
  const [id, setId] = useState(() => crypto.randomUUID());
  const [body, setBody] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (sent !== null) heading.current?.focus();
  }, [sent]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (controller.current || !body.trim()) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      await api('/api/bug-reports', {
        ...jsonRequest('POST', { id, body }),
        signal: request.signal,
        timeoutMs: 30_000,
      });
      if (request.signal.aborted) return;
      setSent(body.trim());
      setBody('');
      setId(crypto.randomUUID());
    } catch (error) {
      if (!request.signal.aborted)
        setError(
          error instanceof Error ? error.message : 'Could not send the report.',
        );
    } finally {
      if (!request.signal.aborted) {
        controller.current = null;
        setBusy(false);
      }
    }
  }

  if (sent !== null)
    return (
      <div className="bug-report">
        <div role="status" className="bug-report-sent">
          <h2 ref={heading} tabIndex={-1}>
            Report sent
          </h2>
          <p>We’ll email you if we need more detail.</p>
        </div>
        <p className="bug-report-copy">{sent}</p>
        <button type="button" onClick={() => setSent(null)}>
          Report another bug
        </button>
      </div>
    );

  return (
    <form className="bug-report" onSubmit={(event) => void send(event)}>
      <label className="field-label" htmlFor="bug-report-body">
        What went wrong?
      </label>
      <textarea
        id="bug-report-body"
        rows={6}
        maxLength={MAX_LENGTH}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        aria-describedby="bug-report-help"
        disabled={busy}
        required
      />
      <div id="bug-report-help" className="bug-report-help">
        <span>Say what you did and what you expected.</span>
        <span>
          {body.length}/{MAX_LENGTH}
        </span>
      </div>
      <section
        className="bug-report-details"
        aria-labelledby="bug-report-sent-with"
      >
        <h2 id="bug-report-sent-with">Sent with your report</h2>
        <ul>
          <li>Your username and email, so we can reply</li>
          <li>Your browser and device type</li>
        </ul>
        <p>Photos, captions, comments, and messages are never included.</p>
      </section>
      <button className="primary-button" disabled={busy || !body.trim()}>
        {busy ? 'Sending…' : 'Send report'}
      </button>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
    </form>
  );
}
