// The URL Activity reads, shared with link prefetching so a prefetched read
// is exactly the one the screen makes.
export function activityPagePath(cursor: string) {
  return `/api/notifications?cursor=${encodeURIComponent(cursor)}&includeJoined=1&includeEvents=1&includeHosting=1&includeComments=1&includeEventLikes=1`;
}
