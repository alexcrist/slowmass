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
const textField = `textarea, [contenteditable]:not([contenteditable='false']),
  input:not([type='button'], [type='checkbox'], [type='color'], [type='file'],
  [type='hidden'], [type='image'], [type='radio'], [type='range'],
  [type='reset'], [type='submit'])`;

// Keeps the phone bar on the visible bottom edge; the desktop sidebar is
// full-height and never shifted. The shift applies only after a text field
// loses focus (the keyboard closing), until the viewport is whole again, so
// ordinary scrolling and overscroll never move the bar.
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
  function blurred(event: Event) {
    const target = event.target as Element | null;
    if (media.matches && target?.matches?.(textField)) {
      afterKeyboard = true;
      schedule();
    }
  }
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  document.addEventListener('focusout', blurred, true);
  media.addEventListener('change', schedule);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    window.removeEventListener('scroll', schedule);
    document.removeEventListener('focusout', blurred, true);
    media.removeEventListener('change', schedule);
    element.style.removeProperty('--viewport-shift');
  };
}
