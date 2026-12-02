import { useEffect, useRef, useState } from 'react';
import { installedOnIos, watchPullToReload } from './pull-to-reload';

// The installed iPhone/iPad app has no reload control, so pulling down from
// the top reloads the whole app, picking up a new version too. Android's
// installed app keeps Chrome's own pull-to-refresh, and browser tabs keep
// their reload button, so neither shows this.
export function PullToReload() {
  const indicator = useRef<HTMLDivElement>(null);
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    if (!installedOnIos()) return;
    return watchPullToReload(
      (progress) => {
        // Styled directly so following the finger never re-renders the app.
        const element = indicator.current;
        if (!element) return;
        element.style.opacity = String(progress);
        element.style.setProperty('--pull-turn', `${progress * 270}deg`);
        element.toggleAttribute('data-ready', progress >= 1);
      },
      () => {
        setReloading(true);
        location.reload();
      },
    );
  }, []);
  return (
    <div
      ref={indicator}
      className="pull-to-reload"
      data-reloading={reloading || undefined}
      role="status"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v4.5h-4.5" />
      </svg>
      {reloading && <span className="visually-hidden">Reloading…</span>}
    </div>
  );
}
