import { useState } from 'react';

// A button that copies a link. Only when the clipboard is unavailable does the
// link itself appear, in a field that selects itself for copying by hand.
export function CopyLink({
  url,
  name,
}: {
  url: string;
  name: 'event link' | 'invite link';
}) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  return (
    <>
      <button
        type="button"
        className="primary-button link-copy"
        onClick={() => void copy()}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
        </svg>
        {`Copy ${name}`}
      </button>
      {result && (
        <p role="status">
          {result === 'copied'
            ? 'Link copied.'
            : 'Couldn’t copy the link. Select it and copy it instead.'}
        </p>
      )}
      {result === 'failed' && (
        <input
          readOnly
          aria-label={`Your ${name}`}
          value={url}
          onFocus={(focus) => focus.target.select()}
        />
      )}
    </>
  );
}
