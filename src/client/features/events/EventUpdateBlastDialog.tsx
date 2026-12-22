import { useId, useRef, useState, type FormEvent } from 'react';
import { api, jsonRequest } from '../../api';
import { Dialog } from '../../ui/Dialog';
import { answerEmoji, answers, type Answer } from './types';

const people = (count: number) =>
  `${count} ${count === 1 ? 'person' : 'people'}`;

// Hosts choose which answers an update reaches; the other hosts always get it.
// The dialog explains only email delivery, the part hosts need to know.
export function EventUpdateBlastDialog({
  id,
  counts,
  onClose,
  onSent,
}: {
  id: string;
  counts: Record<Answer, number> | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const label = useId();
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<Answer[]>(
    answers.map((answer) => answer.value),
  );
  const [messageId, setMessageId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const reach = counts
    ? audience.reduce((total, answer) => total + counts[answer], 0)
    : null;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending.current || !body.trim() || audience.length === 0) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await api(
        `/api/events/${id}/update-blasts`,
        jsonRequest('POST', { id: messageId, body, audience }),
      );
      onSent();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not send the update blast.',
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  // Everyone is the default, so name the answers only when some are left out.
  const named = answers
    .filter((answer) => audience.includes(answer.value))
    .map((answer) => answer.label);
  const answered =
    audience.length === answers.length
      ? 'who answered'
      : `who answered ${named.join(' or ')}`;
  return (
    <Dialog title="Send email blast" busy={busy} onClose={onClose}>
      <form onSubmit={(event) => void send(event)}>
        <fieldset className="blast-audience" disabled={busy}>
          <legend className="field-label">Send to</legend>
          <div className="blast-audience-options">
            {answers.map((answer) => (
              <label key={answer.value} className="blast-audience-option">
                <input
                  type="checkbox"
                  checked={audience.includes(answer.value)}
                  onChange={(change) => {
                    const chosen = change.target.checked
                      ? [...audience, answer.value]
                      : audience.filter((value) => value !== answer.value);
                    setAudience(
                      answers
                        .map((option) => option.value)
                        .filter((value) => chosen.includes(value)),
                    );
                    setMessageId(crypto.randomUUID());
                  }}
                />
                <span className="blast-audience-check" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <span className="blast-audience-emoji" aria-hidden="true">
                  {answerEmoji[answer.value]}
                </span>
                {answer.label}
                {counts && (
                  <span className="blast-audience-count">
                    {people(counts[answer.value])}
                  </span>
                )}
              </label>
            ))}
          </div>
          {audience.length === 0 && (
            <p className="field-help">Choose at least one answer.</p>
          )}
        </fieldset>
        <label className="field-label" htmlFor={label}>
          Message
        </label>
        <textarea
          id={label}
          required
          maxLength={2000}
          rows={5}
          value={body}
          disabled={busy}
          onChange={(event) => {
            setBody(event.target.value);
            setMessageId(crypto.randomUUID());
          }}
        />
        {audience.length > 0 && (
          <p className="blast-delivery">
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="m3 7 9 6 9-6" />
            </svg>
            <span>
              <strong>
                {reach === null
                  ? `Everyone ${answered} and the other hosts`
                  : `${people(reach)} ${answered} and the other hosts`}
              </strong>{' '}
              get this by email, unless they turned off email for update blasts.
            </span>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary-button"
            disabled={busy || !body.trim() || audience.length === 0}
          >
            {busy ? 'Sending…' : 'Send email blast'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
