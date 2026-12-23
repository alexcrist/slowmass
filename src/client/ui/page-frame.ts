// The app frame: the one place that decides where the app sits on screen.
//
// The document never scrolls. The frame (`main.welcome`) is fixed to the
// part of the layout the visual viewport shows, and its page scroller
// (`[data-page-scroller]`) scrolls the content; the phone navigation sits
// below the scroller in normal flow. Because nothing scrolls the document,
// any visual-viewport offset is iOS's own (an open keyboard, or iOS 26
// leaving the offset stuck after the keyboard closes or after the app opens
// from the background), so following it is always correct: there are no
// heuristics to tune and nothing else positions itself against the viewport.
//
// Everything that reads or moves the page's scroll position goes through
// this module.

const SCROLLER = '[data-page-scroller]';

export function pageScroller() {
  return document.querySelector<HTMLElement>(SCROLLER);
}

export function pageScrollTop() {
  const scroller = pageScroller();
  return scroller ? scroller.scrollTop : window.scrollY;
}

export function scrollPageTo(top: number) {
  const scroller = pageScroller();
  if (scroller) scroller.scrollTo({ top, behavior: 'instant' });
  else window.scrollTo({ top, behavior: 'instant' });
}

// Holds the page still behind a modal dialog. Returns the release.
export function lockPageScroll() {
  const style = (pageScroller() ?? document.body)?.style;
  if (!style) return () => {};
  const overflow = style.overflow;
  style.overflow = 'hidden';
  return () => {
    style.overflow = overflow;
  };
}

// The scroller's content, whose size changes as lists and photos load.
export function pageContent() {
  const scroller = pageScroller();
  return scroller ? [...scroller.children] : [document.body];
}

// The part of the screen the page scroller shows, in client coordinates.
export function visiblePageArea() {
  const scroller = pageScroller();
  if (scroller) {
    const { top, bottom } = scroller.getBoundingClientRect();
    return { top, bottom };
  }
  return { top: 0, bottom: window.innerHeight };
}

function textField(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    (element.isContentEditable ||
      element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement &&
        !['button', 'checkbox', 'radio', 'submit', 'file', 'range'].includes(
          element.type,
        )))
  );
}

export function frameGeometry(viewport: {
  offsetTop: number;
  height: number;
  scale: number;
}) {
  // A pinch zoom pans the visual viewport over the page; the frame keeps
  // the layout viewport's size rather than shrinking to the zoomed area.
  if (Math.abs(viewport.scale - 1) > 0.01) return null;
  return {
    top: Math.max(0, Math.round(viewport.offsetTop)),
    height: Math.round(viewport.height),
  };
}

// How long iOS may still be moving the viewport after the app returns.
const RETURN_SETTLE_MS = 500;

// Keeps the frame on the visible part of the screen. Returns the cleanup.
export function followVisibleViewport(frame: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  let pending = 0;
  let settling: ReturnType<typeof setTimeout> | undefined;
  function apply() {
    pending = 0;
    if (!viewport) return;
    const geometry = frameGeometry(viewport);
    if (!geometry) {
      frame.style.removeProperty('--frame-top');
      frame.style.removeProperty('--frame-height');
      return;
    }
    const height = `${geometry.height}px`;
    const resized = frame.style.getPropertyValue('--frame-height') !== height;
    frame.style.setProperty('--frame-top', `${geometry.top}px`);
    frame.style.setProperty('--frame-height', height);
    // The keyboard shrinks the frame; keep the field being typed in visible
    // inside the scroller that now ends at the keyboard.
    const focused = document.activeElement;
    if (resized && textField(focused) && frame.contains(focused))
      focused.scrollIntoView({ block: 'nearest' });
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(apply);
  }
  // Returning from the background (opening a notification, the app
  // switcher) can change the viewport without an event the page sees. The
  // first reading may be one iOS is about to correct, so read again after.
  function returned() {
    schedule();
    clearTimeout(settling);
    settling = setTimeout(schedule, RETURN_SETTLE_MS);
  }
  apply();
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  document.addEventListener('visibilitychange', returned);
  window.addEventListener('pageshow', returned);
  return () => {
    cancelAnimationFrame(pending);
    clearTimeout(settling);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    document.removeEventListener('visibilitychange', returned);
    window.removeEventListener('pageshow', returned);
    frame.style.removeProperty('--frame-top');
    frame.style.removeProperty('--frame-height');
  };
}
