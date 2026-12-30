import { useEffect, useState } from 'react';
import { api } from '../../api';

const noChange = () => {};

// Opening Activity reads everything in it, scrolled to or not, up to the
// version its newest page reported (null when nothing is unread). Rereading
// that page after new activity reports a newer version and reads that too.
// The badge refresh that follows closes this device's alerts.
export function useReadActivity(
  through: number | null,
  onChange: () => void = noChange,
) {
  const [failed, setFailed] = useState<number | null>(null);
  useEffect(() => {
    if (through === null) return;
    let disposed = false;
    let sending = false;
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    let retryDelay = 1000;
    async function send() {
      clearTimeout(timer);
      if (disposed || sending || done) return;
      if (document.visibilityState === 'hidden') return;
      sending = true;
      try {
        // Leaving Activity does not cancel this: it has already been opened.
        await api('/api/notifications/read', {
          method: 'POST',
          body: JSON.stringify({ through }),
          timeoutMs: 15_000,
        });
        done = true;
        onChange();
        if (!disposed) setFailed(null);
      } catch {
        if (disposed) return;
        setFailed(through);
        timer = setTimeout(() => void send(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      } finally {
        sending = false;
      }
    }
    const resume = () => void send();
    resume();
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [through, onChange]);
  return failed !== null && failed === through
    ? 'Could not save read status. Retrying…'
    : '';
}
