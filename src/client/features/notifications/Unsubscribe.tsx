import { useEffect, useRef, useState } from 'react';
import { api, jsonRequest } from '../../api';
import {
  isNotificationCategory,
  notificationCategoryLabel,
} from '../../../shared/notification-categories';

type State = 'busy' | 'unsubscribed' | 'resubscribed' | 'failed';

// Opened from an email's unsubscribe link, signed in or not. The page
// unsubscribes as soon as it opens in a browser, offering Undo. Mail scanners
// that only fetch the link never run this script, so they change nothing; a
// scanner that does run it is undone by the same button.
export function Unsubscribe({ token }: { token: string }) {
  const category = token.split('.')[1];
  const label = isNotificationCategory(category)
    ? notificationCategoryLabel(category).toLowerCase()
    : 'this kind of activity';
  const [state, setState] = useState<State>('busy');
  const [subscribe, setSubscribe] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  async function save(next: boolean) {
    if (running.current) return;
    running.current = true;
    setSubscribe(next);
    setState('busy');
    setError('');
    try {
      await api(
        '/api/unsubscribe',
        jsonRequest('POST', { token, subscribe: next }),
      );
      setState(next ? 'resubscribed' : 'unsubscribed');
    } catch (error) {
      setState('failed');
      setError(
        error instanceof Error ? error.message : 'Something went wrong.',
      );
    } finally {
      running.current = false;
    }
  }
  const started = useRef(false);
  useEffect(() => {
    // Development's double effect must not post twice.
    if (started.current) return;
    started.current = true;
    void save(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const heading = {
    busy: subscribe ? 'Resubscribing…' : 'Unsubscribing…',
    unsubscribed: 'Unsubscribed',
    resubscribed: 'Resubscribed',
    failed: subscribe ? 'Couldn’t resubscribe' : 'Couldn’t unsubscribe',
  }[state];
  return (
    <main className="welcome guest-shell">
      <header className="masthead">
        <a className="site-name" href="/" aria-label="slowmass home">
          slowmass
        </a>
      </header>
      <section className="account-section" aria-labelledby="unsubscribe">
        <h1 id="unsubscribe">{heading}</h1>
        {state === 'unsubscribed' && (
          <>
            <p role="status">
              You won’t get emails about {label}. Other emails, push alerts, and
              Activity are unchanged.
            </p>
            <button type="button" onClick={() => void save(true)}>
              Undo
            </button>
          </>
        )}
        {state === 'resubscribed' && (
          <>
            <p role="status">You’ll keep getting emails about {label}.</p>
            <button type="button" onClick={() => void save(false)}>
              Unsubscribe
            </button>
          </>
        )}
        {state === 'failed' && (
          <>
            <p role="alert">{error}</p>
            <button
              type="button"
              className="primary-button"
              onClick={() => void save(subscribe)}
            >
              Try again
            </button>
          </>
        )}
        <p>
          <a href="/#notification-settings">Notification settings</a>
        </p>
      </section>
    </main>
  );
}
