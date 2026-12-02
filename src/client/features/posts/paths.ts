// The URLs post screens read, shared with link prefetching so a prefetched
// read is exactly the one the screen makes.
export function postListPath(handle: string | null, cursor: string) {
  const params = new URLSearchParams();
  if (handle) params.set('handle', handle);
  if (cursor) params.set('cursor', cursor);
  return `/api/posts?${params}`;
}
export function postPath(id: string) {
  return `/api/posts/${encodeURIComponent(id)}`;
}
