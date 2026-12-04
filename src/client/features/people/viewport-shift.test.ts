import { afterEach, expect, it, vi } from 'vitest';
import {
  followVisualViewport,
  overscrolled,
  viewportShift,
} from './viewport-shift';

afterEach(() => vi.unstubAllGlobals());

it('does not shift when the visual viewport matches the layout viewport', () => {
  expect(viewportShift({ offsetTop: 0, height: 760 }, 760)).toBe(0);
});

it('moves the bar down by a stuck offset after the keyboard closes', () => {
  expect(viewportShift({ offsetTop: 178, height: 760 }, 760)).toBe(178);
});

it('never lifts the bar above an open keyboard', () => {
  expect(viewportShift({ offsetTop: 0, height: 420 }, 760)).toBe(0);
  expect(viewportShift({ offsetTop: 120, height: 420 }, 760)).toBe(0);
});

it('ignores subpixel rounding differences', () => {
  expect(viewportShift({ offsetTop: 0.3, height: 759.9 }, 760)).toBe(0);
});

function fakeWindow(phone: boolean) {
  const viewport = Object.assign(new EventTarget(), {
    offsetTop: 0,
    height: 760,
  });
  const media = Object.assign(new EventTarget(), { matches: phone });
  const frames: FrameRequestCallback[] = [];
  const page = { scrollY: 0 };
  vi.stubGlobal('window', {
    visualViewport: viewport,
    innerHeight: 760,
    get scrollY() {
      return page.scrollY;
    },
    matchMedia: () => media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const doc = Object.assign(new EventTarget(), {
    documentElement: { scrollHeight: 3000 },
    visibilityState: 'visible',
  });
  vi.stubGlobal('document', doc);
  // The keyboard opens (shrinking the visual viewport) and closes, leaving
  // whatever stuck offset the test sets next. No focus event is involved,
  // as when the focused field is removed with the keyboard up.
  const closeKeyboard = () => {
    viewport.height = 420;
    viewport.dispatchEvent(new Event('resize'));
    viewport.height = 760;
  };
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => frames.push(callback)),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const properties = new Map<string, string>();
  const element = {
    style: {
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => properties.delete(name),
    },
  } as unknown as HTMLElement;
  const settle = () => frames.splice(0).forEach((frame) => frame(0));
  return { viewport, properties, element, settle, page, closeKeyboard, doc };
}

it('re-anchors the phone bar when the keyboard leaves a stuck offset, then clears it', () => {
  const { viewport, properties, element, settle, closeKeyboard } =
    fakeWindow(true);
  const stop = followVisualViewport(element);
  expect(properties.has('--viewport-shift')).toBe(false);
  closeKeyboard();
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.get('--viewport-shift')).toBe('178px');
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
  closeKeyboard();
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  stop();
  expect(properties.has('--viewport-shift')).toBe(false);
});

it('schedules no layout work on ordinary viewport scrolls', () => {
  const { viewport, element, settle } = fakeWindow(true);
  const stop = followVisualViewport(element);
  // The start-up check finds a whole viewport and disarms.
  settle();
  vi.mocked(requestAnimationFrame).mockClear();
  for (let i = 0; i < 60; i++) {
    viewport.dispatchEvent(new Event('scroll'));
    settle();
  }
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  stop();
});

it('never shifts the desktop sidebar', () => {
  const { viewport, properties, element, settle } = fakeWindow(false);
  followVisualViewport(element);
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
});

it('detects overscroll past either end of the page', () => {
  expect(overscrolled(0, 760, 3000)).toBe(false);
  expect(overscrolled(2240, 760, 3000)).toBe(false);
  expect(overscrolled(-40, 760, 3000)).toBe(true);
  expect(overscrolled(2300, 760, 3000)).toBe(true);
});

it('keeps the bar still while overscrolling or scrolling without a keyboard', () => {
  const { viewport, properties, element, settle, page, closeKeyboard } =
    fakeWindow(true);
  followVisualViewport(element);
  settle();
  // Rubber-band past the bottom moves the visual viewport down.
  page.scrollY = 2320;
  viewport.offsetTop = 80;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
  // The same offset without a keyboard having closed is ignored too.
  page.scrollY = 1200;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
  // After the keyboard closes, an overscroll holds the corrected position.
  closeKeyboard();
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.get('--viewport-shift')).toBe('178px');
  page.scrollY = 2320;
  viewport.offsetTop = 260;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.get('--viewport-shift')).toBe('178px');
});

it('ignores toolbar-sized viewport resizes', () => {
  const { viewport, properties, element, settle } = fakeWindow(true);
  followVisualViewport(element);
  settle();
  viewport.height = 700;
  viewport.dispatchEvent(new Event('resize'));
  viewport.height = 760;
  viewport.offsetTop = 60;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
});

it('re-anchors a stuck offset found at start-up', () => {
  const { viewport, properties, element, settle } = fakeWindow(true);
  viewport.offsetTop = 300;
  followVisualViewport(element);
  settle();
  expect(properties.get('--viewport-shift')).toBe('300px');
});

it('re-anchors a stuck offset left while the app was in the background', () => {
  const { viewport, properties, element, settle, doc } = fakeWindow(true);
  followVisualViewport(element);
  settle();
  // The keyboard closed while the page was suspended: no resize was seen.
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  viewport.offsetTop = 300;
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  settle();
  expect(properties.get('--viewport-shift')).toBe('300px');
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
});
