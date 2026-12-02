// Pull-to-reload for the installed iPhone/iPad app, which has no browser
// reload control. It reads iOS's own top rubber band instead of taking over
// scrolling: every listener is passive and nothing calls preventDefault.

// Finger travel past the top that reloads on release.
export const PULL_THRESHOLD = 96;

export type PullGesture = {
  // Returns whether this touch could become a pull.
  start(x: number, y: number, scrollY: number, blocked: boolean): boolean;
  // Returns progress from 0 to 1; 0 once the touch stops being a pull.
  move(x: number, y: number, scrollY: number): number;
  // Returns whether releasing now should reload.
  end(): boolean;
  cancel(): void;
};

export function pullGesture(threshold = PULL_THRESHOLD): PullGesture {
  let armed = false;
  let originX = 0;
  let originY = 0;
  let distance = 0;
  return {
    start(x, y, scrollY, blocked) {
      armed = !blocked && scrollY <= 0;
      originX = x;
      originY = y;
      distance = 0;
      return armed;
    },
    move(x, y, scrollY) {
      if (!armed) return 0;
      const down = y - originY;
      const across = Math.abs(x - originX);
      // Scrolling into the page, or a sideways swipe, ends the pull.
      if (scrollY > 0 || (across > 24 && across > down)) {
        armed = false;
        distance = 0;
        return 0;
      }
      distance = Math.max(0, down);
      return Math.min(1, distance / threshold);
    },
    end() {
      const reload = armed && distance >= threshold;
      armed = false;
      distance = 0;
      return reload;
    },
    cancel() {
      armed = false;
      distance = 0;
    },
  };
}

// Pulls never start over a modal dialog, a focused text field (the keyboard
// is up), a surface with its own drag handling, or an inner scroller that is
// not at its top.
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
  for (
    let node = target instanceof Element ? target : null;
    node && node !== document.documentElement;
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

// Binds the gesture to the window; `progress` drives the indicator and
// `reload` runs once on a completed pull. Returns the cleanup.
export function watchPullToReload(
  progress: (value: number) => void,
  reload: () => void,
) {
  const gesture = pullGesture();
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch || event.touches.length > 1) return cancel();
    progress(gesture.move(touch.clientX, touch.clientY, window.scrollY));
  };
  const stop = () => {
    window.removeEventListener('touchmove', move);
    window.removeEventListener('touchend', end);
    window.removeEventListener('touchcancel', cancel);
  };
  const end = () => {
    stop();
    if (gesture.end()) reload();
    else progress(0);
  };
  const cancel = () => {
    stop();
    gesture.cancel();
    progress(0);
  };
  const start = (event: TouchEvent) => {
    const touch = event.touches[0];
    // Cheap check first: only touches that begin at the top are considered.
    if (event.touches.length !== 1 || !touch || window.scrollY > 0) return;
    if (
      !gesture.start(
        touch.clientX,
        touch.clientY,
        window.scrollY,
        pullBlocked(event.target),
      )
    )
      return;
    // Follow the finger only while a pull is possible.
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
