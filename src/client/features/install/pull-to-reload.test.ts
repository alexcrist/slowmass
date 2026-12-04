import { afterEach, expect, it, vi } from 'vitest';
import {
  PULL_THRESHOLD,
  afterLoad,
  markPullReload,
  pullBlocked,
  pullGesture,
  resumingPullReload,
  watchPullToReload,
} from './pull-to-reload';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('reloads only when released after pulling past the threshold from the top', () => {
  const gesture = pullGesture();
  expect(gesture.start(100, 200, 0, false)).toBe(true);
  expect(gesture.move(100, 200 + PULL_THRESHOLD / 2, -20)).toBe(0.5);
  expect(gesture.move(100, 200 + PULL_THRESHOLD * 2, -60)).toBe(1);
  expect(gesture.end()).toBe(true);
  // Each touch starts fresh.
  expect(gesture.end()).toBe(false);

  gesture.start(100, 200, 0, false);
  gesture.move(100, 200 + PULL_THRESHOLD - 1, -30);
  expect(gesture.end()).toBe(false);
});

it('counts a touch that starts scrolled down only once it reaches the top', () => {
  const gesture = pullGesture();
  expect(gesture.start(0, 0, 400, false)).toBe(true);
  expect(gesture.move(0, 300, 100)).toBe(0);
  // Back at the top: travel counts from here, not from the touch's start.
  expect(gesture.move(0, 400, 0)).toBe(0);
  expect(gesture.move(0, 400 + PULL_THRESHOLD / 2, -20)).toBe(0.5);
  expect(gesture.end()).toBe(false);
});

it('ignores blocked surfaces and cancelled touches', () => {
  const gesture = pullGesture();

  expect(gesture.start(0, 0, 0, true)).toBe(false);
  gesture.move(0, 500, -40);
  expect(gesture.end()).toBe(false);

  gesture.start(0, 0, 0, false);
  gesture.move(0, 500, -40);
  gesture.cancel();
  expect(gesture.end()).toBe(false);
});

it('resumes from the progress still shown when a returning pull is caught', () => {
  const gesture = pullGesture();
  expect(gesture.start(0, 0, -30, false, 0.75)).toBe(true);
  expect(gesture.move(0, 0, -30)).toBe(0.75);
  expect(gesture.move(0, PULL_THRESHOLD / 4, -40)).toBe(1);
  expect(gesture.end()).toBe(true);

  // Caught, then pushed back up: progress falls but never below zero.
  gesture.start(0, 100, -30, false, 0.5);
  expect(gesture.move(0, 100 - PULL_THRESHOLD / 4, -10)).toBe(0.25);
  expect(gesture.move(0, 100 - PULL_THRESHOLD, -1)).toBe(0);
  expect(gesture.end()).toBe(false);

  // A blocked touch carries nothing over.
  expect(gesture.start(0, 0, 0, true, 0.9)).toBe(false);
  expect(gesture.end()).toBe(false);
});

it('stops a pull that turns into scrolling or a sideways swipe', () => {
  const gesture = pullGesture();
  gesture.start(0, 0, 0, false);
  gesture.move(0, 50, -10);
  // Moving back up into the page scrolls it.
  expect(gesture.move(0, -20, 12)).toBe(0);
  expect(gesture.end()).toBe(false);

  // Pull partway, scroll into the page, then pull again in the same touch:
  // the second pull starts from zero where the page returned to the top.
  gesture.start(0, 0, 0, false);
  expect(gesture.move(0, PULL_THRESHOLD / 2, -20)).toBe(0.5);
  expect(gesture.move(0, -100, 60)).toBe(0);
  expect(gesture.move(0, -40, 0)).toBe(0);
  expect(gesture.move(0, -40 + PULL_THRESHOLD / 4, -10)).toBe(0.25);
  gesture.move(0, -40 + PULL_THRESHOLD, -60);
  expect(gesture.end()).toBe(true);

  gesture.start(0, 0, 0, false);
  expect(gesture.move(80, 30, 0)).toBe(0);
  expect(gesture.move(80, 400, -40)).toBe(0);
  expect(gesture.end()).toBe(false);

  // Small sideways drift during a pull is fine.
  gesture.start(0, 0, 0, false);
  gesture.move(20, 400, -40);
  expect(gesture.end()).toBe(true);
});

it('binds passively, follows the finger only during a pull, and cleans up', () => {
  const target = new EventTarget();
  const added = vi.fn();
  // The app frame's page scroller, whose rubber band the gesture reads.
  const page = { scrollTop: 0 };
  const win = {
    addEventListener: (
      type: string,
      listener: EventListener,
      options: AddEventListenerOptions,
    ) => {
      added(type, options);
      target.addEventListener(type, listener);
    },
    removeEventListener: (type: string, listener: EventListener) =>
      target.removeEventListener(type, listener),
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('document', {
    querySelector: (selector: string) =>
      selector === '[data-page-scroller]' ? page : null,
    activeElement: null,
    documentElement: null,
  });
  const touch = (type: string, y: number, count = 1) => {
    const event = new Event(type) as Event & {
      touches: { clientX: number; clientY: number }[];
    };
    event.touches = Array.from({ length: count }, () => ({
      clientX: 0,
      clientY: y,
    }));
    target.dispatchEvent(event);
  };
  const progress = vi.fn();
  const release = vi.fn();
  let busy = false;
  let shown = 0;
  const reload = () =>
    release.mock.calls.filter(([value]) => value === true).length;
  const stop = watchPullToReload({
    shown: () => shown,
    busy: () => busy,
    follow: progress,
    release,
  });
  expect(added).toHaveBeenCalledWith('touchstart', { passive: true });
  expect(added).toHaveBeenCalledTimes(1);

  // Scrolled down: moves report nothing until the page is back at the top.
  page.scrollTop = 300;
  touch('touchstart', 0);
  touch('touchmove', 200);
  expect(progress).toHaveBeenLastCalledWith(0);
  touch('touchend', 0, 0);
  expect(release).toHaveBeenLastCalledWith(false);

  page.scrollTop = 0;
  touch('touchstart', 0);
  expect(added).toHaveBeenCalledWith('touchmove', { passive: true });
  page.scrollTop = -50;
  touch('touchmove', PULL_THRESHOLD + 10);
  expect(progress).toHaveBeenLastCalledWith(1);
  touch('touchend', 0, 0);
  expect(release).toHaveBeenLastCalledWith(true);
  expect(reload()).toBe(1);

  // While reloading, new touches are ignored.
  busy = true;
  progress.mockClear();
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD + 10);
  touch('touchend', 0, 0);
  expect(progress).not.toHaveBeenCalled();
  expect(reload()).toBe(1);
  busy = false;

  // A finger catching a returning pull continues from what is shown.
  shown = 0.5;
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD / 4);
  expect(progress).toHaveBeenLastCalledWith(0.75);
  touch('touchend', 0, 0);
  expect(release).toHaveBeenLastCalledWith(false);
  shown = 0;

  // A second finger cancels the pull.
  page.scrollTop = 0;
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD + 10, 2);
  expect(release).toHaveBeenLastCalledWith(false);
  touch('touchend', 0, 0);
  expect(reload()).toBe(1);

  stop();
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD + 10);
  touch('touchend', 0, 0);
  expect(reload()).toBe(1);
});

it('lets a pull start over a scrolled page but not over a scrolled inner list', () => {
  class FakeElement extends EventTarget {
    constructor(
      public scrollTop: number,
      public parentElement: FakeElement | null,
    ) {
      super();
    }
  }
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('getComputedStyle', () => ({ touchAction: 'auto' }));
  const root = new FakeElement(0, null);
  const page = new FakeElement(300, root);
  const list = new FakeElement(0, page);
  const item = new FakeElement(0, list);
  vi.stubGlobal('document', {
    querySelector: (selector: string) =>
      selector === '[data-page-scroller]' ? page : null,
    activeElement: null,
    documentElement: root,
  });
  expect(pullBlocked(item)).toBe(false);
  list.scrollTop = 40;
  expect(pullBlocked(item)).toBe(true);
});
it('keeps the spinner until the screen has loaded, within limits', () => {
  vi.useFakeTimers();
  let loading = true;
  const done = vi.fn();
  afterLoad(() => loading, done, { min: 400, max: 5000, quiet: 200 });
  vi.advanceTimersByTime(1000);
  expect(done).not.toHaveBeenCalled();
  // A brief gap between loads is not the end.
  loading = false;
  vi.advanceTimersByTime(100);
  loading = true;
  vi.advanceTimersByTime(300);
  expect(done).not.toHaveBeenCalled();
  loading = false;
  vi.advanceTimersByTime(300);
  expect(done).toHaveBeenCalledOnce();

  // A fast load still shows the spinner for the minimum.
  const fast = vi.fn();
  afterLoad(() => false, fast, { min: 400, max: 5000, quiet: 200 });
  vi.advanceTimersByTime(300);
  expect(fast).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(fast).toHaveBeenCalledOnce();

  // A load that never finishes releases at the maximum.
  const stuck = vi.fn();
  const stop = afterLoad(() => true, stuck, { min: 400, max: 5000 });
  vi.advanceTimersByTime(5100);
  expect(stuck).toHaveBeenCalledOnce();
  stop();

  // Cleanup stops it.
  const cancelled = vi.fn();
  afterLoad(() => false, cancelled)();
  vi.advanceTimersByTime(6000);
  expect(cancelled).not.toHaveBeenCalled();
});

it('hands the spin start to the reloaded page once', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  const startedAt = Date.now() - 500;
  markPullReload(startedAt);
  expect(resumingPullReload()).toBe(startedAt);
  // Read once per page; the mark itself is consumed.
  expect(resumingPullReload()).toBe(startedAt);
  expect(store.size).toBe(0);
});
