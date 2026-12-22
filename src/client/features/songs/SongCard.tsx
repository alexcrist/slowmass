import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import type { SongColors } from '../../../shared/song-colors';

export type SongDetails = {
  trackId: string;
  title: string;
  artist: string;
  colors: SongColors;
};

// One song plays at a time: opening a card closes the one before it.
let closeOpenCard: (() => void) | null = null;

// Half of the turn in styles.css, when the back starts to show.
const HALF_TURN_MS = 240;

// The cover, which turns over to the service's own player. Nothing loads from
// the service until then, and turning back removes its frame, which stops the
// sound even when its controls are stuck.
export function SongCard({
  song,
  coverUrl,
  coverRef,
  priority = false,
  onChange,
}: {
  song: SongDetails;
  coverUrl: string;
  coverRef?: Ref<HTMLImageElement>;
  priority?: boolean;
  // Offered while composing, in the style of the card's own controls.
  onChange?: () => void;
}) {
  const [turned, setTurned] = useState(false);
  // The player starts loading on the tap, in its own layer that turns in step
  // with the card, and fades in as soon as it has loaded and the back faces
  // forward. Both turns are CSS transitions, so nothing here interrupts them.
  const [loaded, setLoaded] = useState(false);
  const [facing, setFacing] = useState(false);
  const cover = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const closeSelf = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    if (moveFocus.current)
      (turned ? closeButton : cover).current?.focus({ preventScroll: true });
    moveFocus.current = false;
    if (!turned) return;
    const timer = setTimeout(() => setFacing(true), HALF_TURN_MS);
    return () => clearTimeout(timer);
  }, [turned]);
  function open() {
    closeOpenCard?.();
    closeSelf.current = () => close(false);
    closeOpenCard = closeSelf.current;
    moveFocus.current = true;
    setTurned(true);
  }
  function close(focus = true) {
    if (closeOpenCard === closeSelf.current) closeOpenCard = null;
    moveFocus.current = focus;
    setTurned(false);
    setLoaded(false);
    setFacing(false);
  }
  useEffect(
    () => () => {
      if (closeOpenCard === closeSelf.current) closeOpenCard = null;
    },
    [],
  );
  const ready = loaded && facing;

  return (
    <div
      className="song-card"
      data-turned={turned || undefined}
      style={
        {
          '--song-background': song.colors.background,
          '--song-ink': song.colors.ink,
          '--song-muted': song.colors.muted,
        } as CSSProperties
      }
      onClick={(event) => {
        // Anywhere on the card turns it over, and anywhere around the player
        // turns it back. The cover and controls handle their own clicks.
        const target = event.target as Element;
        if (target.closest('button, a')) return;
        if (!turned) open();
        else if (!target.closest('.song-player, .song-placeholder')) close();
      }}
    >
      <div className="song-flipper">
        <div className="song-turn">
          <div className="song-side song-front" inert={turned}>
            <button
              ref={cover}
              type="button"
              className="song-cover"
              aria-label={`Listen to ${song.title} by ${song.artist}`}
              onClick={open}
            >
              <img
                ref={coverRef}
                src={coverUrl}
                alt=""
                width={1080}
                height={1080}
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : 'auto'}
                decoding="async"
              />
            </button>
            <p className="song-line song-controls">
              <span>
                <strong>{song.title}</strong> {song.artist}
              </span>
              {onChange && (
                <button type="button" onClick={onChange}>
                  Change<span className="visually-hidden"> song</span>
                </button>
              )}
            </p>
          </div>
          <div className="song-side song-back" inert={!turned}>
            <div className="song-placeholder" />
            <div className="song-line song-controls">
              <button ref={closeButton} type="button" onClick={() => close()}>
                Close
              </button>
              {/* Offers the listener's own music service. */}
              <a
                href={`https://tidal.com/track/${encodeURIComponent(song.trackId)}/u`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open song
                <svg
                  viewBox="0 0 24 24"
                  width={16}
                  height={16}
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M8 16 17 7M9 7h8v8" />
                </svg>
              </a>
            </div>
          </div>
        </div>
        <div className="song-player" data-ready={ready || undefined}>
          {turned && (
            <>
              {!ready && <p role="status">Loading…</p>}
              <iframe
                title={`Player for ${song.title} by ${song.artist}`}
                src={`https://embed.tidal.com/tracks/${encodeURIComponent(song.trackId)}?layout=gridify`}
                allow="autoplay; encrypted-media; fullscreen; clipboard-write https://embed.tidal.com; web-share"
                sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
                onLoad={() => setLoaded(true)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// The same card before a song is chosen, so choosing one fills it in place.
export function EmptySongCard({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="song-card song-card-empty">
      <div className="song-flipper">
        <button type="button" className="song-cover" onClick={onChoose}>
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 18V5l11-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="17" cy="16" r="3" />
          </svg>
          <strong>Add song</strong>
        </button>
        <p className="song-line" aria-hidden="true">
          <span>Song and artist</span>
        </p>
      </div>
    </div>
  );
}
