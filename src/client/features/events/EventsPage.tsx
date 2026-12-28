import { useState, type CSSProperties } from 'react';
import { remember } from '../../api/memory';
import { eventHref } from '../../navigation';
import { usePageHistory } from '../../navigation/PageHistory';
import { ScrollPagesEnd } from '../../navigation/ScrollPagesEnd';
import { useScrollPages } from '../../navigation/useScrollPages';
import { palettes, pairings } from './appearance';
import { EventDateIcon } from './EventIcons';
import { NewEventLink } from './NewEventLink';
import { eventListPath } from './paths';
import { eventDay, eventGroup, eventSoon } from './time';
import { answerEmoji, answers, type EventItem } from './types';

const identify = (event: EventItem) => event.id;

// One scroll: upcoming events grouped by how soon they start, then, once
// Upcoming has loaded through its last page, past events as a cover grid.
// New event lives in the phone header (HeaderActions) and, on desktop where
// that header is hidden, at the top of the list.
export function EventsPage({ canCreate }: { canCreate: boolean }) {
  const upcoming = useScrollPages({
    history: usePageHistory('events/upcoming'),
    path: (cursor) => eventListPath('upcoming', cursor),
    identify,
  });
  const { items, loading } = upcoming;
  // Past stays mounted once reached, so rereading Upcoming never drops it.
  const [reachedPast, setReachedPast] = useState(false);
  if (upcoming.complete && !reachedPast) setReachedPast(true);
  return (
    <>
      {canCreate && <NewEventLink className="events-desktop-new" />}
      {loading && !items && (
        <p role="status" className="loading-status">
          Loading events…
        </p>
      )}
      {items && <UpcomingGroups events={items} />}
      <ScrollPagesEnd
        pages={upcoming}
        loading="Loading more events…"
        more="Show more events"
      />
      {reachedPast && (
        <PastEvents upcomingEmpty={items?.length === 0} canCreate={canCreate} />
      )}
    </>
  );
}

function UpcomingGroups({ events }: { events: EventItem[] }) {
  const now = Date.now();
  // The list is ordered by start time, so each heading's events are adjacent.
  const groups: { label: string; events: EventItem[] }[] = [];
  for (const event of events) {
    const label = eventGroup(event, now);
    if (groups.at(-1)?.label === label) groups.at(-1)!.events.push(event);
    else groups.push({ label, events: [event] });
  }
  return groups.map((group, index) => (
    <section className="event-group" key={`${index}-${group.label}`}>
      <h2 className="event-group-label">{group.label}</h2>
      <ul className="event-rows">
        {group.events.map((event) => (
          <li key={event.id}>
            <EventRow event={event} now={now} />
          </li>
        ))}
      </ul>
    </section>
  ));
}

function PastEvents({
  upcomingEmpty,
  canCreate,
}: {
  upcomingEmpty: boolean;
  canCreate: boolean;
}) {
  const pages = useScrollPages({
    history: usePageHistory('events/past'),
    path: (cursor) => eventListPath('past', cursor),
    identify,
  });
  const { items, loading } = pages;
  return (
    <>
      {loading && !items && (
        <p role="status" className="loading-status">
          {upcomingEmpty ? 'Loading events…' : 'Loading more events…'}
        </p>
      )}
      {upcomingEmpty && items?.length === 0 && (
        <div className="events-empty">
          <span className="events-empty-icon" aria-hidden="true">
            <EventDateIcon />
          </span>
          <h2>No events yet</h2>
          <p>
            {canCreate
              ? 'Create one and share its link with friends. Events you’re invited to show up here too.'
              : 'Events you’re invited to show up here.'}
          </p>
        </div>
      )}
      {upcomingEmpty && Boolean(items?.length) && (
        <div className="events-none">
          <strong>No upcoming events</strong>
          {canCreate && <p>Create one and share its link with friends.</p>}
        </div>
      )}
      {items && items.length > 0 && (
        <section className="event-group event-past">
          <h2 className="event-group-label">Past</h2>
          <ul className="event-rows">
            {items.map((event) => (
              <li key={event.id}>
                <PastRow event={event} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <ScrollPagesEnd
        pages={pages}
        loading="Loading more events…"
        more="Show more events"
      />
    </>
  );
}

// Each upcoming event is a compact invitation in its own theme: the
// backdrop's gradient and first two glows, its text colors, and its heading
// face.
function rowStyle({ theme, fontPairing }: EventItem['appearance']) {
  const palette = palettes[theme];
  const glows = palette.glows
    .slice(0, 2)
    .map(
      (glow) =>
        `radial-gradient(circle at ${glow.x}% ${glow.y}%, ${glow.color}, transparent 55%)`,
    );
  const canvas =
    palette.canvas.length > 1
      ? `linear-gradient(170deg, ${palette.canvas.join(', ')})`
      : palette.canvas[0];
  return {
    '--event-row-background': [...glows, canvas].join(', '),
    '--event-row-ink': palette.ink,
    '--event-row-muted': palette.muted,
    '--event-row-detail': palette.detail,
    '--event-row-paper': palette.paper,
    '--event-row-line': palette.cardLine,
    '--event-row-font': pairings[fontPairing].heading,
    '--event-row-weight': String(pairings[fontPairing].headingWeight),
    colorScheme: palette.scheme,
  } as CSSProperties;
}

function guestSummary({ counts, guests }: EventItem) {
  // Only hosts and people who answered see how others answered.
  if (!counts)
    return guests === 0
      ? 'No guests yet'
      : `${guests} ${guests === 1 ? 'guest' : 'guests'}`;
  const parts = [
    counts.going > 0 && `${counts.going} going`,
    counts.maybe > 0 && `${counts.maybe} maybe`,
  ].filter(Boolean);
  return parts.join(' · ') || 'No answers yet';
}

function yourStatus(event: EventItem) {
  if (event.hostInvited)
    return { label: 'Asked to co-host', kind: 'host', emoji: null };
  if (event.isHost) return { label: 'Hosting', kind: 'host', emoji: null };
  const answer = answers.find((item) => item.value === event.response);
  return answer
    ? { label: answer.label, kind: 'answer', emoji: answerEmoji[answer.value] }
    : { label: 'Invited', kind: 'invited', emoji: null };
}

// Pass only a hint about the thumbnail the browser has already loaded.
// The event page still uses the authorized, revalidating media URL.
function previewCover(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented)
    return;
  const image = e.currentTarget.querySelector('img');
  if (image?.complete && image.naturalWidth)
    remember('event-thumbnail', image.getAttribute('src'));
}

function EventRow({ event, now }: { event: EventItem; now: number }) {
  const soon = eventSoon(event, now);
  const status = yourStatus(event);
  const meta = [event.location, guestSummary(event)].filter(Boolean);
  return (
    <a
      className="event-row"
      href={eventHref(event.id)}
      onClick={previewCover}
      style={rowStyle(event.appearance)}
      data-scheme={palettes[event.appearance.theme].scheme}
      data-font={event.appearance.fontPairing}
    >
      <span className="event-row-cover">
        <img
          src={event.thumbnailUrl}
          alt=""
          width={event.width}
          height={event.height}
          loading="lazy"
          decoding="async"
        />
      </span>
      <span className="event-row-text">
        <h3 className="event-row-title">{event.title}</h3>
        <span>
          <strong>{soon.day}</strong> · {soon.time}
        </span>
        <span className="event-row-meta">{meta.join(' · ')}</span>
        <span className="event-row-status" data-kind={status.kind}>
          {status.emoji && <span aria-hidden="true">{status.emoji}</span>}
          {status.label}
        </span>
      </span>
    </a>
  );
}

// Past and cancelled events, most recent first: the same compact row, flat on
// neutral gray with a black-and-white photo, keeping only the event's heading
// face. A cancelled event says so on its photo, in its details and with a
// struck-through title, not by color alone.
function PastRow({ event }: { event: EventItem }) {
  const { going } = event.counts ?? { going: 0 };
  const meta = event.cancelled
    ? ['Cancelled']
    : [event.location, going > 0 && `${going} went`].filter(Boolean);
  const status = event.cancelled
    ? null
    : event.isHost
      ? { label: 'Hosted', kind: 'host', emoji: null }
      : event.response === 'going'
        ? { label: 'Went', kind: 'answer', emoji: answerEmoji.going }
        : null;
  const { heading, headingWeight } = pairings[event.appearance.fontPairing];
  return (
    <a
      className="event-row"
      href={eventHref(event.id)}
      onClick={previewCover}
      style={
        {
          '--event-row-font': heading,
          '--event-row-weight': String(headingWeight),
        } as CSSProperties
      }
      data-past
      data-cancelled={event.cancelled || undefined}
      data-font={event.appearance.fontPairing}
    >
      <span className="event-row-cover">
        <img
          src={event.thumbnailUrl}
          alt=""
          width={event.width}
          height={event.height}
          loading="lazy"
          decoding="async"
        />
        {event.cancelled && (
          <span className="event-row-cancelled" aria-hidden="true">
            Cancelled
          </span>
        )}
      </span>
      <span className="event-row-text">
        <h3 className="event-row-title">{event.title}</h3>
        <strong>{eventDay(event)}</strong>
        <span className="event-row-meta">{meta.join(' · ')}</span>
        {status && (
          <span className="event-row-status" data-kind={status.kind}>
            {status.emoji && <span aria-hidden="true">{status.emoji}</span>}
            {status.label}
          </span>
        )}
      </span>
    </a>
  );
}
