import {
  pageScrollTop,
  scrollPageTo,
  visiblePageArea,
} from '../../ui/page-frame';

// Keep the opener visible even when the loaded thread exceeds the page
// scroller, which ends above the phone navigation.
export function revealCommentComposer(button: Element, composer: Element) {
  const padding = 16;
  const { top, bottom } = visiblePageArea();
  const distance = Math.min(
    composer.getBoundingClientRect().bottom + padding - bottom,
    button.getBoundingClientRect().top - top - padding,
  );
  if (distance <= 0) return;
  const start = pageScrollTop();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    scrollPageTo(start + distance);
    return;
  }
  const started = performance.now();
  let frame: number;
  const cancel = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
    window.removeEventListener('keydown', cancel);
  };
  const step = (now: number) => {
    const progress = Math.min(1, (now - started) / 180);
    const eased = 1 - (1 - progress) ** 3;
    scrollPageTo(start + distance * eased);
    if (progress < 1) frame = requestAnimationFrame(step);
    else cancel();
  };
  window.addEventListener('wheel', cancel, { passive: true });
  window.addEventListener('touchstart', cancel, { passive: true });
  window.addEventListener('keydown', cancel);
  frame = requestAnimationFrame(step);
  return cancel;
}
