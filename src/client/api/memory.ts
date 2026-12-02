// Screens this session already read, kept only in this page's memory so that
// returning to them shows something at once while a fresh, fully authorized
// read replaces it. Nothing is written to storage or a service worker, and a
// session boundary (sign-in, sign-out, an expired session) forgets it all.
// A remembered value is never treated as current: callers always reread.

// Enough for the main tabs plus recently opened profiles, posts and events.
const MAX_ENTRIES = 40;
const entries = new Map<string, unknown>();

export function remembered<T>(key: string): T | undefined {
  return entries.get(key) as T | undefined;
}

export function remember(key: string, value: unknown) {
  entries.delete(key);
  entries.set(key, value);
  if (entries.size > MAX_ENTRIES)
    entries.delete(entries.keys().next().value as string);
}

export function forget(key?: string) {
  if (key === undefined) entries.clear();
  else entries.delete(key);
}

// Changes that can remove content or access from screens other than the one
// that made them (deletions, relationships, blocks, profile and account
// changes, cancelled events) forget every remembered screen, so a deleted post or a blocked
// member never flashes back. The screen that made the change remembers its
// own updated state again. Likes, comments, answers and read receipts only
// change counts, which the next read corrects.
export function forgetsScreens(method: string, path: string) {
  return (
    method === 'DELETE' ||
    /^\/api\/(people|me|avatar)(\/|\?|$)/.test(path) ||
    /^\/api\/events\/[^/]+\/cancel$/.test(path)
  );
}
