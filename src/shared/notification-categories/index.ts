// Categories members choose push and email for, in Settings order and grouped
// as Settings shows them. Their defaults live in the database (migration 0037)
// beside the triggers that use them; this list only names and describes them.
export const notificationCategories = [
  { id: 'request', group: 'People', label: 'Follow requests' },
  { id: 'follower', group: 'People', label: 'New followers' },
  { id: 'joined', group: 'People', label: 'People you invited joining' },
  { id: 'likes', group: 'Posts', label: 'Likes on your posts' },
  { id: 'comment', group: 'Posts', label: 'Comments on your posts' },
  {
    id: 'thread_comment',
    group: 'Posts',
    label: 'Comments on posts you commented on',
  },
  // Also covers likes on a member's messages and answers in events.
  {
    id: 'comment_like',
    group: 'Posts',
    label: 'Likes on your comments and event activity',
  },
  { id: 'post', group: 'Posts', label: 'New posts from people you follow' },
  { id: 'event_response', group: 'Events', label: 'RSVPs to events you host' },
  { id: 'event_message', group: 'Events', label: 'Event messages' },
  { id: 'update_blast', group: 'Events', label: 'Update blasts from hosts' },
  { id: 'event_cancelled', group: 'Events', label: 'Cancelled events' },
  { id: 'host_invite', group: 'Events', label: 'Co-host invitations' },
  {
    id: 'host_accepted',
    group: 'Events',
    label: 'People accepting your co-host invitations',
  },
  // One-time announcements from slowmass, which are never pushed.
  {
    id: 'announcement',
    group: 'From slowmass',
    label: 'Occasional updates',
    emailOnly: true,
  },
] as const;
export type NotificationCategory =
  (typeof notificationCategories)[number]['id'];
// Categories of Activity, which push and email describe; announcements are
// operator-sent and have no Activity source.
export type ActivityCategory = Exclude<NotificationCategory, 'announcement'>;
export function isNotificationCategory(
  value: unknown,
): value is NotificationCategory {
  return notificationCategories.some((category) => category.id === value);
}
export function notificationCategoryLabel(id: NotificationCategory) {
  return notificationCategories.find((category) => category.id === id)!.label;
}
// Email-only categories have no push choice; their push is always off.
export function offersPush(id: NotificationCategory) {
  return !notificationCategories.some(
    (category) => category.id === id && 'emailOnly' in category,
  );
}
