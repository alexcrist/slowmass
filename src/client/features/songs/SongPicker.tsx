import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { Dialog } from '../../ui/Dialog';
import { coverColors, coverUrl } from './cover-colors';
import type { SongDetails } from './SongCard';

type SongResult = Omit<SongDetails, 'colors'> & { artworkId: string };
export type ChosenSong = SongDetails & { artworkId: string };

const PAUSE_MS = 400;
// Finds a song by name. Members use any music service, so nothing here names
// the one that supplies the catalog.
export function SongPicker({
  onChoose,
  onClose,
}: {
  onChoose: (song: ChosenSong) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{
    query: string;
    songs: SongResult[];
  } | null>(null);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState<string | null>(null);
  const choice = useRef<AbortController | null>(null);
  const term = query.trim();
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<{ songs: SongResult[] }>(`/api/songs?q=${encodeURIComponent(term)}`, {
        signal: controller.signal,
      }).then(
        ({ songs }) => {
          if (controller.signal.aborted) return;
          setResults({ query: term, songs });
          setError('');
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setResults(null);
          setError(
            error instanceof Error ? error.message : 'Could not search songs.',
          );
        },
      );
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term]);
  useEffect(() => () => choice.current?.abort(), []);
  async function choose(song: SongResult) {
    choice.current?.abort();
    const controller = new AbortController();
    choice.current = controller;
    setChoosing(song.trackId);
    setError('');
    try {
      const colors = await coverColors(song.artworkId, controller.signal);
      if (!controller.signal.aborted) onChoose({ ...song, colors });
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : 'Could not choose this song.',
        );
    } finally {
      if (choice.current === controller) setChoosing(null);
    }
  }
  const searching = term !== '' && results?.query !== term && !error;
  return (
    <Dialog title="Choose a song" onClose={onClose}>
      <div className="song-picker">
        <label className="visually-hidden" htmlFor="song-search">
          Song or artist
        </label>
        <input
          id="song-search"
          type="search"
          placeholder="Song or artist"
          // The dialog focuses the field with this attribute as it opens.
          ref={(element) => {
            element?.setAttribute('autofocus', '');
          }}
          autoComplete="off"
          maxLength={300}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setError('');
          }}
        />
        {/* New results start from the top. */}
        <div className="song-results" key={results?.query}>
          {error && (
            <p role="alert" className="error-message">
              {error}
            </p>
          )}
          {searching && !results && <p role="status">Searching…</p>}
          {term && results && !error && (
            <>
              {results.songs.length === 0 && !searching && (
                <p role="status">No songs found.</p>
              )}
              <ul aria-busy={searching}>
                {results.songs.map((song) => (
                  <li key={song.trackId}>
                    <button
                      type="button"
                      disabled={choosing !== null}
                      onClick={() => void choose(song)}
                    >
                      <img
                        src={coverUrl(song.artworkId, 'thumb')}
                        alt=""
                        width={52}
                        height={52}
                        loading="lazy"
                      />
                      <span>
                        <strong>{song.title}</strong>
                        <span>
                          {choosing === song.trackId
                            ? 'Choosing…'
                            : song.artist}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
