// Push only. No fetch handler, private response cache, or offline content.
self.addEventListener('install', (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
);
// Match Activity identities, including each event answer and message, and
// new-photo alerts, which open the photo rather than Activity.
function validNotificationKey(key) {
  return (
    typeof key === 'string' &&
    /^(?:(?:request|follower|joined|likes|comment|post|thread_comment):[a-zA-Z0-9-]{1,64}|comment_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_message_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_response_like:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}\.[a-zA-Z0-9-]{1,64}|event_response:[a-f0-9-]{36}\.[a-zA-Z0-9-]{1,64}|event_message:[a-f0-9-]{36})$/.test(
      key,
    )
  );
}
// The in-app destination the server chose: the item itself, or Activity for
// follow requests. Only these same-origin hash routes are ever opened.
function validPath(path) {
  return (
    typeof path === 'string' &&
    /^#(?:notifications|(?:post|event)\/[a-zA-Z0-9-]{1,64}|profile\/[a-z0-9_]{3,30})$/.test(
      path,
    )
  );
}
self.addEventListener('push', (event) => {
  let data = {};
  try {
    const payload = event.data?.json();
    if (payload && typeof payload === 'object') data = payload;
  } catch {
    /* Still show an alert. */
  }
  const key = validNotificationKey(data.key) ? data.key : '';
  const version =
    Number.isSafeInteger(data.version) && data.version > 0 ? data.version : 0;
  const subscription =
    typeof data.subscriptionId === 'string' ? data.subscriptionId : '';
  // The server describes the activity; older payloads fall back to generic text.
  const text = (value, limit) =>
    typeof value === 'string' && value.trim() ? value.slice(0, limit) : '';
  event.waitUntil(
    self.registration
      .showNotification(text(data.title, 120) || 'slowmass', {
        body:
          text(data.body, 400) ||
          'You have new activity. Open slowmass to see it.',
        icon: '/icons/app-192.png',
        badge: '/icons/notification-badge-96.png',
        tag: `slowmass:${subscription}:${key}`,
        data: {
          key,
          version,
          path: validPath(data.path) ? data.path : '',
          // Open windows close only alerts shown before their unread read.
          shownAt: Date.now(),
        },
        renotify: false,
      })
      .then(() => announce().catch(() => {})),
  );
});
// Tell open windows an alert arrived so the badge, Activity and the tray
// catch up at once. The message carries no activity details.
async function announce() {
  const windows = await self.clients.matchAll({ type: 'window' });
  for (const client of windows)
    if (new URL(client.url).origin === self.location.origin)
      client.postMessage?.({ type: 'slowmass:push-received' });
}
// WindowClient does not expose display mode. Ask live pages with a short bound;
// older bundles can ignore the probe without delaying notification navigation.
function installedWindow(client) {
  if (!client.postMessage) return Promise.resolve(false);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (value) => {
      clearTimeout(timer);
      channel.port1.close();
      channel.port2.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), 200);
    channel.port1.onmessage = (event) =>
      finish(event.data?.standalone === true);
    try {
      client.postMessage({ type: 'slowmass:window-mode' }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { key, path: target } = event.notification.data ?? {};
  // Alerts from before destinations were sent open the photo or Activity.
  const path = validPath(target)
    ? `/${target}`
    : validNotificationKey(key) && key.startsWith('post:')
      ? `/#post/${key.slice(5)}`
      : '/#notifications';
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const candidates = await Promise.all(
        windows
          .filter(
            (client) => new URL(client.url).origin === self.location.origin,
          )
          .map(async (client) => ({
            client,
            installed: await installedWindow(client),
          })),
      );
      candidates.sort((a, b) => Number(b.installed) - Number(a.installed));
      for (const { client } of candidates) {
        try {
          const navigated = await client.navigate(url);
          if (navigated) {
            await navigated.focus();
            return;
          }
        } catch {
          /* A window may have closed since matchAll. Open a new one. */
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
