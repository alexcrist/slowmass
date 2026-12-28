import { useEffect, useId, useState, type ReactNode } from 'react';
import { forget, remembered } from '../../api/memory';
import { profileHref } from '../../navigation';
import { FocusedPhoto } from '../../ui/FocusedPhoto';
import { EventDescription } from './description';
import {
  CancelledStatus,
  EventDateIcon,
  EventLocationIcon,
} from './EventIcons';
import { mapsLink } from './maps';
import { dateBadge, eventWhen } from './time';
import {
  answerEmoji,
  answers,
  type Answer,
  type EventDetails,
  type Host,
} from './types';
import { avatarSrc } from '../../ui/avatar';

// Members without a profile photo show their initial instead.
export function PersonPhoto({
  name,
  src,
  size,
  profileHandle,
}: {
  name: string;
  src: string | null;
  size?: number;
  profileHandle?: string;
}) {
  const photo = src ? (
    <img
      className="event-person-photo"
      src={src}
      width={size}
      height={size}
      alt=""
      loading="lazy"
      decoding="async"
    />
  ) : (
    <span
      className="event-person-initial"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
  return profileHandle ? (
    <a
      className="event-person-link"
      href={profileHref(profileHandle)}
      aria-label={`View ${name}’s profile`}
    >
      {photo}
    </a>
  ) : (
    photo
  );
}

// The cover leads the page at the column's full width; a tall cover is
// cropped to keep the title in view, and enlarging it shows the whole photo.
function EventCover({ event }: { event: EventDetails }) {
  const [preview, setPreview] = useState(
    () =>
      Boolean(event.thumbnailUrl) &&
      remembered<string>('event-thumbnail') === event.thumbnailUrl,
  );
  useEffect(() => {
    if (preview) forget('event-thumbnail');
  }, [preview]);
  return (
    <FocusedPhoto
      title="Event photo"
      triggerLabel="Enlarge event photo"
      triggerClass="event-photo event-photo-button"
      triggerStyle={{
        ['--event-photo-ratio' as string]: `${event.width} / ${event.height}`,
        background: preview
          ? `center / cover no-repeat url("${event.thumbnailUrl}")`
          : undefined,
      }}
      openingZoom={1}
      src={event.photoUrl}
      alt={`Cover photo for ${event.title}`}
      width={event.width}
      height={event.height}
    >
      <img
        src={event.photoUrl}
        width={event.width}
        height={event.height}
        alt={`Cover photo for ${event.title}`}
        fetchPriority="high"
        style={preview ? { opacity: 0 } : undefined}
        onLoad={() => setPreview(false)}
        onError={() => setPreview(false)}
      />
    </FocusedPhoto>
  );
}

// The editor shows hosts without profile links, so a click can't drop a draft.
export function EventHostRow({
  hosts,
  linked,
}: {
  hosts: Host[];
  linked: boolean;
}) {
  return (
    <div className="event-hosts">
      <svg
        className="event-host-crown"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m3 6 4.5 4L12 3l4.5 7L21 6l-2 12H5L3 6Z" />
        <path d="M5 21h14" />
      </svg>
      <span className="event-host-photos">
        {hosts.map((host) => (
          <PersonPhoto
            key={host.handle}
            name={host.displayName}
            profileHandle={linked && host.hasAvatar ? host.handle : undefined}
            src={host.hasAvatar ? avatarSrc(host.handle, host.avatar) : null}
            size={32}
          />
        ))}
      </span>
      <p>
        Hosted by{' '}
        {new Intl.ListFormat(undefined, { type: 'conjunction' }).format(
          hosts.map((host) => host.displayName),
        )}
      </p>
    </div>
  );
}

// A calendar page with the short month over the day; a plain calendar icon
// until the editor has a date.
export function DateBadge({
  at,
  timeZone,
}: {
  at: number | null;
  timeZone: string;
}) {
  if (at === null)
    return (
      <span className="event-date-badge" data-empty>
        <EventDateIcon />
      </span>
    );
  const { month, day } = dateBadge(at, timeZone);
  return (
    <span className="event-date-badge" aria-hidden="true">
      <span>{month}</span>
      <strong>{day}</strong>
    </span>
  );
}

// The description reads as a note from the hosts: a filled quotation mark
// (an icon, so it reads clearly in every heading face), the text, and the
// hosts' signature.
export function EventQuote({
  hosts,
  children,
}: {
  hosts: Host[];
  children: ReactNode;
}) {
  return (
    <figure className="event-quote">
      <svg
        className="event-quote-mark"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="currentColor"
      >
        <path d="M10 6C6.7 7.3 4.5 10 4.5 13.5V18h6v-6H7.5c.2-2 1.4-3.6 3.3-4.6L10 6Zm9 0c-3.3 1.3-5.5 4-5.5 7.5V18h6v-6h-3c.2-2 1.4-3.6 3.3-4.6L19 6Z" />
      </svg>
      <blockquote>{children}</blockquote>
      <figcaption>
        {hosts.length > 0 && (
          <span className="event-quote-hosts" aria-hidden="true">
            {hosts.map((host) => (
              <PersonPhoto
                key={host.handle}
                name={host.displayName}
                src={
                  host.hasAvatar ? avatarSrc(host.handle, host.avatar) : null
                }
                size={24}
              />
            ))}
          </span>
        )}
        {hosts.length === 1 ? `From ${hosts[0].displayName}` : 'From the hosts'}
      </figcaption>
    </figure>
  );
}

// The page's opening, set directly on the theme's backdrop: the cover, the
// title and hosts, the date (with Add to calendar) and location, then the
// description.
export function EventSummary({
  event,
  hosts,
  onAddToCalendar,
}: {
  event: EventDetails;
  hosts: Host[];
  onAddToCalendar?: () => void;
}) {
  const when = eventWhen(event);
  return (
    <div className="event-details event-heading">
      {event.over && !event.cancelled && (
        <p className="event-notice">This event is over.</p>
      )}
      <EventCover key={event.id} event={event} />
      <div className="event-title-row">
        <h2 className="event-title">{event.title}</h2>
      </div>
      {hosts.length > 0 && <EventHostRow hosts={hosts} linked />}
      <div
        className="event-information"
        data-cancelled={event.cancelled || undefined}
      >
        {event.cancelled && <CancelledStatus />}
        <div className="event-detail-row event-when">
          <DateBadge at={event.startsAt} timeZone={event.timeZone} />
          <span className="event-when-text">
            <strong>{when.date}</strong>
            <span>{when.start}</span>
            {when.end && <span>– {when.end}</span>}
          </span>
          {onAddToCalendar && (
            <button
              type="button"
              className="event-detail-action"
              aria-label="Add to calendar"
              aria-haspopup="dialog"
              onClick={onAddToCalendar}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7M16 3v4M8 3v4M3 11h18M19 15v8M15 19h8" />
              </svg>
            </button>
          )}
        </div>
        {event.location && (
          <div className="event-detail-row event-location">
            <span className="event-detail-icon">
              <EventLocationIcon />
            </span>
            <span>{event.location}</span>
            <a
              className="event-detail-action"
              href={mapsLink(event.location)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in Google Maps"
              title="Open in Google Maps"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14 4h6v6m0-6L10 14m0-9H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" />
              </svg>
            </a>
          </div>
        )}
      </div>
      {event.description && (
        <EventQuote hosts={hosts}>
          <EventDescription text={event.description} />
        </EventQuote>
      )}
    </div>
  );
}

// Launch from the RSVP row, even when its sticky stacking context sits
// beneath navigation. Manual popovers paint in the browser's top layer.
function showConfetti(node: HTMLSpanElement | null) {
  if (!node?.showPopover || !node.parentElement) return;
  const row = node.parentElement.getBoundingClientRect();
  node.style.left = `${row.left + row.width / 2}px`;
  node.style.top = `${row.top + row.height / 2}px`;
  node.showPopover();
}

export function EventAnswers({
  value,
  busy,
  onAnswer,
  burst,
  onConfirmGoing,
}: {
  burst: number;
  onConfirmGoing: () => void;
  value: Answer | null;
  busy: boolean;
  onAnswer: (answer: Answer) => void;
}) {
  const id = useId();
  const [options, setOptions] = useState({ value, expanded: value === null });
  // Only a confirmed answer change collapses the choices. A failed save keeps
  // the current answer and expanded options, without a second mutation.
  if (options.value !== value) setOptions({ value, expanded: value === null });
  const expanded = options.value === value ? options.expanded : value === null;
  return (
    <div
      className="event-answers"
      role="group"
      aria-label="Your answer"
      data-answer={value ?? undefined}
      data-expanded={expanded}
    >
      {burst > 0 && value === 'going' && (
        <span
          key={burst}
          ref={showConfetti}
          popover="manual"
          className="event-confetti"
          aria-hidden="true"
        >
          {Array.from({ length: 48 }, (_, index) => (
            <i key={index} style={{ transform: `rotate(${index * 7.5}deg)` }} />
          ))}
        </span>
      )}
      <span id={`${id}-hint`} className="visually-hidden">
        {expanded
          ? 'Activate to hide the other answer options.'
          : 'Activate to show all answer options.'}
      </span>
      {answers.map((answer) => {
        const selected = value === answer.value;
        const hidden = !expanded && !selected;
        return (
          <div
            key={answer.value}
            id={`${id}-${answer.value}`}
            className="event-answer-slot"
            aria-hidden={hidden || undefined}
          >
            <button
              type="button"
              className="event-answer"
              aria-pressed={selected}
              aria-expanded={selected ? expanded : undefined}
              aria-controls={
                selected
                  ? answers
                      .filter((other) => other.value !== value)
                      .map((other) => `${id}-${other.value}`)
                      .join(' ')
                  : undefined
              }
              aria-describedby={selected ? `${id}-hint` : undefined}
              disabled={busy || hidden}
              tabIndex={hidden ? -1 : undefined}
              onClick={() => {
                if (busy || hidden) return;
                if (selected) {
                  if (expanded && value === 'going') onConfirmGoing();
                  setOptions({ value, expanded: !expanded });
                } else onAnswer(answer.value);
              }}
            >
              <span className="event-answer-emoji" aria-hidden="true">
                {answerEmoji[answer.value]}
              </span>
              {answer.label}
            </button>
          </div>
        );
      })}
    </div>
  );
}
