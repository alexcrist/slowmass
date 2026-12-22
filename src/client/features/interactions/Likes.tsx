import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api';
import { useApiResource } from '../../api/useApiResource';
import { PersonLink } from '../../navigation/PersonLink';
import { Dialog } from '../../ui/Dialog';

export function HeartIcon({ liked }: { liked: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={liked ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M20 5c-3-3-6-1-8 1-2-2-5-4-8-1-4 4 1 9 8 15 7-6 12-11 8-15Z" />
    </svg>
  );
}

type LikeCounts = { likeCount: number; liked: number };
// The like controls of one row in a list: a comment, or an event's activity.
// The row places the pieces: a heart, a count that opens who liked it, and an
// error. `path` is the item's API path; it answers with authoritative counts.
export function useItemLikes({
  item,
  path,
  noun,
  disabled,
  renderPerson,
}: {
  item: LikeCounts;
  path: string;
  noun: string;
  disabled: boolean;
  renderPerson?: (person: Liker) => ReactNode;
}) {
  const [counts, setCounts] = useState<LikeCounts>(item);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  // A reread list replaces the item, whose counts are then newer.
  const [source, setSource] = useState(item);
  if (source !== item) {
    setSource(item);
    setCounts(item);
  }
  async function toggle() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      setCounts(
        await api<LikeCounts>(`${path}/like`, {
          method: counts.liked ? 'DELETE' : 'PUT',
        }),
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not update like.',
      );
    } finally {
      setPending(false);
    }
  }
  return {
    pending,
    // The dialog sits here, clear of the count's small muted text styles.
    heart: (
      <>
        <button
          type="button"
          className="icon-button comment-heart"
          aria-label={counts.liked ? `Unlike ${noun}` : `Like ${noun}`}
          aria-pressed={Boolean(counts.liked)}
          disabled={disabled || pending}
          onClick={() => void toggle()}
        >
          <HeartIcon liked={counts.liked} />
        </button>
        {open && (
          <Likes
            path={`${path}/likes`}
            renderPerson={renderPerson}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    ),
    count: counts.likeCount > 0 && (
      <button
        type="button"
        className="comment-likes"
        aria-haspopup="dialog"
        aria-label={`See ${counts.likeCount} ${noun} likes`}
        onClick={() => setOpen(true)}
      >
        {counts.likeCount} {counts.likeCount === 1 ? 'like' : 'likes'}
      </button>
    ),
    error: error && (
      <p role="alert" className="error-message">
        {error}
      </p>
    ),
  };
}
export type Liker = {
  handle: string;
  avatar?: string | null;
  // Events name people, some of whom have no profile photo or page yet.
  displayName?: string;
  hasAvatar?: boolean;
};
type LikesPage = { items: Liker[]; next: string | null };
export function Likes({
  path,
  renderPerson = (person) => (
    <PersonLink handle={person.handle} avatar={person.avatar} />
  ),
  onClose,
}: {
  path: string;
  renderPerson?: (person: Liker) => ReactNode;
  onClose: () => void;
}) {
  const [earlier, setEarlier] = useState<Liker[]>([]),
    [after, setAfter] = useState(''),
    [sentinel, setSentinel] = useState<Element | null>(null);
  const { data, error, loading, reload } = useApiResource<LikesPage>(
    `${path}?after=${encodeURIComponent(after)}`,
  );
  // Fetch the next page once the end of the list nears the bottom of the
  // dialog, which scrolls on its own. A fresh observer per loaded page reports
  // immediately, so short lists keep filling.
  const page = loading || error ? null : data;
  const more = page?.next
    ? () => {
        setEarlier((items) => [...items, ...page.items]);
        setAfter(page.next!);
      }
    : null;
  const latestMore = useRef(more);
  useEffect(() => {
    latestMore.current = more;
  });
  useEffect(() => {
    if (!page?.next || !sentinel || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        latestMore.current?.();
      },
      { root: sentinel.closest('dialog'), rootMargin: '0px 0px 300px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [page, sentinel]);
  // A like added or removed between reads can shift a person across pages.
  const seen = new Set<string>();
  const people = [...earlier, ...(data?.items ?? [])].filter(
    (person) => !seen.has(person.handle) && Boolean(seen.add(person.handle)),
  );
  return (
    <Dialog title="Liked by" onClose={onClose}>
      <ul className="people-list likers-list">
        {people.map((person) => (
          <li key={person.handle}>{renderPerson(person)}</li>
        ))}
      </ul>
      <div ref={setSentinel} aria-hidden="true" />
      {loading && (
        <p role="status" className="loading-status">
          Loading likes…
        </p>
      )}
      {error && (
        <div>
          <p role="alert">{error}</p>
          <button onClick={reload}>Retry</button>
        </div>
      )}
      {data && people.length === 0 && <p>No likes to show.</p>}
      {more && typeof IntersectionObserver === 'undefined' && (
        <button onClick={more}>Show more</button>
      )}
    </Dialog>
  );
}
