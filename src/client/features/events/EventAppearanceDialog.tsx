import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  fontPairings,
  themes,
  type EventAppearance,
  type Theme,
} from '../../../shared/event-appearance';
import { api, jsonRequest } from '../../api';
import { Dialog } from '../../ui/Dialog';
import { palettes, pairings } from './appearance';
import type { EventView } from './types';

// A still miniature of the theme's backdrop: its gradient with the glows in
// place, for the picker's tiles.
function themeSwatch(theme: Theme) {
  const palette = palettes[theme];
  return [
    ...palette.glows.map(
      (glow) =>
        `radial-gradient(${glow.stretch * 60}% 60% at ${glow.x}% ${glow.y}%, ${glow.color}, transparent)`,
    ),
    `linear-gradient(180deg, ${palette.canvas.join(', ')})`,
  ].join(', ');
}

type Tab = 'theme' | 'font';

// One Style dialog with Theme and Font tabs. Choices preview on the page
// behind it immediately; Save keeps them and Cancel restores the saved look.
export function EventAppearanceDialog({
  id,
  appearance,
  onPreview,
  onClose,
  onReloaded,
  onSaved,
}: {
  // New events keep selections in the form until creation; existing events
  // save independently with the current appearance as a concurrency guard.
  id?: string;
  appearance: EventAppearance;
  onPreview: (appearance: EventAppearance) => void;
  onClose: () => void;
  onReloaded: (appearance: EventAppearance) => void;
  onSaved: (appearance: EventAppearance) => void;
}) {
  const tabsId = useId();
  const [tab, setTab] = useState<Tab>('theme');
  const [expected, setExpected] = useState(appearance);
  const [draft, setDraft] = useState(appearance);
  const [pending, setPending] = useState<'save' | 'reload' | null>(null);
  const busy = pending !== null;
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function preview(next: EventAppearance) {
    setDraft(next);
    setError('');
    onPreview(next);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (request.current) return;
    if (!id) {
      onSaved(draft);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending('save');
    setError('');
    try {
      const result = await api<{ appearance: EventAppearance }>(
        `/api/events/${id}/appearance`,
        {
          ...jsonRequest('PATCH', { appearance: draft, expected }),
          signal: controller.signal,
          timeoutMs: 30_000,
        },
      );
      if (!controller.signal.aborted) onSaved(result.appearance);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error
            ? failure.message
            : 'Appearance could not be saved. Try again.',
        );
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(null);
      }
    }
  }
  async function reload() {
    if (!id || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending('reload');
    setError('');
    try {
      const result = await api<{ event: EventView }>(`/api/events/${id}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!result.event.viewer.isHost || result.event.cancelled)
        throw new Error(
          'Only hosts can edit an event that hasn’t been cancelled.',
        );
      // Reload only appearance, keeping unsaved event details in the form.
      setExpected(result.event.appearance);
      preview(result.event.appearance);
      onReloaded(result.event.appearance);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error
            ? failure.message
            : 'Appearance could not be loaded. Try again.',
        );
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(null);
      }
    }
  }
  function moveTab(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab === 'theme' ? 'font' : 'theme';
    setTab(next);
    document.getElementById(`${tabsId}-${next}-tab`)?.focus();
  }
  return (
    <Dialog title="Style" onClose={onClose} busy={busy}>
      <div
        className="appearance-tabs"
        role="tablist"
        aria-label="Style"
        onKeyDown={moveTab}
      >
        {(['theme', 'font'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${tabsId}-${value}-tab`}
            aria-selected={tab === value}
            aria-controls={`${tabsId}-${value}`}
            tabIndex={tab === value ? 0 : -1}
            onClick={() => setTab(value)}
          >
            {value === 'theme' ? 'Theme' : 'Font'}
          </button>
        ))}
      </div>
      <form onSubmit={(event) => void save(event)}>
        {tab === 'theme' ? (
          <fieldset
            className="appearance-fieldset"
            disabled={busy}
            role="tabpanel"
            id={`${tabsId}-theme`}
            aria-labelledby={`${tabsId}-theme-tab`}
          >
            <legend className="visually-hidden">Theme</legend>
            <div className="appearance-themes">
              {themes.map((id) => (
                <label key={id} className="appearance-theme">
                  <input
                    className="visually-hidden"
                    type="radio"
                    name="event-theme"
                    value={id}
                    checked={draft.theme === id}
                    onChange={() => preview({ ...draft, theme: id })}
                  />
                  <span
                    className="appearance-swatch"
                    aria-hidden="true"
                    style={{
                      background: themeSwatch(id),
                      color: palettes[id].detail,
                    }}
                  >
                    Aa
                  </span>
                  <span>{palettes[id].name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <fieldset
            className="appearance-fieldset"
            disabled={busy}
            role="tabpanel"
            id={`${tabsId}-font`}
            aria-labelledby={`${tabsId}-font-tab`}
          >
            <legend className="visually-hidden">Fonts</legend>
            <div className="appearance-fonts">
              {fontPairings.map((id) => (
                <label key={id} className="appearance-font">
                  <input
                    type="radio"
                    name="event-font"
                    value={id}
                    checked={draft.fontPairing === id}
                    onChange={() => preview({ ...draft, fontPairing: id })}
                  />
                  <span className="appearance-font-copy">
                    <strong
                      style={{
                        fontFamily: pairings[id].heading,
                        fontWeight: pairings[id].headingWeight,
                      }}
                    >
                      {pairings[id].name}
                    </strong>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {error && (
          <div>
            <p role="alert" className="error-message">
              {error}
            </p>
            <button type="button" onClick={() => void reload()} disabled={busy}>
              Reload appearance
            </button>
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary-button" disabled={busy}>
            {pending === 'save'
              ? 'Saving…'
              : pending === 'reload'
                ? 'Loading…'
                : 'Save style'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
