import { useEffect, useId, useRef, useState } from 'react';
import { useApiResource } from '../../api/useApiResource';
import { profileHref } from '../../navigation';
import { usePageHistory } from '../../navigation/PageHistory';
import { ScrollPagesEnd } from '../../navigation/ScrollPagesEnd';
import { useScrollPages } from '../../navigation/useScrollPages';
import { Dialog } from '../../ui/Dialog';
import { PersonPhoto } from './EventSummary';
import { answerEmoji, answers, type Answer, type EventView } from './types';
import { avatarSrc } from '../../ui/avatar';

type Guest = {
  handle: string;
  displayName: string;
  hasAvatar: boolean;
  avatar?: string | null;
};

// Members without a profile photo have no profile page to open.
export function GuestName({
  guest,
  linkProfiles,
}: {
  guest: Guest;
  linkProfiles: boolean;
}) {
  return linkProfiles && guest.hasAvatar ? (
    <a href={profileHref(guest.handle)}>
      <strong>{guest.displayName}</strong>
    </a>
  ) : (
    <strong>{guest.displayName}</strong>
  );
}
export function guestPhoto(guest: {
  handle: string;
  hasAvatar: boolean;
  avatar?: string | null;
}) {
  return guest.hasAvatar ? avatarSrc(guest.handle, guest.avatar) : null;
}

export function EventGuests({
  id,
  headingId,
  counts,
  linkProfiles,
}: {
  id: string;
  headingId: string;
  counts: Record<Answer, number>;
  linkProfiles: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Read Going first, or start directly with Maybe when nobody is going.
  const shown = answers.find(
    (answer) => answer.value !== 'declined' && counts[answer.value] > 0,
  );
  const summary = answers
    .filter((answer) => counts[answer.value] > 0)
    .map((answer) => `${counts[answer.value]} ${answer.label.toLowerCase()}`)
    .join(' · ');
  return (
    <>
      <div className="event-guests-heading">
        <div>
          <h2 id={headingId}>Guests</h2>
          <p>{summary || 'No answers yet.'}</p>
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => setOpen(true)}
        >
          View all
        </button>
      </div>
      {shown && (
        <GuestRow
          id={id}
          answer={shown}
          total={counts.going + counts.maybe}
          mixed={counts.going > 0 && counts.maybe > 0}
          onMore={() => setOpen(true)}
        />
      )}
      {open && (
        <Dialog title="Guests" onClose={() => setOpen(false)}>
          <GuestList id={id} counts={counts} linkProfiles={linkProfiles} />
        </Dialog>
      )}
    </>
  );
}

function useGuestRowSize(ready: boolean) {
  const row = useRef<HTMLUListElement>(null);
  const [rowSize, setRowSize] = useState(5);
  useEffect(() => {
    const element = row.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      // Choose the nearest number of 52px bubbles separated by 10px gaps.
      setRowSize(Math.max(1, Math.round((entry.contentRect.width + 10) / 62)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);
  return { row, rowSize };
}

export function GuestPreview({
  preview,
}: {
  preview: NonNullable<EventView['guestPreview']>;
}) {
  const { row, rowSize } = useGuestRowSize(preview.total > 0);
  const visible = preview.portraits.slice(
    0,
    preview.total > rowSize ? rowSize - 1 : rowSize,
  );
  const more = preview.total - visible.length;
  return (
    <>
      <p>
        {preview.total} {preview.total === 1 ? 'guest' : 'guests'}
      </p>
      {preview.total > 0 && (
        <ul className="event-guest-row" ref={row} aria-label="Guest preview">
          {visible.map(({ initial, avatarHandle, avatar }, index) => (
            <li key={index}>
              <PersonPhoto
                name={initial}
                src={avatarHandle ? avatarSrc(avatarHandle, avatar) : null}
              />
            </li>
          ))}
          {more > 0 && (
            <li>
              <span className="event-guest-more">+{more}</span>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

function GuestRow({
  id,
  answer,
  total,
  mixed,
  onMore,
}: {
  id: string;
  answer: (typeof answers)[number];
  total: number;
  mixed: boolean;
  onMore: () => void;
}) {
  const { data, error, loading, reload } = useApiResource<{
    items: Guest[];
    next: string | null;
  }>(`/api/events/${id}/guests?status=${answer.value}`, undefined, {
    remember: true,
  });
  const { row, rowSize } = useGuestRowSize(Boolean(data && !error));
  if (loading && !data)
    return (
      <p role="status" className="loading-status">
        Loading guests…
      </p>
    );
  if (error)
    return (
      <div>
        <p role="alert">{error}</p>
        <button onClick={reload}>Retry</button>
      </div>
    );
  if (!data) return null;
  // Reserve the last bubble for guests beyond the preview.
  const limit = total > rowSize ? rowSize - 1 : rowSize;
  const guests = data.items.slice(0, limit);
  const maybeSlots = mixed && !data.next ? limit - guests.length : 0;
  const more = total > rowSize ? total - limit : 0;
  return (
    <ul ref={row} className="event-guest-row">
      {guests.map((guest) => (
        <GuestBubble key={guest.handle} guest={guest} />
      ))}
      {maybeSlots > 0 && (
        <MaybeBubbles id={id} limit={maybeSlots} going={guests} />
      )}
      {more > 0 && (
        <li>
          <button
            type="button"
            className="event-guest-more"
            aria-label={`View all ${total} ${mixed ? 'going or maybe' : answer.label.toLowerCase()}`}
            onClick={onMore}
          >
            +{more}
          </button>
        </li>
      )}
    </ul>
  );
}

function GuestBubble({ guest }: { guest: Guest }) {
  return (
    <li>
      <PersonPhoto
        name={guest.displayName}
        profileHandle={guest.hasAvatar ? guest.handle : undefined}
        src={guestPhoto(guest)}
      />
      <span className="visually-hidden">{guest.displayName}</span>
    </li>
  );
}

function MaybeBubbles({
  id,
  limit,
  going,
}: {
  id: string;
  limit: number;
  going: Guest[];
}) {
  const { data, error, reload } = useApiResource<{ items: Guest[] }>(
    `/api/events/${id}/guests?status=maybe`,
    undefined,
    { remember: true },
  );
  if (error)
    return (
      <li>
        <button aria-label="Retry loading maybe guests" onClick={reload}>
          Retry
        </button>
      </li>
    );
  return data?.items
    .filter((guest) => !going.some((other) => other.handle === guest.handle))
    .slice(0, limit)
    .map((guest) => <GuestBubble key={guest.handle} guest={guest} />);
}

function GuestList({
  id,
  counts,
  linkProfiles,
}: {
  id: string;
  counts: Record<Answer, number>;
  linkProfiles: boolean;
}) {
  const tabs = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [selected, setSelected] = useState<Answer>('going');
  function select(index: number) {
    setSelected(answers[index].value);
    buttons.current[index]?.focus();
  }
  return (
    <>
      <div className="profile-tabs" role="tablist" aria-label="Guests">
        {answers.map((answer, index) => (
          <button
            key={answer.value}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="tab"
            className="profile-tab"
            id={`${tabs}-${answer.value}`}
            aria-controls={`${tabs}-panel`}
            aria-selected={selected === answer.value}
            tabIndex={selected === answer.value ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={(key) => {
              const next =
                key.key === 'ArrowRight'
                  ? (index + 1) % answers.length
                  : key.key === 'ArrowLeft'
                    ? (index + answers.length - 1) % answers.length
                    : null;
              if (next === null) return;
              key.preventDefault();
              select(next);
            }}
          >
            <span aria-hidden="true">{answerEmoji[answer.value]}</span>{' '}
            {answer.label} {counts[answer.value]}
          </button>
        ))}
      </div>
      <div
        id={`${tabs}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabs}-${selected}`}
      >
        <GuestPanel
          key={selected}
          id={id}
          selected={selected}
          linkProfiles={linkProfiles}
        />
      </div>
    </>
  );
}

const identifyGuest = (guest: Guest) => guest.handle;
function GuestPanel({
  id,
  selected,
  linkProfiles,
}: {
  id: string;
  selected: Answer;
  linkProfiles: boolean;
}) {
  const pages = useScrollPages({
    history: usePageHistory(`event/${id}/${selected}`),
    path: (cursor) =>
      `/api/events/${id}/guests?status=${selected}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    identify: identifyGuest,
  });
  const { items, loading } = pages;
  return (
    <>
      {loading && !items && (
        <p role="status" className="loading-status">
          Loading guests…
        </p>
      )}
      {!loading && items?.length === 0 && <p>No one yet.</p>}
      <ul className="event-guest-list">
        {items?.map((guest) => (
          <li key={guest.handle}>
            <PersonPhoto
              name={guest.displayName}
              profileHandle={guest.hasAvatar ? guest.handle : undefined}
              src={guestPhoto(guest)}
              size={36}
            />
            <GuestName guest={guest} linkProfiles={linkProfiles} />
          </li>
        ))}
      </ul>
      <ScrollPagesEnd
        pages={pages}
        loading="Loading more guests…"
        more="Show more guests"
      />
    </>
  );
}
