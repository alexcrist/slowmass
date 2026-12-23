import { afterEach, expect, it, vi } from 'vitest';
import { followVisibleViewport, frameGeometry } from './page-frame';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('covers exactly the visible part of the screen', () => {
  expect(frameGeometry({ offsetTop: 0, height: 844, scale: 1 })).toEqual({
    top: 0,
    height: 844,
  });
  // iOS 26 leaving the offset stuck after the keyboard closes or after the
  // app opens from the background: the frame moves with what is shown.
  expect(frameGeometry({ offsetTop: 304, height: 844, scale: 1 })).toEqual({
    top: 304,
    height: 844,
  });
  // An open keyboard: the frame ends at its top edge.
  expect(frameGeometry({ offsetTop: 0, height: 508.4, scale: 1 })).toEqual({
    top: 0,
    height: 508,
  });
});

it('keeps the layout size while pinch-zoomed', () => {
  expect(frameGeometry({ offsetTop: 120, height: 400, scale: 2 })).toBeNull();
});

function fakeScreen() {
  const viewport = Object.assign(new EventTarget(), {
    offsetTop: 0,
    height: 844,
    scale: 1,
  });
  const documentEvents = new EventTarget();
  const windowEvents = new EventTarget();
  const frames: FrameRequestCallback[] = [];
  const field = { scrollIntoView: vi.fn() };
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('HTMLTextAreaElement', class {});
  vi.stubGlobal('HTMLInputElement', class {});
  Object.setPrototypeOf(field, HTMLTextAreaElement.prototype);
  Object.setPrototypeOf(HTMLTextAreaElement.prototype, HTMLElement.prototype);
  vi.stubGlobal('window', {
    visualViewport: viewport,
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
  });
  const page = {
    activeElement: null as unknown,
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    removeEventListener:
      documentEvents.removeEventListener.bind(documentEvents),
  };
  vi.stubGlobal('document', page);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => frames.push(callback)),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const properties = new Map<string, string>();
  const frame = {
    contains: () => true,
    style: {
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => properties.delete(name),
      getPropertyValue: (name: string) => properties.get(name) ?? '',
    },
  } as unknown as HTMLElement;
  const settle = () => frames.splice(0).forEach((callback) => callback(0));
  return { viewport, documentEvents, page, field, frame, properties, settle };
}

it('follows the visual viewport, including after a return from the background', () => {
  const { viewport, documentEvents, frame, properties, settle } = fakeScreen();
  const stop = followVisibleViewport(frame);
  expect(properties.get('--frame-top')).toBe('0px');
  expect(properties.get('--frame-height')).toBe('844px');
  // No resize reaches the page while it is suspended; the return re-reads.
  viewport.offsetTop = 304;
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  settle();
  expect(properties.get('--frame-top')).toBe('304px');
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(properties.get('--frame-top')).toBe('0px');
  stop();
  expect(properties.size).toBe(0);
});

it('reads the viewport again once iOS settles after a return', () => {
  vi.useFakeTimers();
  const { viewport, documentEvents, frame, properties, settle } = fakeScreen();
  const stop = followVisibleViewport(frame);
  viewport.offsetTop = 20;
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  settle();
  expect(properties.get('--frame-top')).toBe('20px');
  // iOS corrects the offset without an event.
  viewport.offsetTop = 0;
  vi.advanceTimersByTime(500);
  settle();
  expect(properties.get('--frame-top')).toBe('0px');
  // Unmounting cancels a reading still to come.
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the focused field visible when the keyboard shrinks the frame', () => {
  const { viewport, page, field, frame, settle } = fakeScreen();
  followVisibleViewport(frame);
  page.activeElement = field;
  viewport.height = 508;
  viewport.dispatchEvent(new Event('resize'));
  settle();
  expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  // A pan that does not change the height leaves the scroll alone.
  viewport.offsetTop = 20;
  viewport.dispatchEvent(new Event('scroll'));
  settle();
  expect(field.scrollIntoView).toHaveBeenCalledTimes(1);
});

it('batches viewport events into one update per frame', () => {
  const { viewport, frame, settle } = fakeScreen();
  followVisibleViewport(frame);
  for (let i = 0; i < 10; i++) viewport.dispatchEvent(new Event('resize'));
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  settle();
});
