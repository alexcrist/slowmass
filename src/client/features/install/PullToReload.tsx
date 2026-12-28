import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pageScrollTop, scrollPageTo } from '../../ui/page-frame';
import {
  afterLoad,
  installedOnIos,
  markPullReload,
  resumingPullReload,
  watchPullToReload,
} from './pull-to-reload';

// A turn and a half at a steady rate over the pull, starting from 6
// o'clock so a completed pull leaves the arrow at 12 o'clock, the pose the
// spinner starts from.
function windUp(progress: number) {
  return -180 + progress * 540;
}
// How long the arrow visibly turns into a spinner before the page reloads.
const MORPH_MS = 400;
const RETURN_MS = 220;
const LEAVE_MS = 250;
// How far iOS's rubber band must open before the indicator, resting above
// the header, has room; until then it rides down in the gap, so it never
// overlaps the header's wordmark or icons.
const REST_GAP = 38;

type Phase = 'idle' | 'refreshing' | 'leaving';

const FEED_REFRESH = 'slowmass:refresh-feed';

export function refreshFeed() {
  window.dispatchEvent(new Event(FEED_REFRESH));
}

// Reselecting Feed and releasing an installed iOS pull share the spinner,
// reload and recovery sequence. Only iOS needs the custom touch gesture.
export function PullToReload() {
  const indicator = useRef<HTMLDivElement>(null);
  // On a page reloaded by a pull, how long the spinner has already run.
  const [resumedSpin] = useState(() => {
    const at = resumingPullReload();
    return at === null ? null : Math.max(0, Date.now() - at);
  });
  const [phase, setPhase] = useState<Phase>(
    resumedSpin === null ? 'idle' : 'refreshing',
  );
  const spinStartedAt = useRef(0);
  const busy = useRef(phase !== 'idle');
  const shown = useRef(0);
  const reloadHere = useRef<string | null>(null);

  // Styled directly so following the finger never re-renders the app.
  function draw(progress: number) {
    shown.current = progress;
    const element = indicator.current;
    if (!element) return;
    const gap = Math.max(0, -pageScrollTop());
    element.style.setProperty(
      '--pull-drop',
      `${Math.min(0, gap - REST_GAP)}px`,
    );
    element.style.opacity = String(Math.min(1, progress * 3));
    element.style.setProperty('--pull-turn', `${windUp(progress)}deg`);
    element.toggleAttribute('data-ready', progress >= 1);
  }

  useEffect(() => {
    let frame = 0;
    const stopReturn = () => {
      if (frame) cancelAnimationFrame(frame);
    };
    // A short pull eases back rather than vanishing, and a finger that
    // catches it on the way resumes from what is still shown.
    const returnToRest = () => {
      const from = shown.current;
      const started = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - started) / RETURN_MS);
        draw(from * (1 - t) ** 2);
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    function release(reload: boolean) {
      stopReturn();
      if (!reload) return returnToRest();
      draw(1);
      busy.current = true;
      reloadHere.current = location.href;
      spinStartedAt.current = Date.now();
      setPhase('refreshing');
    }
    function refresh() {
      if (busy.current) return;
      stopReturn();
      busy.current = true;
      const from = pageScrollTop();
      if (
        from <= 0 ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        scrollPageTo(0);
        return release(true);
      }
      const url = location.href;
      const started = performance.now();
      const step = (now: number) => {
        if (location.href !== url) {
          busy.current = false;
          draw(0);
          return;
        }
        const t = Math.min(1, Math.max(0, (now - started) / 250));
        scrollPageTo(from * (1 - t) ** 3);
        if (t < 1) frame = requestAnimationFrame(step);
        else release(true);
      };
      frame = requestAnimationFrame(step);
    }
    const stop = installedOnIos()
      ? watchPullToReload({
          shown: () => shown.current,
          busy: () => busy.current,
          follow(progress) {
            stopReturn();
            draw(progress);
          },
          release,
        })
      : undefined;
    window.addEventListener(FEED_REFRESH, refresh);
    return () => {
      window.removeEventListener(FEED_REFRESH, refresh);
      stopReturn();
      stop?.();
    };
  }, []);

  // Before paint, so a reloaded page never shows its header under the
  // spinner first.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute(
      'data-pull-refreshing',
      phase === 'refreshing',
    );
    if (phase === 'idle')
      indicator.current?.style.removeProperty('--pull-spin-elapsed');
  }, [phase]);

  // A reloaded page picks the spin up where the previous page's would be.
  useLayoutEffect(() => {
    if (resumedSpin !== null)
      indicator.current?.style.setProperty(
        '--pull-spin-elapsed',
        `${resumedSpin}ms`,
      );
  }, [resumedSpin]);

  useEffect(() => {
    busy.current = phase !== 'idle';
    if (phase === 'refreshing' && reloadHere.current) {
      const timer = setTimeout(() => {
        if (location.href !== reloadHere.current) {
          reloadHere.current = null;
          setPhase('leaving');
          return;
        }
        markPullReload(spinStartedAt.current);
        location.reload();
      }, MORPH_MS);
      return () => clearTimeout(timer);
    }
    if (phase === 'refreshing')
      return afterLoad(
        () =>
          !document.documentElement.dataset.appStarted ||
          document.querySelector('.loading-status, [data-startup-status]') !==
            null,
        () => setPhase('leaving'),
      );
    if (phase === 'leaving') {
      const timer = setTimeout(() => {
        draw(0);
        setPhase('idle');
      }, LEAVE_MS);
      return () => clearTimeout(timer);
    }
  }, [phase]);

  return (
    <div
      ref={indicator}
      className="pull-to-reload"
      data-refreshing={phase === 'refreshing' || undefined}
      data-leaving={phase === 'leaving' || undefined}
      role="status"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M17.66 6.34A8 8 0 1 1 12 4" />
        <path className="pull-to-reload-arrowhead" d="M11 1l3 3-3 3" />
      </svg>
      {phase === 'refreshing' && (
        <span className="visually-hidden">Reloading…</span>
      )}
    </div>
  );
}
