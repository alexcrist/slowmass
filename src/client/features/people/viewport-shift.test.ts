import { afterEach, expect, it, vi } from 'vitest';
import { followVisualViewport, viewportShift } from './viewport-shift';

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
  vi.stubGlobal('window', {
    visualViewport: viewport,
    innerHeight: 760,
    matchMedia: () => media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    frames.push(callback),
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
  return { viewport, properties, element, settle };
}

it('re-anchors the phone bar when the keyboard leaves a stuck offset, then clears it', () => {
  const { viewport, properties, element, settle } = fakeWindow(true);
  const stop = followVisualViewport(element);
  expect(properties.has('--viewport-shift')).toBe(false);
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.get('--viewport-shift')).toBe('178px');
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  stop();
  expect(properties.has('--viewport-shift')).toBe(false);
});

it('never shifts the desktop sidebar', () => {
  const { viewport, properties, element, settle } = fakeWindow(false);
  followVisualViewport(element);
  viewport.offsetTop = 178;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(properties.has('--viewport-shift')).toBe(false);
});
