// iOS 26 can leave visualViewport.offsetTop stuck above zero after the
// on-screen keyboard closes. Fixed elements stay anchored to the layout
// viewport, so the bottom bar floats that far above the visible bottom edge
// until the page relayouts. The shift moves the bar back down to the visible
// edge. It is never negative: while a keyboard is open the bar is hidden, and
// it must not ride above the keyboard.
export function viewportShift(
  viewport: { offsetTop: number; height: number },
  layoutHeight: number,
) {
  const shift = Math.round(viewport.offsetTop + viewport.height - layoutHeight);
  return shift > 0 ? shift : 0;
}

const phone = '(max-width: 899px)';

// Keeps the phone bar on the visible bottom edge; the desktop sidebar is
// full-height and never shifted.
export function followVisualViewport(element: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const media = window.matchMedia(phone);
  let frame = 0;
  function apply() {
    frame = 0;
    const shift =
      viewport && media.matches
        ? viewportShift(viewport, window.innerHeight)
        : 0;
    if (shift) element.style.setProperty('--viewport-shift', `${shift}px`);
    else element.style.removeProperty('--viewport-shift');
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(apply);
  }
  apply();
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  media.addEventListener('change', schedule);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    window.removeEventListener('scroll', schedule);
    media.removeEventListener('change', schedule);
    element.style.removeProperty('--viewport-shift');
  };
}
