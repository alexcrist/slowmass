// The URL a profile screen reads, shared with link prefetching.
export function profilePath(handle: string) {
  return `/api/people/${encodeURIComponent(handle)}`;
}
