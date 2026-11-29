import { useId, type FormEvent, type ReactNode } from 'react';
import { useViewer } from './Viewer';

// The member's avatar beside a filled text box that grows with its draft,
// ending in a Post button that is enabled while the draft can be submitted.
// An accessory control can sit at the field's start (a photo button) and an
// attachment below it; with `textOptional`, `canSubmit` alone enables Post.
export function Composer({
  label,
  placeholder,
  maxLength,
  value,
  busy,
  canSubmit,
  submitLabel,
  pendingLabel,
  onChange,
  onSubmit,
  accessory,
  attachment,
  textOptional = false,
}: {
  label: string;
  placeholder: string;
  maxLength: number;
  value: string;
  busy: boolean;
  canSubmit: boolean;
  submitLabel: string;
  pendingLabel: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  accessory?: ReactNode;
  attachment?: ReactNode;
  textOptional?: boolean;
}) {
  const id = useId();
  const viewer = useViewer();
  return (
    <form className="composer" onSubmit={onSubmit}>
      {viewer &&
        (viewer.avatar ? (
          <img
            className="composer-avatar"
            src={viewer.avatar}
            width={32}
            height={32}
            alt=""
          />
        ) : (
          <span className="composer-avatar" aria-hidden="true">
            {viewer.displayName.trim().charAt(0).toUpperCase()}
          </span>
        ))}
      <div className="composer-field">
        {accessory}
        <label className="visually-hidden" htmlFor={id}>
          {label}
        </label>
        <div className="composer-input">
          <span className="composer-size" aria-hidden="true">
            {value + ' '}
          </span>
          <textarea
            id={id}
            required={!textOptional}
            maxLength={maxLength}
            rows={1}
            placeholder={placeholder}
            value={value}
            disabled={busy}
            onChange={(change) => onChange(change.target.value)}
          />
        </div>
        <button
          className="composer-submit"
          type="submit"
          disabled={busy || !canSubmit || (!textOptional && !value.trim())}
          aria-label={busy ? pendingLabel : submitLabel}
        >
          Post
        </button>
      </div>
      {attachment && <div className="composer-attachment">{attachment}</div>}
    </form>
  );
}
