import { afterEach, expect, it, vi } from 'vitest';
import { revealCommentComposer } from './comment-scroll';

const rect = (top: number, bottom: number, left = 100, right = 600) => ({
  top,
  bottom,
  left,
  right,
});
// The page scroller spans `area`; on phones it ends above the navigation.
function setup({
  bottom = 850,
  buttonTop = 400,
  area = { top: 0, bottom: 800 },
  reduced = true,
}: {
  bottom?: number;
  buttonTop?: number;
  area?: { top: number; bottom: number };
  reduced?: boolean;
} = {}) {
  const scrollTo = vi.fn();
  const listeners = new Map<string, () => void>();
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: reduced }),
    addEventListener: (name: string, callback: () => void) =>
      listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
  });
  const scroller = {
    scrollTop: 100,
    scrollTo,
    getBoundingClientRect: () => area,
  };
  vi.stubGlobal('document', { querySelector: () => scroller });
  const button = {
    getBoundingClientRect: () => rect(buttonTop, buttonTop + 44),
  } as Element;
  const composer = {
    getBoundingClientRect: () => rect(bottom - 60, bottom),
  } as Element;
  return {
    run: () => revealCommentComposer(button, composer),
    scrollTo,
    listeners,
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('leaves an input with sufficient padding alone', () => {
  const test = setup({ bottom: 780 });
  test.run();
  expect(test.scrollTo).not.toHaveBeenCalled();
});
it('reveals the full composer with 16px above the end of the page scroller', () => {
  const test = setup({ area: { top: 0, bottom: 720 } });
  test.run();
  expect(test.scrollTo).toHaveBeenCalledWith({ top: 246, behavior: 'instant' });
});
it('caps long threads at the button, below the top of the page scroller', () => {
  const test = setup({ bottom: 1800, area: { top: 30, bottom: 800 } });
  test.run();
  expect(test.scrollTo).toHaveBeenCalledWith({ top: 454, behavior: 'instant' });
});
it('never scrolls further when the button is already at the top', () => {
  const test = setup({ buttonTop: 10 });
  test.run();
  expect(test.scrollTo).not.toHaveBeenCalled();
});
it('finishes the eased animation in 180ms and removes interruption listeners', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const test = setup({ reduced: false });
  test.run();
  frame(90);
  expect(test.scrollTo).toHaveBeenLastCalledWith({
    top: 157.75,
    behavior: 'instant',
  });
  frame(180);
  expect(test.scrollTo).toHaveBeenLastCalledWith({
    top: 166,
    behavior: 'instant',
  });
  expect(test.listeners.size).toBe(0);
});
it('cancels animation on user scrolling or component cleanup', () => {
  vi.stubGlobal('requestAnimationFrame', () => 7);
  const cancel = vi.fn();
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const test = setup({ reduced: false });
  const cleanup = test.run();
  test.listeners.get('wheel')?.();
  expect(cancel).toHaveBeenCalledWith(7);
  expect(test.listeners.size).toBe(0);
  cleanup?.();
});
