import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, jsonRequest } from '../../api';
import { InlineField } from '../../ui/InlineField';
import {
  coverUrl,
  EmptySongCard,
  SongCard,
  SongPicker,
  type ChosenSong,
} from '../songs';

// The posted song card, edited in place: selecting the empty cover searches,
// and the choice fills the same card, ready to play. Publishing is one request,
// so there is no upload to resume: retrying the same details is always safe.
export function SongCompose({
  handle,
  caption,
  active,
  onCaption,
  onLocked,
  onPublished,
  onCancel,
}: {
  handle: string;
  caption: string;
  // Hidden behind the other tab, the preview must not keep playing.
  active: boolean;
  onCaption: (caption: string) => void;
  onLocked: (locked: boolean) => void;
  onPublished: () => void;
  onCancel: () => void;
}) {
  const [song, setSong] = useState<ChosenSong | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Keeps its ID while the details are unchanged, so a retry after a lost
  // response finds the post it already made.
  const attempt = useRef<{ id: string; details: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!song || controller.current) return;
    const { trackId, colors } = song;
    const details = JSON.stringify([trackId, caption]);
    if (attempt.current?.details !== details)
      attempt.current = { id: crypto.randomUUID(), details };
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    onLocked(true);
    setError('');
    try {
      await api('/api/posts/song', {
        ...jsonRequest('POST', {
          id: attempt.current.id,
          caption,
          trackId,
          colors,
        }),
        signal: request.signal,
        timeoutMs: 30_000,
      });
      if (!request.signal.aborted) onPublished();
    } catch (error) {
      if (!request.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : 'Could not publish this song. Try again.',
        );
    } finally {
      controller.current = null;
      if (!request.signal.aborted) {
        setBusy(false);
        onLocked(false);
      }
    }
  }
  return (
    <>
      <form
        className="post post-compose"
        onSubmit={(event) => void publish(event)}
      >
        <header>
          <span className="person-link">
            <img
              src={`/media/avatar/${encodeURIComponent(handle)}`}
              width={36}
              height={36}
              alt=""
            />
            <strong>{handle}</strong>
          </span>
        </header>
        {!song ? (
          <EmptySongCard onChoose={() => setPicking(true)} />
        ) : (
          active && (
            <SongCard
              key={song.trackId}
              song={song}
              coverUrl={coverUrl(song.artworkId, 'full')}
              previewUrl={`/media/songs/previews/${song.trackId}`}
              priority
              onChange={busy ? undefined : () => setPicking(true)}
            />
          )
        )}
        <div className="post-body">
          <p className="post-caption">
            <InlineField
              id="song-caption"
              aria-label="Caption"
              placeholder="Add a caption"
              multiline
              maxLength={2000}
              value={caption}
              disabled={busy}
              onChange={(event) => onCaption(event.target.value)}
            />
          </p>
          {error && (
            <p role="alert" className="error-message">
              {error}
            </p>
          )}
          <div className="editor-actions">
            <button type="button" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
            <button className="primary-button" disabled={busy || !song}>
              {busy ? 'Publishing…' : 'Publish song'}
            </button>
          </div>
        </div>
      </form>
      {picking && (
        <SongPicker
          onClose={() => setPicking(false)}
          onChoose={(chosen) => {
            setSong(chosen);
            setError('');
            setPicking(false);
          }}
        />
      )}
    </>
  );
}
