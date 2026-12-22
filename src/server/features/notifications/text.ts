import type { ActivityCategory } from '../../../shared/notification-categories';
import type { DescribedNotification } from './activity';

// What push alerts and emails say. Wording follows the Activity rows; event
// activity names people, since guests never choose a username.
export type NotificationText = {
  // The push title and the event or app the email is about.
  title: string;
  // One sentence: the push body and the email subject.
  summary: string;
  // Member-written text quoted in full in email and shortened in push.
  quote: string | null;
  // The in-app destination, relative to the app origin.
  path: string;
};
type Content = Pick<
  DescribedNotification,
  | 'key'
  | 'category'
  | 'postId'
  | 'song'
  | 'eventId'
  | 'eventTitle'
  | 'response'
  | 'handle'
  | 'displayName'
  | 'body'
  | 'count'
>;
const answers = {
  going: 'is going to',
  maybe: 'might go to',
  declined: 'can’t go to',
} as const;

export function notificationText(item: Content): NotificationText {
  const handle = item.handle ?? 'Someone';
  const name = item.displayName ?? handle;
  const post = item.song ? 'song' : 'photo';
  const event = item.eventTitle ?? 'an event';
  // Each alert opens what it is about; requests need Activity's actions.
  const activity = '#notifications';
  const profilePath = item.handle
    ? `#profile/${encodeURIComponent(item.handle)}`
    : activity;
  const eventPath = item.eventId
    ? `#event/${encodeURIComponent(item.eventId)}`
    : activity;
  const postPath = item.postId
    ? `#post/${encodeURIComponent(item.postId)}`
    : activity;
  const sentences: Record<
    ActivityCategory,
    () => Omit<NotificationText, 'quote'>
  > = {
    request: () => ({
      title: 'slowmass',
      summary: `${handle} requested to follow you.`,
      path: activity,
    }),
    follower: () => ({
      title: 'slowmass',
      summary: `${handle} started following you.`,
      path: profilePath,
    }),
    joined: () => ({
      title: 'slowmass',
      summary: `${handle} joined slowmass through your invitation.`,
      path: profilePath,
    }),
    likes: () => ({
      title: 'slowmass',
      summary:
        item.count > 1
          ? `${handle} and ${item.count - 1} ${item.count === 2 ? 'other' : 'others'} like your ${post}.`
          : `${handle} likes your ${post}.`,
      path: postPath,
    }),
    post: () => ({
      title: 'slowmass',
      summary: `${handle} posted a ${post}.`,
      path: postPath,
    }),
    comment: () => ({
      title: 'slowmass',
      summary: `${handle} commented on your ${post}.`,
      path: postPath,
    }),
    thread_comment: () => ({
      title: 'slowmass',
      summary: `${handle} also commented on a ${post} you commented on.`,
      path: postPath,
    }),
    // One category for likes on comments and on event activity.
    comment_like: () =>
      item.eventId
        ? {
            title: event,
            summary: `${name} likes your ${item.key.startsWith('event_response_like:') ? 'RSVP to' : 'message in'} ${event}.`,
            path: eventPath,
          }
        : {
            title: 'slowmass',
            summary: `${handle} likes your comment.`,
            path: postPath,
          },
    event_response: () => ({
      title: event,
      summary: `${name} ${answers[item.response ?? 'going']} ${event}.`,
      path: eventPath,
    }),
    event_message: () => ({
      title: event,
      summary: `${name} posted in ${event}.`,
      path: eventPath,
    }),
    update_blast: () => ({
      title: event,
      summary: `Update from ${name}: ${event}`,
      path: eventPath,
    }),
    event_cancelled: () => ({
      title: event,
      summary: `${name} cancelled ${event}.`,
      path: eventPath,
    }),
    host_invite: () => ({
      title: event,
      summary: `${name} asked you to co-host ${event}.`,
      path: eventPath,
    }),
    host_accepted: () => ({
      title: event,
      summary: `${name} is now co-hosting ${event}.`,
      path: eventPath,
    }),
  };
  return {
    ...sentences[item.category](),
    quote: [
      'comment',
      'thread_comment',
      'comment_like',
      'post',
      'event_message',
      'update_blast',
    ].includes(item.category)
      ? item.body
      : null,
  };
}

// Push payloads stay well under the 4 KB provider limit.
export function pushBody(text: NotificationText) {
  if (!text.quote) return text.summary;
  // Split by code point so a shortened quote never ends in half an emoji.
  const characters = [...text.quote];
  const quote =
    characters.length > 160
      ? `${characters.slice(0, 159).join('')}…`
      : text.quote;
  return `${text.summary} “${quote.replace(/\s+/g, ' ')}”`;
}
