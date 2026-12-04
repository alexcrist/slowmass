import { pageScroller, pageScrollTop } from '../../ui/page-frame';

// Pull-to-reload for the installed iPhone/iPad app, which has no browser
// reload control. It reads iOS's own top rubber band of the page scroller
// instead of taking over scrolling: every listener is passive and nothing
// calls preventDefault.

// Finger travel past the top that reloads on release.
export const PULL_THRESHOLD = 150;

export type PullGesture = {
  // Returns whether this touch could become a pull. `resume` is the progress
  // still on screen from a pull the finger catches on its way back, so the
  // indicator continues from there instead of restarting at zero.
  start(
    x: number,
    y: number,
    scrollY: number,
    blocked: boolean,
    resume?: number,
  ): boolean;
  // Returns progress from 0 to 1; 0 once the touch stops being a pull.
  move(x: number, y: number, scrollY: number): number;
  // Returns whether releasing now should reload.
  end(): boolean;
  cancel(): void;
};

export function pullGesture(threshold = PULL_THRESHOLD): PullGesture {
  // Armed: this touch may pull. Anchored: the page is at its top and finger
  // travel from the anchor counts. Scrolling into the page drops the anchor;
  // coming back to the top in the same touch sets a new one, so a pull can
  // begin, end, and begin again within one touch.
  let armed = false;
  let anchored = false;
  let originX = 0;
  let originY = 0;
  let distance = 0;
  let resumed = 0;
  return {
    start(x, y, scrollY, blocked, resume = 0) {
      armed = !blocked;
      anchored = armed && scrollY <= 0;
      originX = x;
      originY = y;
      resumed = anchored ? Math.min(1, Math.max(0, resume)) * threshold : 0;
      distance = resumed;
      return armed;
    },
    move(x, y, scrollY) {
      if (!armed) return 0;
      if (scrollY > 0) {
        anchored = false;
        distance = 0;
        return 0;
      }
      if (!anchored) {
        anchored = true;
        originX = x;
        originY = y;
        resumed = 0;
      }
      const down = y - originY;
      const across = Math.abs(x - originX);
      // A sideways swipe is not a pull; it ends this touch's pull for good.
      if (across > 24 && across > down) {
        armed = false;
        distance = 0;
        return 0;
      }
      distance = Math.max(0, resumed + down);
      return Math.min(1, distance / threshold);
    },
    end() {
      const reload = armed && anchored && distance >= threshold;
      armed = false;
      anchored = false;
      distance = 0;
      return reload;
    },
    cancel() {
      armed = false;
      anchored = false;
      distance = 0;
    },
  };
}

// Pulls never start over a modal dialog, a focused text field (the keyboard
// is up), a surface with its own drag handling, or an inner scroller that is
// not at its top. The page scroller itself is read by the gesture, which
// lets a touch that starts scrolled down become a pull at the top.
export function pullBlocked(target: EventTarget | null) {
  if (document.querySelector('dialog[open]')) return true;
  const focused = document.activeElement;
  if (
    focused instanceof HTMLElement &&
    (focused.isContentEditable ||
      (focused instanceof HTMLInputElement &&
        !['button', 'checkbox', 'radio', 'submit'].includes(focused.type)) ||
      focused instanceof HTMLTextAreaElement ||
      focused instanceof HTMLSelectElement)
  )
    return true;
  const page = pageScroller();
  for (
    let node = target instanceof Element ? target : null;
    node && node !== page && node !== document.documentElement;
    node = node.parentElement
  ) {
    if (node.scrollTop > 0) return true;
    if (getComputedStyle(node).touchAction === 'none') return true;
  }
  return false;
}

export function installedOnIos() {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

// What the gesture drives. While `busy` (a reload is under way) new touches
// are ignored.
export type PullIndicator = {
  shown(): number;
  busy(): boolean;
  follow(progress: number): void;
  release(reload: boolean): void;
};

// Binds the gesture to the window. Returns the cleanup.
export function watchPullToReload(indicator: PullIndicator) {
  const gesture = pullGesture();
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch || event.touches.length > 1) return cancel();
    indicator.follow(
      gesture.move(touch.clientX, touch.clientY, pageScrollTop()),
    );
  };
  const stop = () => {
    window.removeEventListener('touchmove', move);
    window.removeEventListener('touchend', end);
    window.removeEventListener('touchcancel', cancel);
  };
  const end = () => {
    stop();
    indicator.release(gesture.end());
  };
  const cancel = () => {
    stop();
    gesture.cancel();
    indicator.release(false);
  };
  const start = (event: TouchEvent) => {
    const touch = event.touches[0];
    // A touch that starts scrolled down can still become a pull once it
    // brings the page back to the top.
    if (event.touches.length !== 1 || !touch || indicator.busy()) return;
    if (
      !gesture.start(
        touch.clientX,
        touch.clientY,
        pageScrollTop(),
        pullBlocked(event.target),
        indicator.shown(),
      )
    )
      return;
    stop();
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', cancel, { passive: true });
  };
  window.addEventListener('touchstart', start, { passive: true });
  return () => {
    window.removeEventListener('touchstart', start);
    stop();
  };
}

// After a pull reloads the app, the new page keeps the spinner up until its
// screen has loaded: `loading` has stayed false for `quiet` ms (bridging the
// handoff between the session check and the screen's own load), at least
// `min` ms have passed, or `max` ms have passed regardless, so a slow or
// failed load never leaves it stuck. Returns the cleanup.
export function afterLoad(
  loading: () => boolean,
  done: () => void,
  { min = 400, max = 5000, quiet = 200, every = 100 } = {},
) {
  const started = Date.now();
  let quietSince: number | null = null;
  const timer = setInterval(() => {
    const now = Date.now();
    if (loading()) quietSince = null;
    else quietSince ??= now;
    if (
      now - started >= max ||
      (now - started >= min && quietSince !== null && now - quietSince >= quiet)
    ) {
      clearInterval(timer);
      done();
    }
  }, every);
  return () => clearInterval(timer);
}

// Marks a reload as started by a pull, recording when the spinner started,
// so the reloaded page continues the spin where it would be by then instead
// of restarting it. The mark is read once per page and expires quickly, so
// an unrelated later reload never shows it.
const RELOAD_MARK = 'slowmass:pull-to-reload';
const RELOAD_MARK_MS = 15_000;
let resumed: number | null | undefined;

export function markPullReload(spinStartedAt: number) {
  try {
    sessionStorage.setItem(RELOAD_MARK, String(spinStartedAt));
  } catch {
    // Storage unavailable: the reload still happens, without the spinner.
  }
}

// Returns when the spinner started on the page that reloaded, or null.
export function resumingPullReload() {
  if (resumed !== undefined) return resumed;
  try {
    const at = Number(sessionStorage.getItem(RELOAD_MARK));
    sessionStorage.removeItem(RELOAD_MARK);
    resumed = at > 0 && Date.now() - at < RELOAD_MARK_MS ? at : null;
  } catch {
    resumed = null;
  }
  return resumed;
}
