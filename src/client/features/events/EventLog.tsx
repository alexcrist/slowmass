import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, jsonRequest } from '../../api';
import { PHOTO_ACCEPT } from '../../images/decode';
import {
  PhotoProgress,
  type PhotoProgressState,
} from '../../images/PhotoProgress';
import { FocusedPhoto } from '../../ui/FocusedPhoto';
import { prepareMessagePhoto } from './messagePhoto';
import { usePageHistory } from '../../navigation/PageHistory';
import { ScrollPagesEnd } from '../../navigation/ScrollPagesEnd';
import { useScrollPages } from '../../navigation/useScrollPages';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Composer } from '../../ui/Composer';
import { RelativeTime } from '../../ui/RelativeTime';
import { PersonPhoto } from './EventSummary';
import { GuestName, guestPhoto } from './EventGuests';
import { answerEmoji, answers, type Answer } from './types';
import { useSeenActivity } from '../notifications';
import { useItemLikes, type Liker } from '../interactions';

type Entry = {
  key: string;
  kind: 'response' | 'message' | 'cancelled';
  id: string | null;
  status: Answer | null;
  body: string;
  createdAt: number;
  handle: string;
  displayName: string;
  hasAvatar: boolean;
  avatar?: string | null;
  canDelete: boolean;
  blast: boolean;
  // The answers an update blast went to; null when it reached everyone.
  audience: Answer[] | null;
  photo: { url: string; width: number; height: number } | null;
  likeCount: number;
  liked: number;
};

// A photo chosen for the next message: prepared on the device, uploaded
// under a stable ID when posting so a retry converges.
type Draft = { file: File; preview: string; upload: string };

function audienceLabel(audience: Answer[]) {
  return answers
    .filter((answer) => audience.includes(answer.value))
    .map((answer) => answer.label)
    .join(', ');
}

function MessagePhoto({
  photo,
  name,
}: {
  photo: NonNullable<Entry['photo']>;
  name: string;
}) {
  return (
    <FocusedPhoto
      title={`Photo from ${name}`}
      triggerLabel={`Enlarge photo from ${name}`}
      triggerClass="event-message-photo"
      openingZoom={1}
      src={photo.url}
      alt={`Photo from ${name}`}
      width={photo.width}
      height={photo.height}
    >
      <img
        src={photo.url}
        width={photo.width}
        height={photo.height}
        alt={`Photo from ${name}`}
        loading="lazy"
        decoding="async"
      />
    </FocusedPhoto>
  );
}

const identify = (entry: Entry) => entry.key;

function entryText(entry: Entry) {
  if (entry.kind === 'response')
    return entry.status === 'going'
      ? ' is going '
      : entry.status === 'maybe'
        ? ' might go '
        : ' can’t go ';
  if (entry.kind === 'cancelled') return ' cancelled the event.';
  return ' ';
}

function EntryRow({
  id,
  entry,
  linkProfiles,
  busy,
  onDelete,
}: {
  id: string;
  entry: Entry;
  linkProfiles: boolean;
  busy: boolean;
  onDelete: () => void;
}) {
  const likes = useItemLikes({
    item: entry,
    path: `/api/events/${id}/activity/${encodeURIComponent(entry.key)}`,
    noun: entry.kind === 'response' ? 'RSVP' : 'message',
    disabled: busy,
    renderPerson: (person) => (
      <EventLiker person={person} linkProfiles={linkProfiles} />
    ),
  });
  // Seeing an entry reads its notifications: the message (or cancellation)
  // itself, and likes on it. An answer's key is 'r:<member>'.
  const seen = useSeenActivity<HTMLParagraphElement>(
    entry.kind === 'response'
      ? { prefixes: [`event_response_like:${id}.${entry.key.slice(2)}.`] }
      : {
          keys: [`event_message:${entry.id}`],
          prefixes: [`event_message_like:${entry.id}.`],
        },
  );
  return (
    <li className="comment-row">
      <PersonPhoto
        name={entry.displayName}
        profileHandle={entry.hasAvatar ? entry.handle : undefined}
        src={guestPhoto(entry)}
        size={32}
      />
      <div>
        {entry.blast && (
          <p className="event-blast-label">
            {entry.audience
              ? `Update blast · Sent to ${audienceLabel(entry.audience)}`
              : 'Update blast'}
          </p>
        )}
        <p className="comment-text" ref={seen}>
          <GuestName guest={entry} linkProfiles={linkProfiles} />
          {entryText(entry)}
          {entry.status && (
            <span aria-hidden="true">{answerEmoji[entry.status]}</span>
          )}
          {entry.kind === 'message' && entry.body}
        </p>
        {entry.photo && (
          <MessagePhoto photo={entry.photo} name={entry.displayName} />
        )}
        <div className="comment-meta">
          <RelativeTime timestamp={entry.createdAt} />
          {likes.count}
          {entry.canDelete && (
            <button
              type="button"
              className="comment-delete"
              aria-label="Delete message"
              title="Delete message"
              aria-haspopup="dialog"
              disabled={busy || likes.pending}
              onClick={onDelete}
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
                <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
              </svg>
            </button>
          )}
        </div>
        {likes.error}
      </div>
      {likes.heart}
    </li>
  );
}

// Guests go by name, and may have no photo or profile page.
function EventLiker({
  person,
  linkProfiles,
}: {
  person: Liker;
  linkProfiles: boolean;
}) {
  const guest = {
    ...person,
    displayName: person.displayName ?? person.handle,
    hasAvatar: Boolean(person.hasAvatar),
  };
  return (
    <span className="event-liker">
      <PersonPhoto
        name={guest.displayName}
        profileHandle={guest.hasAvatar ? guest.handle : undefined}
        src={guestPhoto(guest)}
        size={36}
      />
      <GuestName guest={guest} linkProfiles={linkProfiles} />
    </span>
  );
}

// Answers and messages, newest first, with a composer below for hosts and
// guests. Older entries load through Show more so the composer stays
// reachable.
export function EventLog({
  id,
  linkProfiles,
  onPosted,
  refreshVersion = 0,
}: {
  id: string;
  linkProfiles: boolean;
  onPosted?: () => void;
  refreshVersion?: number;
}) {
  const pages = useScrollPages({
    history: usePageHistory(`event/${id}/activity`),
    path: (cursor) =>
      `/api/events/${id}/activity${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    identify,
  });
  const { items, loading, revalidate, update } = pages;
  const [body, setBody] = useState('');
  const [messageId, setMessageId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [progress, setProgress] = useState<PhotoProgressState | null>(null);
  const preview = draft?.preview;
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  async function choose(file: File) {
    setPreparing(true);
    setFailure('');
    try {
      const prepared = await prepareMessagePhoto(file);
      setDraft({
        file: prepared,
        preview: URL.createObjectURL(prepared),
        upload: crypto.randomUUID(),
      });
      setMessageId(crypto.randomUUID());
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Could not open the photo.',
      );
    } finally {
      setPreparing(false);
    }
  }
  const lastRefresh = useRef({ version: refreshVersion, revalidate });
  useEffect(() => {
    lastRefresh.current.revalidate = revalidate;
  });
  // A changed answer or cancellation on the event page rereads loaded entries.
  useEffect(() => {
    if (lastRefresh.current.version === refreshVersion) return;
    lastRefresh.current.version = refreshVersion;
    lastRefresh.current.revalidate();
  }, [refreshVersion]);
  async function post(submit: FormEvent) {
    submit.preventDefault();
    if (busy || preparing || (!body.trim() && !draft)) return;
    setBusy(true);
    setFailure('');
    try {
      if (draft) {
        setProgress({ phase: 'uploading', percent: 0 });
        await api(`/api/events/${id}/message-photos/${draft.upload}`, {
          method: 'PUT',
          headers: { 'Content-Type': draft.file.type },
          body: draft.file,
          onUploadProgress: (percent) =>
            setProgress({
              phase: percent === 100 ? 'processing' : 'uploading',
              percent,
            }),
        });
        setProgress({ phase: 'saving' });
      }
      await api(
        `/api/events/${id}/messages`,
        jsonRequest('POST', {
          id: messageId,
          body,
          ...(draft ? { photo: draft.upload } : {}),
        }),
      );
      setBody('');
      setDraft(null);
      setMessageId(crypto.randomUUID());
      revalidate();
      onPosted?.();
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Could not post the message.',
      );
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  async function remove() {
    if (!deleting?.id) return;
    setBusy(true);
    setFailure('');
    try {
      await api(`/api/events/${id}/messages/${deleting.id}`, {
        method: 'DELETE',
      });
      update((entries) =>
        entries.filter((entry) => entry.key !== deleting.key),
      );
      setDeleting(null);
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Could not delete message.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {/* Newest first, so the message box leads: a posted message appears
          right below it, with no scrolling past older activity. */}
      <Composer
        label="Write a message"
        placeholder={draft ? 'Add a caption…' : 'Write a message…'}
        maxLength={2000}
        value={body}
        busy={busy}
        canSubmit={!preparing && Boolean(body.trim() || draft)}
        textOptional={Boolean(draft)}
        submitLabel="Post message"
        pendingLabel="Posting message"
        onChange={(value) => {
          setBody(value);
          setMessageId(crypto.randomUUID());
        }}
        onSubmit={(submit) => void post(submit)}
        accessory={
          <label
            className="composer-photo"
            aria-disabled={busy || preparing || undefined}
          >
            <input
              className="visually-hidden"
              type="file"
              accept={PHOTO_ACCEPT}
              aria-label={draft ? 'Change photo' : 'Add a photo'}
              disabled={busy || preparing}
              onChange={(change) => {
                const file = change.target.files?.[0];
                change.target.value = '';
                if (file) void choose(file);
              }}
            />
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="5" width="18" height="15" rx="2.5" />
              <circle cx="9" cy="10.5" r="1.8" />
              <path d="m21 16-5-5-8 8" />
            </svg>
          </label>
        }
        attachment={
          preparing ? (
            <p role="status">Preparing photo…</p>
          ) : draft ? (
            <div className="composer-photo-preview">
              <span className="composer-photo-thumb">
                <img src={draft.preview} alt="Photo to post" />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Remove photo"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null);
                    setMessageId(crypto.randomUUID());
                  }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </span>
              {progress && <PhotoProgress progress={progress} />}
            </div>
          ) : null
        }
      />
      {loading && !items && (
        <p role="status" className="loading-status">
          Loading activity…
        </p>
      )}
      {!loading && items?.length === 0 && <p>No activity yet.</p>}
      <ul className="comment-list event-log">
        {items?.map((entry) => (
          <EntryRow
            key={entry.key}
            id={id}
            entry={entry}
            linkProfiles={linkProfiles}
            busy={busy}
            onDelete={() => setDeleting(entry)}
          />
        ))}
      </ul>
      <ScrollPagesEnd
        pages={pages}
        loading="Loading more activity…"
        more="Show more activity"
      />
      {failure && !deleting && <p role="alert">{failure}</p>}
      {deleting && (
        <ConfirmDialog
          title="Delete message?"
          confirmLabel="Delete message"
          danger
          busy={busy}
          error={failure}
          onClose={() => {
            setDeleting(null);
            setFailure('');
          }}
          onConfirm={() => void remove()}
        >
          <p>This removes the message for everyone.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
