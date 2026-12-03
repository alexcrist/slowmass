import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  afterLoad,
  installedOnIos,
  markPullReload,
  resumingPullReload,
  watchPullToReload,
} from './pull-to-reload';

// One whole turn, so a completed pull leaves the arrow at 12 o'clock and the
// spinner continues from that pose. It eases in and out along the pull:
// slow at first, fastest midway, slowing as it reaches the top.
function windUp(progress: number) {
  const eased =
    progress < 0.5 ? 4 * progress ** 3 : 1 - (2 - 2 * progress) ** 3 / 2;
  return eased * 360;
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

// The installed iPhone/iPad app has no reload control, so pulling down from
// the top reloads the whole app, picking up a new version too. On release the
// arrow becomes a spinner that stays up through the reload until the new
// page's screen has loaded, while the header is held down below it. Android's installed app keeps Chrome's own
// pull-to-refresh, and browser tabs keep their reload button, so neither
// shows this.
export function PullToReload() {
  const indicator = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(() =>
    installedOnIos() && resumingPullReload() ? 'refreshing' : 'idle',
  );
  const busy = useRef(phase !== 'idle');
  const shown = useRef(0);
  const reloadHere = useRef(false);

  // Styled directly so following the finger never re-renders the app.
  function draw(progress: number) {
    shown.current = progress;
    const element = indicator.current;
    if (!element) return;
    const gap = Math.max(0, -window.scrollY);
    element.style.setProperty(
      '--pull-drop',
      `${Math.min(0, gap - REST_GAP)}px`,
    );
    element.style.opacity = String(Math.min(1, progress * 1.5));
    element.style.setProperty('--pull-turn', `${windUp(progress)}deg`);
    element.toggleAttribute('data-ready', progress >= 1);
  }

  useEffect(() => {
    if (!installedOnIos()) return;
    let frame = 0;
    const stopReturn = () => cancelAnimationFrame(frame);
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
    const stop = watchPullToReload({
      shown: () => shown.current,
      busy: () => busy.current,
      follow(progress) {
        stopReturn();
        draw(progress);
      },
      release(reload) {
        stopReturn();
        if (!reload) return returnToRest();
        draw(1);
        busy.current = true;
        reloadHere.current = true;
        setPhase('refreshing');
      },
    });
    return () => {
      stopReturn();
      stop();
    };
  }, []);

  // Before paint, so a reloaded page never shows its header under the
  // spinner first.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute(
      'data-pull-refreshing',
      phase === 'refreshing',
    );
  }, [phase]);

  useEffect(() => {
    busy.current = phase !== 'idle';
    if (phase === 'refreshing' && reloadHere.current) {
      const timer = setTimeout(() => {
        markPullReload();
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
