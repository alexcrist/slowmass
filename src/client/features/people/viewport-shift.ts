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

// iOS rubber-band overscroll moves the visual viewport too, and must not
// move the bar; while the page is pulled past either end, the bar holds.
export function overscrolled(
  scrollY: number,
  viewportHeight: number,
  scrollHeight: number,
) {
  return scrollY < 0 || scrollY + viewportHeight > scrollHeight + 1;
}

const phone = '(max-width: 899px)';

// An on-screen keyboard takes far more height than any browser toolbar.
const keyboardHeight = 150;

// Keeps the phone bar on the visible bottom edge; the desktop sidebar is
// full-height and never shifted. The shift arms once the visual viewport
// shrinks by a keyboard's height and applies until the viewport is whole
// again, so ordinary scrolling and overscroll never move the bar. Arming on
// the resize rather than on focusout also covers keyboards that close
// because their focused field was removed (posting, navigating away), which
// WebKit does not report as a focusout. It also arms on start and whenever
// the app returns to the foreground (opening it from a notification or the
// app switcher): a keyboard that closed while the page was suspended fires
// no resize the page can see, yet can leave the same stuck offset. Arming
// against a whole viewport disarms on the next frame without moving the bar.
export function followVisualViewport(element: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const media = window.matchMedia(phone);
  let frame = 0;
  let afterKeyboard = false;
  function apply() {
    frame = 0;
    if (!viewport || !media.matches) {
      afterKeyboard = false;
      element.style.removeProperty('--viewport-shift');
      return;
    }
    const root = document.documentElement;
    if (overscrolled(window.scrollY, window.innerHeight, root.scrollHeight))
      return;
    const whole =
      Math.abs(viewport.offsetTop) < 1 &&
      viewport.height >= window.innerHeight - 1;
    if (whole) afterKeyboard = false;
    const shift = afterKeyboard
      ? viewportShift(viewport, window.innerHeight)
      : 0;
    if (shift) element.style.setProperty('--viewport-shift', `${shift}px`);
    else element.style.removeProperty('--viewport-shift');
  }
  function schedule() {
    if (afterKeyboard && !frame) frame = requestAnimationFrame(apply);
  }
  function resized() {
    if (
      media.matches &&
      viewport &&
      window.innerHeight - viewport.height > keyboardHeight
    )
      afterKeyboard = true;
    schedule();
  }
  function arm() {
    if (document.visibilityState === 'hidden') return;
    afterKeyboard = true;
    schedule();
  }
  viewport.addEventListener('resize', resized);
  viewport.addEventListener('scroll', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  media.addEventListener('change', schedule);
  document.addEventListener('visibilitychange', arm);
  window.addEventListener('pageshow', arm);
  window.addEventListener('focus', arm);
  arm();
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', resized);
    viewport.removeEventListener('scroll', schedule);
    window.removeEventListener('scroll', schedule);
    media.removeEventListener('change', schedule);
    document.removeEventListener('visibilitychange', arm);
    window.removeEventListener('pageshow', arm);
    window.removeEventListener('focus', arm);
    element.style.removeProperty('--viewport-shift');
  };
}
