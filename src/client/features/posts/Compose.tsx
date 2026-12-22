import { useRef, useState, type KeyboardEvent } from 'react';
import { PhotoCompose } from './PhotoCompose';
import { SongCompose } from './SongCompose';

const kinds = [
  { id: 'photo', label: 'Photo' },
  { id: 'song', label: 'Song' },
] as const;
type Kind = (typeof kinds)[number]['id'];

export function Compose({
  handle,
  onPublished,
  onCancel,
}: {
  handle: string;
  onPublished: () => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<Kind>('photo');
  // The song form starts on the first visit. Both then stay mounted, so
  // switching never drops a cropped photo, a chosen song, or the caption.
  const [songVisited, setSongVisited] = useState(false);
  const [caption, setCaption] = useState('');
  // A submitted post holds its tab until it is saved or cancelled.
  const [locked, setLocked] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  function select(next: Kind) {
    if (next === 'song') setSongVisited(true);
    setKind(next);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    if (locked) return;
    const next = kind === 'photo' ? 1 : 0;
    select(kinds[next].id);
    tabs.current[next]?.focus();
  }
  const form = {
    handle,
    caption,
    onCaption: setCaption,
    onLocked: setLocked,
    onPublished,
    onCancel,
  };
  return (
    <>
      <div
        className="compose-tabs"
        role="tablist"
        aria-label="Post type"
        onKeyDown={onKeyDown}
      >
        {kinds.map(({ id, label }, index) => (
          <button
            key={id}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            id={`compose-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={kind === id}
            aria-controls={`compose-${id}`}
            tabIndex={kind === id ? 0 : -1}
            disabled={locked && kind !== id}
            onClick={() => select(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        id="compose-photo"
        role="tabpanel"
        aria-labelledby="compose-tab-photo"
        hidden={kind !== 'photo'}
      >
        <PhotoCompose {...form} />
      </div>
      <div
        id="compose-song"
        role="tabpanel"
        aria-labelledby="compose-tab-song"
        hidden={kind !== 'song'}
      >
        {songVisited && <SongCompose {...form} active={kind === 'song'} />}
      </div>
    </>
  );
}
