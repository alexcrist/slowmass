import { afterEach, expect, it, vi } from 'vitest';
import {
  PULL_THRESHOLD,
  pullGesture,
  watchPullToReload,
} from './pull-to-reload';

afterEach(() => {
  vi.unstubAllGlobals();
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

it('ignores touches that start below the top, over blocked surfaces, or are cancelled', () => {
  const gesture = pullGesture();
  expect(gesture.start(0, 0, 40, false)).toBe(false);
  expect(gesture.move(0, 500, 40)).toBe(0);
  expect(gesture.end()).toBe(false);

  expect(gesture.start(0, 0, 0, true)).toBe(false);
  gesture.move(0, 500, -40);
  expect(gesture.end()).toBe(false);

  gesture.start(0, 0, 0, false);
  gesture.move(0, 500, -40);
  gesture.cancel();
  expect(gesture.end()).toBe(false);
});

it('stops a pull that turns into scrolling or a sideways swipe', () => {
  const gesture = pullGesture();
  gesture.start(0, 0, 0, false);
  gesture.move(0, 50, -10);
  // Moving back up into the page scrolls it.
  expect(gesture.move(0, 400, 12)).toBe(0);
  expect(gesture.end()).toBe(false);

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
  const win = {
    scrollY: 0,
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
    querySelector: () => null,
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
  const reload = vi.fn();
  const stop = watchPullToReload(progress, reload);
  expect(added).toHaveBeenCalledWith('touchstart', { passive: true });
  expect(added).toHaveBeenCalledTimes(1);

  // Scrolled down: no move listener is attached.
  win.scrollY = 300;
  touch('touchstart', 0);
  expect(added).toHaveBeenCalledTimes(1);

  win.scrollY = 0;
  touch('touchstart', 0);
  expect(added).toHaveBeenCalledWith('touchmove', { passive: true });
  win.scrollY = -50;
  touch('touchmove', PULL_THRESHOLD + 10);
  expect(progress).toHaveBeenLastCalledWith(1);
  touch('touchend', 0, 0);
  expect(reload).toHaveBeenCalledOnce();

  // A second finger cancels the pull.
  win.scrollY = 0;
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD + 10, 2);
  expect(progress).toHaveBeenLastCalledWith(0);
  touch('touchend', 0, 0);
  expect(reload).toHaveBeenCalledOnce();

  stop();
  touch('touchstart', 0);
  touch('touchmove', PULL_THRESHOLD + 10);
  touch('touchend', 0, 0);
  expect(reload).toHaveBeenCalledOnce();
});
