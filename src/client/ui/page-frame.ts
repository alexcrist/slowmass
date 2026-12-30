// The app frame: the one place that decides where the app sits on screen.
//
// The document never scrolls. The frame (`main.welcome`) is fixed to the
// screen and its page scroller (`[data-page-scroller]`) scrolls the content;
// the phone navigation sits below the scroller in normal flow. The stylesheet
// sets the frame's height, except while typing, when the frame ends at the
// keyboard. Nothing else positions itself against the viewport.
//
// On iPhones the navigation has been seen halfway up the screen just from
// opening the app, with no keyboard involved. The cause is unconfirmed; see
// the README before building on any explanation.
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

// Where the frame goes, or null for the stylesheet's position. A null height
// is the stylesheet's height.
export function frameGeometry(
  viewport: { offsetTop: number; height: number; scale: number },
  typing: boolean,
) {
  // A pinch zoom pans the visual viewport over the page; the frame keeps
  // the layout viewport's size rather than shrinking to the zoomed area.
  if (Math.abs(viewport.scale - 1) > 0.01) return null;
  return {
    top: Math.max(0, Math.round(viewport.offsetTop)),
    // Only a keyboard makes the visible part shorter than the screen, so
    // without a focused text field a reported height is never needed, and a
    // wrong one must not be able to shrink the app.
    height: typing ? Math.round(viewport.height) : null,
  };
}

// How often to read the viewport again. A wrong reading that iOS corrects
// without an event lasts at most this long.
const REREAD_MS = 1000;

// Keeps the frame on the visible part of the screen. Returns the cleanup.
export function followVisibleViewport(frame: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  let pending = 0;
  let lastHeight = viewport.height;
  function apply() {
    pending = 0;
    if (!viewport) return;
    const focused = document.activeElement;
    const typing = textField(focused);
    const geometry = frameGeometry(viewport, typing);
    const resized = viewport.height !== lastHeight;
    lastHeight = viewport.height;
    if (geometry) frame.style.setProperty('--frame-top', `${geometry.top}px`);
    else frame.style.removeProperty('--frame-top');
    if (geometry && geometry.height !== null)
      frame.style.setProperty('--frame-height', `${geometry.height}px`);
    else frame.style.removeProperty('--frame-height');
    // The keyboard shrinks the frame; keep the field being typed in visible
    // inside the scroller that now ends at the keyboard.
    if (geometry && resized && typing && frame.contains(focused))
      focused.scrollIntoView({ block: 'nearest' });
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(apply);
  }
  apply();
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('pageshow', schedule);
  const rereading = setInterval(schedule, REREAD_MS);
  return () => {
    cancelAnimationFrame(pending);
    clearInterval(rereading);
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    document.removeEventListener('visibilitychange', schedule);
    window.removeEventListener('pageshow', schedule);
    frame.style.removeProperty('--frame-top');
    frame.style.removeProperty('--frame-height');
  };
}
