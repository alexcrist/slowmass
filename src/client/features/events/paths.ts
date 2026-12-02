// The URLs event screens read, shared with link prefetching so a prefetched
// read is exactly the one the screen makes.
export function eventListPath(when: 'upcoming' | 'past', cursor: string) {
  return `/api/events?when=${when}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
}
export function eventPath(id: string) {
  return `/api/events/${encodeURIComponent(id)}`;
}
