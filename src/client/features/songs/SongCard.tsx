import {
  useEffect,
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
// `stalled` is a song that ran out of audio partway through.
type Playback = 'stopped' | 'loading' | 'playing' | 'stalled' | 'failed';

// Until the browser knows the real length; previews are all about this long.
const PREVIEW_SECONDS = 30;

// One song plays at a time: starting one pauses the one before it.
let playing: HTMLAudioElement | null = null;

// The cover plays and pauses a preview that comes through our own server, so
// the music service never sees the listener. Nothing loads until the first tap.
export function SongCard({
  song,
  coverUrl,
  previewUrl,
  coverRef,
  priority = false,
  onChange,
}: {
  song: SongDetails;
  coverUrl: string;
  previewUrl: string;
  coverRef?: Ref<HTMLImageElement>;
  priority?: boolean;
  // Offered while composing, in place of the link to the song.
  onChange?: () => void;
}) {
  const [playback, setPlayback] = useState<Playback>('stopped');
  const [progress, setProgress] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const waiting = playback === 'loading' || playback === 'stalled';
  const active = playback === 'playing' || waiting;

  function discard() {
    const current = audio.current;
    audio.current = null;
    if (!current) return;
    if (playing === current) playing = null;
    current.pause();
    // Also ends a download that is still running.
    current.removeAttribute('src');
    current.load();
  }
  useEffect(() => discard, []);

  function createAudio() {
    const created = new Audio(previewUrl);
    // Events from a discarded player arrive late and must not count.
    const on = (name: string, handle: () => void) =>
      created.addEventListener(name, () => {
        if (audio.current === created) handle();
      });
    on('playing', () => setPlayback('playing'));
    on('waiting', () =>
      setPlayback((now) => (now === 'loading' ? now : 'stalled')),
    );
    on('pause', () => setPlayback('stopped'));
    on('timeupdate', () => {
      const length = Number.isFinite(created.duration)
        ? created.duration
        : PREVIEW_SECONDS;
      setProgress(Math.min(1, created.currentTime / (length || 1)));
    });
    on('ended', () => {
      created.currentTime = 0;
      setPlayback('stopped');
      setProgress(0);
    });
    on('error', fail);
    return created;
  }
  // The next tap starts over with a new request.
  function fail() {
    discard();
    setPlayback('failed');
    setProgress(0);
  }
  function toggle() {
    if (active) {
      audio.current?.pause();
      setPlayback('stopped');
      return;
    }
    const current = (audio.current ??= createAudio());
    if (playing !== current) playing?.pause();
    playing = current;
    setPlayback('loading');
    current.play().catch((error: unknown) => {
      // Pausing before the sound starts also rejects, which is not a failure.
      if (error instanceof Error && error.name === 'AbortError') return;
      if (audio.current === current) fail();
    });
  }

  return (
    <div
      className="song-card"
      style={
        {
          '--song-background': song.colors.background,
          '--song-ink': song.colors.ink,
          '--song-muted': song.colors.muted,
          '--song-progress': progress,
        } as CSSProperties
      }
    >
      <div className="song-body">
        <button
          type="button"
          className="song-cover"
          onClick={toggle}
          // The button on the line below is the named control; the cover is a
          // larger target for the same thing.
          aria-hidden
          tabIndex={-1}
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
        <div className="song-line song-controls">
          <button
            type="button"
            className="song-toggle"
            aria-label={`${active ? 'Pause' : 'Play'} ${song.title} by ${song.artist}`}
            onClick={toggle}
          >
            <PlayIcon
              audible={playback === 'playing' || playback === 'stalled'}
              waiting={waiting}
            />
          </button>
          <span role="status">
            {playback === 'failed' ? (
              'Can’t play right now. Try again.'
            ) : (
              <>
                <strong>{song.title}</strong> <span>{song.artist}</span>
              </>
            )}
          </span>
          {onChange ? (
            <button type="button" onClick={onChange}>
              Change<span className="visually-hidden"> song</span>
            </button>
          ) : (
            // Offers the listener's own music service.
            <a
              href={`https://tidal.com/track/${encodeURIComponent(song.trackId)}/u`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${song.title} by ${song.artist}`}
            >
              {/* Lucide's link icon (ISC license). */}
              <svg
                viewBox="0 0 24 24"
                width={22}
                height={22}
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

// The play shape is Lucide's (ISC license), filled so its outline rounds the
// corners. The pause bars are drawn to match.
// The pause icon appears only once there is sound. After a short wait the
// stylesheet swaps either icon for the spinner, so quick loads never flash it.
function PlayIcon({
  audible,
  waiting,
}: {
  audible: boolean;
  waiting: boolean;
}) {
  return (
    <svg
      className="song-play"
      data-waiting={waiting || undefined}
      viewBox="0 0 24 24"
      width={24}
      height={24}
      aria-hidden="true"
      fill="currentColor"
    >
      <g className="song-play-icon">
        {audible ? (
          <>
            <rect x="4.5" y="3.5" width="5.5" height="17" rx="2.2" />
            <rect x="14" y="3.5" width="5.5" height="17" rx="2.2" />
          </>
        ) : (
          <path
            d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        )}
      </g>
      {waiting && (
        <g className="song-spinner">
          <g
            className="song-spinner-ring"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" opacity="0.25" />
            <path d="M12 3a9 9 0 0 1 9 9" />
          </g>
          {/* Shown instead of the ring when motion is reduced. */}
          <g className="song-spinner-dots">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </g>
        </g>
      )}
    </svg>
  );
}

// The same card before a song is chosen, so choosing one fills it in place.
export function EmptySongCard({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="song-card song-card-empty">
      <div className="song-body">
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
