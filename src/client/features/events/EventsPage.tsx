import type { CSSProperties } from 'react';
import { eventHref } from '../../navigation';
import { usePageHistory } from '../../navigation/PageHistory';
import { ScrollPagesEnd } from '../../navigation/ScrollPagesEnd';
import { useScrollPages } from '../../navigation/useScrollPages';
import { avatarSrc } from '../../ui/avatar';
import { palettes, pairings } from './appearance';
import { DateBadge } from './EventSummary';
import { eventListPath } from './paths';
import { eventDay, eventSoon } from './time';
import { answerEmoji, answers, type EventItem } from './types';

export function EventsPage({
  when,
  canCreate,
}: {
  when: 'upcoming' | 'past';
  canCreate: boolean;
}) {
  return (
    <>
      {/* New event shares the tab row but sits apart: an action, not a view. */}
      <div className="events-tabs">
        <nav className="profile-tabs" aria-label="Events">
          <a
            className="profile-tab"
            href="#events"
            aria-current={when === 'upcoming' ? 'page' : undefined}
          >
            Upcoming
          </a>
          <a
            className="profile-tab"
            href="#events/past"
            aria-current={when === 'past' ? 'page' : undefined}
          >
            Past
          </a>
        </nav>
        {canCreate && (
          <a className="events-new" href="#new-event">
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            New event
          </a>
        )}
      </div>
      <EventList key={when} when={when} canCreate={canCreate} />
    </>
  );
}

const identify = (event: EventItem) => event.id;
function EventList({
  when,
  canCreate,
}: {
  when: 'upcoming' | 'past';
  canCreate: boolean;
}) {
  const pages = useScrollPages({
    history: usePageHistory(`events/${when}`),
    path: (cursor) => eventListPath(when, cursor),
    identify,
  });
  const { items, loading } = pages;
  return (
    <>
      {loading && !items && (
        <p role="status" className="loading-status">
          Loading events…
        </p>
      )}
      {!loading && items?.length === 0 && (
        <p>
          {when === 'past'
            ? 'No past events.'
            : canCreate
              ? 'No upcoming events. Create one and share its link with friends.'
              : 'No upcoming events.'}
        </p>
      )}
      {when === 'upcoming' ? (
        <ul className="event-cards">
          {items?.map((event) => (
            <li key={event.id}>
              <EventCard event={event} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="event-tiles">
          {items?.map((event) => (
            <li key={event.id}>
              <EventTile event={event} />
            </li>
          ))}
        </ul>
      )}
      <ScrollPagesEnd
        pages={pages}
        loading="Loading more events…"
        more="Show more events"
      />
    </>
  );
}

// Each upcoming event is a small invitation in its own theme: the backdrop's
// gradient and first two glows, its text colors, and its heading face.
function cardStyle({ theme, fontPairing }: EventItem['appearance']) {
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
    '--event-card-background': [...glows, canvas].join(', '),
    '--event-card-ink': palette.ink,
    '--event-card-muted': palette.muted,
    '--event-card-detail': palette.detail,
    '--event-card-paper': palette.paper,
    '--event-card-line': palette.cardLine,
    '--event-card-font': pairings[fontPairing].heading,
    '--event-card-weight': String(pairings[fontPairing].headingWeight),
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

function EventCard({ event }: { event: EventItem }) {
  const soon = eventSoon(event);
  const status = yourStatus(event);
  return (
    <a
      className="event-card"
      href={eventHref(event.id)}
      style={cardStyle(event.appearance)}
      data-scheme={palettes[event.appearance.theme].scheme}
      data-font={event.appearance.fontPairing}
    >
      <img
        className="event-card-cover"
        src={event.photoUrl}
        alt=""
        width={event.width}
        height={event.height}
        decoding="async"
      />
      <h2 className="event-card-title">{event.title}</h2>
      <div className="event-card-when">
        <DateBadge at={event.startsAt} timeZone={event.timeZone} />
        <div>
          <p>
            <strong>{soon.day}</strong> · {soon.time}
          </p>
          {event.location && (
            <p className="event-card-location">{event.location}</p>
          )}
        </div>
      </div>
      <div className="event-card-footer">
        <span className="event-card-guests">
          {event.portraits.length > 0 && (
            <span className="event-card-faces" aria-hidden="true">
              {event.portraits.map((person, index) =>
                person.avatarHandle ? (
                  <img
                    key={index}
                    src={avatarSrc(person.avatarHandle, person.avatar)}
                    alt=""
                    width={26}
                    height={26}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span key={index}>{person.initial}</span>
                ),
              )}
            </span>
          )}
          <span>{guestSummary(event)}</span>
        </span>
        <span className="event-card-status" data-kind={status.kind}>
          {status.emoji && <span aria-hidden="true">{status.emoji}</span>}
          {status.label}
        </span>
      </div>
    </a>
  );
}

// Past and cancelled events as a cover grid, most recent first. A cancelled
// event says so on its cover and in its caption, not by color alone.
function EventTile({ event }: { event: EventItem }) {
  const day = eventDay(event);
  const went = event.counts?.going ? ` · ${event.counts.going} went` : '';
  return (
    <a
      className="event-tile"
      href={eventHref(event.id)}
      data-cancelled={event.cancelled || undefined}
    >
      <span className="event-tile-cover">
        <img
          src={event.thumbnailUrl}
          alt=""
          width={event.width}
          height={event.height}
          loading="lazy"
          decoding="async"
        />
        {event.cancelled && (
          <span className="event-tile-cancelled" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="m9 9 6 6m0-6-6 6" />
            </svg>
            Cancelled
          </span>
        )}
      </span>
      <strong className="event-tile-title">{event.title}</strong>
      <span className="event-tile-meta">
        {event.cancelled ? `Cancelled · ${day}` : `${day}${went}`}
      </span>
    </a>
  );
}
