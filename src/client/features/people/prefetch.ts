import { prefetch } from '../../api';
import { remembered } from '../../api/memory';
import {
  eventListPath,
  eventPath,
  preloadEventScreen,
  preloadEventsScreen,
} from '../events';
import { activityPagePath, preloadActivityScreen } from '../notifications';
import { postListPath, postPath } from '../posts';
import { profilePath } from './paths';

const eventLinkToken = /^[a-zA-Z0-9]{48}$/;

// A list's first page, unless returning to it rereads several pages at once,
// which is a different request.
function prefetchList(path: string) {
  if ((remembered<unknown[]>(`list:${path}`)?.length ?? 0) > 1) return;
  prefetch(path);
}

// Starts the reads (and any not-yet-downloaded screen code) for an in-app
// route, so they are underway before the tap finishes navigating.
export function prefetchRoute(route: string, ownHandle: string) {
  const [page, param = '', view = ''] = route.split('/');
  const decoded = (() => {
    try {
      return decodeURIComponent(param);
    } catch {
      return '';
    }
  })();
  switch (page) {
    case 'feed':
      prefetchList(postListPath(null, ''));
      return;
    case 'profile': {
      const handle = (decoded || ownHandle).toLowerCase();
      prefetch(profilePath(handle));
      if (!view) prefetchList(postListPath(handle, ''));
      return;
    }
    case 'post':
      if (decoded) prefetch(postPath(decoded));
      return;
    case 'events':
      preloadEventsScreen();
      prefetchList(eventListPath(decoded === 'past' ? 'past' : 'upcoming', ''));
      return;
    case 'event':
      preloadEventScreen();
      if (decoded && !view && !eventLinkToken.test(decoded))
        prefetch(eventPath(decoded));
      return;
    case 'notifications':
      preloadActivityScreen();
      prefetchList(activityPagePath(''));
      return;
  }
}

// Watches in-app link presses. Touches wait briefly and are dropped if the
// finger moves or the browser takes the touch for scrolling, so scrolling a
// feed of links does not start reads.
export function watchLinkPresses(
  current: () => string,
  start: (route: string) => void,
) {
  let pending: {
    timer: ReturnType<typeof setTimeout>;
    route: string;
    x: number;
    y: number;
  } | null = null;
  const cancel = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  };
  const fire = () => {
    const route = pending?.route;
    cancel();
    if (route && route !== current()) start(route);
  };
  const down = (event: PointerEvent) => {
    cancel();
    if (!event.isPrimary || event.button !== 0) return;
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href^="#"]')
        : null;
    const route = link?.getAttribute('href')?.slice(1);
    if (!route || route === current()) return;
    if (event.pointerType === 'mouse') return start(route);
    pending = {
      timer: setTimeout(fire, 50),
      route,
      x: event.clientX,
      y: event.clientY,
    };
  };
  const move = (event: PointerEvent) => {
    if (
      pending &&
      Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 10
    )
      cancel();
  };
  // A quick tap lifts before the delay; start then, ahead of its click.
  const up = () => {
    if (pending) fire();
  };
  document.addEventListener('pointerdown', down, { passive: true });
  document.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerup', up, { passive: true });
  document.addEventListener('pointercancel', cancel, { passive: true });
  return () => {
    cancel();
    document.removeEventListener('pointerdown', down);
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cancel);
  };
}
