import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../events', async () => ({
  ...(await vi.importActual<object>('../events/paths')),
  preloadEventScreen: vi.fn(),
  preloadEventsScreen: vi.fn(),
}));
vi.mock('../notifications', async () => ({
  ...(await vi.importActual<object>('../notifications/paths')),
  preloadActivityScreen: vi.fn(),
}));
vi.mock('../posts', () => import('../posts/paths'));

const { prefetchRoute, watchLinkPresses } = await import('./prefetch');
const { forget, remember } = await import('../../api/memory');
const { separateReads } = await import('../../api/reads');

afterEach(() => {
  separateReads();
  forget();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fetched() {
  const fetch = vi.fn(async (url: string) => {
    void url;
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetch);
  return () => fetch.mock.calls.map(([url]) => url);
}

it('prefetches exactly the reads each destination makes', () => {
  const urls = fetched();
  prefetchRoute('feed', 'alice');
  prefetchRoute('profile', 'Alice');
  prefetchRoute('profile/bob/following', 'alice');
  prefetchRoute('post/p%201', 'alice');
  prefetchRoute('events', 'alice');
  prefetchRoute('event/e1', 'alice');
  prefetchRoute('event/e1/edit', 'alice');
  prefetchRoute(`event/${'a'.repeat(48)}`, 'alice');
  prefetchRoute('notifications', 'alice');
  prefetchRoute('settings', 'alice');
  expect(urls()).toEqual([
    '/api/posts?',
    '/api/people/alice',
    '/api/posts?handle=alice',
    '/api/people/bob',
    '/api/posts/p%201',
    '/api/events?when=upcoming',
    '/api/events/e1',
    '/api/notifications?cursor=&includeJoined=1&includeEvents=1&includeHosting=1&includeComments=1&includeEventLikes=1',
  ]);
});

it('skips a list whose return will reread several pages in one request', () => {
  const urls = fetched();
  remember('list:/api/posts?', [{}, {}]);
  prefetchRoute('feed', 'alice');
  expect(urls()).toEqual([]);
});

function pointerEvents() {
  class Link {
    constructor(readonly href: string) {}
    closest() {
      return { getAttribute: () => this.href };
    }
  }
  vi.stubGlobal('Element', Link);
  // Listeners receive a plain event-shaped object, since Event's target is
  // read-only.
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  vi.stubGlobal('document', {
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((item) => item !== listener),
      ),
  });
  return (type: string, init: Record<string, unknown> = {}) => {
    const event = {
      isPrimary: true,
      button: 0,
      pointerType: 'touch',
      clientX: 0,
      clientY: 0,
      target: new Link('#feed'),
      ...init,
    };
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
}

it('starts on a held or lifted touch, never on a scroll or the current page', () => {
  vi.useFakeTimers();
  const dispatch = pointerEvents();
  const start = vi.fn();
  let current = 'profile/alice';
  const stop = watchLinkPresses(() => current, start);
  dispatch('pointerdown');
  vi.advanceTimersByTime(49);
  expect(start).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(start).toHaveBeenLastCalledWith('feed');
  // A quick tap starts on lift, before its click.
  dispatch('pointerdown');
  dispatch('pointerup');
  expect(start).toHaveBeenCalledTimes(2);
  // Scrolling moves the finger or is taken over by the browser.
  dispatch('pointerdown');
  dispatch('pointermove', { clientY: 30 });
  vi.advanceTimersByTime(100);
  dispatch('pointerdown');
  dispatch('pointercancel');
  vi.advanceTimersByTime(100);
  expect(start).toHaveBeenCalledTimes(2);
  // A mouse press starts at once; the current page never does.
  dispatch('pointerdown', { pointerType: 'mouse' });
  expect(start).toHaveBeenCalledTimes(3);
  current = 'feed';
  dispatch('pointerdown', { pointerType: 'mouse' });
  dispatch('pointerdown');
  vi.advanceTimersByTime(100);
  expect(start).toHaveBeenCalledTimes(3);
  stop();
  current = 'profile/alice';
  dispatch('pointerdown', { pointerType: 'mouse' });
  expect(start).toHaveBeenCalledTimes(3);
});
