import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  testRuntime,
  seedProfilePhotos,
  type SentEmail,
} from './support/runtime';
import { cleanupAccounts } from '../src/server/features/account';
import {
  cleanupEvents,
  deleteEvent,
  saveMessagePhoto,
} from '../src/server/features/events';
import {
  describeNotification,
  notificationText,
} from '../src/server/features/notifications';
import type { Env } from '../src/server/env';
import { invitationTokenHash } from '../src/server/membership';
import {
  fontPairings,
  originalAppearance,
  type EventAppearance,
} from '../src/shared/event-appearance';

let runtime: Awaited<ReturnType<typeof testRuntime>>;
let sent: SentEmail[];
// 0 makes the simulated SES boundary fail without a response.
let mailStatus: number;
let ip = 0;
const day = 86400000;
beforeAll(async () => {
  runtime = await testRuntime(false, false, async (email) => {
    if (!mailStatus) throw new Error('Synthetic SES timeout');
    sent.push(email);
    return { status: mailStatus, body: '{"MessageId":"synthetic"}' };
  });
});
afterAll(async () => {
  await runtime.worker.dispose();
});
beforeEach(async () => {
  sent = [];
  mailStatus = 200;
  await runtime.reset();
  for (const id of ['alice', 'bob', 'carol', 'david'])
    await runtime.request(id, '/api/people/self', 'PUT', {
      handle: id,
      displayName: id[0].toUpperCase() + id.slice(1),
      bio: '',
    });
  await seedProfilePhotos(runtime.db);
  // David finished his name but not his photo, like a member mid-setup.
  await runtime.db.batch([
    runtime.db.prepare('DELETE FROM follow'),
    runtime.db.prepare("DELETE FROM avatar WHERE user_id='david'"),
  ]);
});

async function connect(follower: string, target: string) {
  await runtime.db
    .prepare(
      "INSERT INTO follow(follower_id,target_id,status,created_at) VALUES (?,?,'accepted',?) ON CONFLICT DO UPDATE SET status='accepted'",
    )
    .bind(follower, target, Date.now())
    .run();
}
function details(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Dinner',
    description: 'Bring a dish',
    location: '1 Main St',
    startsAt: Date.now() + day,
    endsAt: null,
    timeZone: 'America/Los_Angeles',
    ...overrides,
  };
}
async function draft(actor = 'alice', input = details()) {
  const id = crypto.randomUUID();
  const response = await runtime.request(actor, '/api/events', 'POST', {
    id,
    ...input,
  });
  return { id, response };
}
// Photo processing has its own test; most tests publish the draft directly.
async function publish(id: string) {
  await runtime.db
    .prepare(
      "UPDATE event SET state='published',object_key='events/'||id||'.webp',thumbnail_key='events/'||id||'-thumb.webp',width=4,height=3 WHERE id=?",
    )
    .bind(id)
    .run();
}
// The event's one URL, from the event view of anyone who can see it.
async function link(id: string, actor = 'alice') {
  const response = await runtime.request(actor, `/api/events/${id}`);
  if (response.status !== 200) return null;
  const { event } = (await response.json()) as {
    event: { url: string | null };
  };
  if (!event.url) return null;
  return { url: event.url, token: new URL(event.url).pathname.split('/')[2] };
}
async function linkVersion(id: string) {
  return runtime.db
    .prepare('SELECT link_id FROM event WHERE id=?')
    .bind(id)
    .first<string>('link_id');
}
// Only restore quarantine gives an event a new link version; simulate one with
// a working credential but, as after quarantine, no recoverable URL.
async function newLinkVersion(id: string) {
  const token = crypto.randomUUID().replaceAll('-', '').padEnd(48, 'q');
  const version = crypto.randomUUID();
  await runtime.db
    .prepare(
      'UPDATE event SET link_id=?,link_hash=?,link_encrypted=NULL WHERE id=?',
    )
    .bind(version, await invitationTokenHash(token), id)
    .run();
  return { version, token };
}
async function event(input = details()) {
  const { id } = await draft('alice', input);
  await publish(id);
  const { token, url } = (await link(id))!;
  return { id, token, url };
}
async function open(actor: string, token: string) {
  return runtime.request(actor, '/api/events/open', 'POST', { token });
}
// Answering through a link first opens it, as the app does.
async function respond(
  actor: string,
  id: string,
  status: string,
  token?: string,
) {
  if (token) await open(actor, token);
  return runtime.request(actor, `/api/events/${id}/response`, 'POST', {
    status,
  });
}
async function check(token: string) {
  return (
    (await (
      await runtime.request(null, '/api/event-link', 'POST', { token })
    ).json()) as { event: { id: string; open: boolean } | null }
  ).event;
}
type Activity = {
  key: string;
  kind: string;
  version: number;
  unread: boolean;
  eventId: string | null;
  eventTitle: string | null;
  response: string | null;
  messageKind: string | null;
  handle: string | null;
  displayName: string | null;
  body: string | null;
};
async function activity(actor: string, events = true) {
  const response = await runtime.request(
    actor,
    `/api/notifications?includeJoined=1${events ? '&includeEvents=1' : ''}`,
  );
  return ((await response.json()) as { items: Activity[] }).items;
}
async function unread(actor: string, events = true) {
  return (
    (await (
      await runtime.request(
        actor,
        `/api/notifications/unread-count?includeJoined=1${events ? '&includeEvents=1' : ''}`,
      )
    ).json()) as { count: number }
  ).count;
}
async function message(actor: string, id: string, body: string) {
  const messageId = crypto.randomUUID();
  const response = await runtime.request(
    actor,
    `/api/events/${id}/messages`,
    'POST',
    { id: messageId, body },
  );
  return { messageId, response };
}

it('saves appearance separately, exposes only curated IDs in previews, and rejects stale co-host edits', async () => {
  const { id, token } = await event();
  const appearance = {
    theme: 'disco',
    fontPairing: 'classic',
  } satisfies EventAppearance;
  const other = {
    theme: 'pool',
    fontPairing: 'bungee-shade',
  } satisfies EventAppearance;
  const save = (next: EventAppearance, expected = originalAppearance) =>
    runtime.request('alice', `/api/events/${id}/appearance`, 'PATCH', {
      appearance: next,
      expected,
    });
  await respond('bob', id, 'going', token);
  const before = await Promise.all(
    ['activity_source', 'push_delivery', 'event_message'].map(
      async (table) =>
        (await runtime.db.prepare(`SELECT * FROM ${table} ORDER BY 1,2`).all())
          .results,
    ),
  );
  const results = await Promise.all([save(appearance), save(other)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = results[0].status === 200 ? appearance : other;
  expect((await save(winner)).status).toBe(200);
  // A details edit by an older client must preserve the new appearance.
  expect(
    (
      await runtime.request(
        'alice',
        `/api/events/${id}`,
        'PATCH',
        details({ title: 'Updated dinner' }),
      )
    ).status,
  ).toBe(200);
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { title: 'Updated dinner', appearance: winner } });
  expect(await check(token)).toEqual({
    id,
    open: true,
    preview: {
      title: 'Updated dinner',
      date: expect.any(String),
      width: 4,
      height: 3,
      appearance: winner,
    },
  });
  expect(
    await Promise.all(
      ['activity_source', 'push_delivery', 'event_message'].map(
        async (table) =>
          (
            await runtime.db
              .prepare(`SELECT * FROM ${table} ORDER BY 1,2`)
              .all()
          ).results,
      ),
    ),
  ).toEqual(before);
  // A later edit cannot be rolled back by retrying the first operation.
  expect((await save(originalAppearance, winner)).status).toBe(200);
  expect((await save(other, winner)).status).toBe(409);
});

it('persists every current font on creation, in event reads and signed-out previews', async () => {
  for (const fontPairing of fontPairings) {
    const appearance = { theme: 'pool', fontPairing };
    const input = { id: crypto.randomUUID(), ...details(), appearance };
    const create = () => runtime.request('alice', '/api/events', 'POST', input);
    expect((await create()).status).toBe(200);
    expect((await create()).status).toBe(200);
    await publish(input.id);
    expect(
      await (await runtime.request('alice', `/api/events/${input.id}`)).json(),
    ).toMatchObject({ event: { appearance } });
    const credential = await link(input.id);
    expect(await check(credential!.token)).toMatchObject({
      preview: { appearance },
    });
  }
});

it('resolves retired saved fonts consistently for reads, previews and conditional saves', async () => {
  const { id, token } = await event();
  for (const [legacy, current] of [
    ['original', 'original'],
    ['handwritten', 'handwritten'],
    ['classic', 'classic'],
    ['poster', 'bungee-shade'],
    ['rounded', 'fascinate-inline'],
    ['geometric', 'monoton'],
  ]) {
    // Replays an appearance write by the previous Worker, including after a
    // new-Worker save. Its trigger must let the legacy selection take effect.
    await runtime.db
      .prepare("UPDATE event SET color_theme='wine',font_pairing=? WHERE id=?")
      .bind(legacy, id)
      .run();
    const expected = { theme: 'disco', fontPairing: current };
    expect(
      await (await runtime.request('alice', `/api/events/${id}`)).json(),
    ).toMatchObject({ event: { appearance: expected } });
    expect(await check(token)).toMatchObject({
      preview: { appearance: expected },
    });
    const appearance = { theme: 'disco', fontPairing: 'rubik-wet-paint' };
    const save = () =>
      runtime.request('alice', `/api/events/${id}/appearance`, 'PATCH', {
        appearance,
        expected,
      });
    expect((await save()).status).toBe(200);
    expect((await save()).status).toBe(200);
    expect(await check(token)).toMatchObject({ preview: { appearance } });
    expect(
      (
        await runtime.request(
          'alice',
          `/api/events/${id}/appearance`,
          'PATCH',
          {
            appearance: { theme: 'pool', fontPairing: 'monoton' },
            expected,
          },
        )
      ).status,
    ).toBe(409);
  }
});

it('maps retired color themes to current themes, and lets a rollback Worker’s edit take effect', async () => {
  const { id, token } = await event();
  for (const [legacy, current] of [
    ['original', 'original'],
    ['pool', 'pool'],
    ['lilac', 'pool'],
    ['citrus', 'golden-hour'],
    ['cherry', 'golden-hour'],
    ['candlelight', 'golden-hour'],
    ['after-hours', 'disco'],
    ['wine', 'disco'],
    ['evergreen', 'starlight'],
  ]) {
    // The current Worker saved a theme; the previous Worker then edits.
    await runtime.db
      .prepare("UPDATE event SET theme='starlight' WHERE id=?")
      .bind(id)
      .run();
    await runtime.db
      .prepare('UPDATE event SET color_theme=? WHERE id=?')
      .bind(legacy, id)
      .run();
    const expected = { theme: current, fontPairing: 'original' };
    expect(
      await (await runtime.request('alice', `/api/events/${id}`)).json(),
    ).toMatchObject({ event: { appearance: expected } });
    expect(await check(token)).toMatchObject({
      preview: { appearance: expected },
    });
    const save = runtime.request(
      'alice',
      `/api/events/${id}/appearance`,
      'PATCH',
      {
        appearance: { theme: 'disco', fontPairing: 'original' },
        expected,
      },
    );
    expect((await save).status).toBe(200);
  }
});

it('allows only current unblocked hosts to change appearance, including accepted co-hosts', async () => {
  const { id, token } = await event();
  const appearance = {
    theme: 'starlight',
    fontPairing: 'fascinate-inline',
  } satisfies EventAppearance;
  const save = (actor: string | null) =>
    runtime.request(actor, `/api/events/${id}/appearance`, 'PATCH', {
      appearance,
      expected: originalAppearance,
    });
  expect((await save(null)).status).toBe(401);
  expect((await save('carol')).status).toBe(409);
  await open('bob', token);
  expect((await save('bob')).status).toBe(409);
  await respond('bob', id, 'going');
  expect((await save('bob')).status).toBe(409);
  await connect('alice', 'bob');
  await runtime.request('alice', `/api/events/${id}/hosts`, 'POST', {
    userId: 'bob',
  });
  expect((await save('bob')).status).toBe(409);
  expect(
    (await runtime.request('bob', `/api/events/${id}/hosting`, 'POST')).status,
  ).toBe(200);
  expect((await save('bob')).status).toBe(200);
  await runtime.db.prepare("INSERT INTO block VALUES('alice','bob',1)").run();
  expect((await save('bob')).status).toBe(409);
  await runtime.db.prepare('DELETE FROM block').run();
  await runtime.request('alice', `/api/events/${id}/hosts/bob`, 'DELETE');
  expect((await save('bob')).status).toBe(409);
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='alice'")
    .run();
  expect((await save('alice')).status).toBe(401);
  await runtime.db
    .prepare("UPDATE membership SET status='active' WHERE user_id='alice'")
    .run();
  await runtime.db
    .prepare('UPDATE event SET cancelled_at=1 WHERE id=?')
    .bind(id)
    .run();
  expect((await save('alice')).status).toBe(409);
  await runtime.db
    .prepare("UPDATE event SET state='deleted',cancelled_at=NULL WHERE id=?")
    .bind(id)
    .run();
  expect((await save('alice')).status).toBe(409);
});

it('validates appearance at both HTTP and storage boundaries and denies expired sessions', async () => {
  const { id } = await event();
  for (const appearance of [
    null,
    [],
    {},
    { theme: '#fff', fontPairing: 'original' },
    { theme: 'disco', fontPairing: 'https://example.com/font' },
    ...['poster', 'rounded', 'geometric'].map((fontPairing) => ({
      theme: 'disco',
      fontPairing,
    })),
  ])
    expect(
      (
        await runtime.request(
          'alice',
          `/api/events/${id}/appearance`,
          'PATCH',
          { appearance, expected: originalAppearance },
        )
      ).status,
    ).toBe(400);
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/appearance`, 'PATCH', {
        appearance: originalAppearance,
      })
    ).status,
  ).toBe(400);
  for (const column of [
    'theme',
    'color_theme',
    'font_pairing',
    'font_pairing_v2',
  ])
    await expect(
      runtime.db
        .prepare(`UPDATE event SET ${column}='unknown' WHERE id=?`)
        .bind(id)
        .run(),
    ).rejects.toThrow();
  await runtime.db
    .prepare("UPDATE session SET expiresAt=? WHERE userId='alice'")
    .bind(new Date(0).toISOString())
    .run();
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/appearance`, 'PATCH', {
        appearance: originalAppearance,
        expected: originalAppearance,
      })
    ).status,
  ).toBe(401);
});

it('creates appearance atomically and rejects conflicting or invalid creation retries', async () => {
  const id = crypto.randomUUID();
  const appearance = { theme: 'disco', fontPairing: 'classic' };
  const input = { id, ...details(), appearance };
  const create = (body = input) =>
    runtime.request('alice', '/api/events', 'POST', body);
  const attempts = await Promise.all([create(), create()]);
  expect(attempts.map((response) => response.status)).toEqual([200, 200]);
  expect(
    await runtime.db
      .prepare(
        'SELECT state,theme,font_pairing_v2 AS font_pairing FROM event WHERE id=?',
      )
      .bind(id)
      .first(),
  ).toEqual({ state: 'pending', theme: 'disco', font_pairing: 'classic' });
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS count FROM event_host WHERE event_id=?')
      .bind(id)
      .first('count'),
  ).toBe(1);
  expect(
    (await create({ ...input, appearance: originalAppearance })).status,
  ).toBe(409);
  for (const invalid of [
    null,
    {},
    { theme: 'unknown', fontPairing: 'classic' },
    { theme: 'disco', fontPairing: 'url(https://example.com/font)' },
  ]) {
    const invalidId = crypto.randomUUID();
    expect(
      (
        await runtime.request('alice', '/api/events', 'POST', {
          ...input,
          id: invalidId,
          appearance: invalid,
        })
      ).status,
    ).toBe(400);
    expect(
      await runtime.db
        .prepare('SELECT id FROM event WHERE id=?')
        .bind(invalidId)
        .first(),
    ).toBeNull();
  }
  await publish(id);
  expect(await (await create()).json()).toEqual({ id, state: 'published' });
  expect(
    await (await runtime.request('alice', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { appearance } });
  const eventLink = (await link(id))!;
  expect(await check(eventLink.token)).toMatchObject({
    preview: { appearance },
  });
});

it('creates events idempotently for members with a profile photo', async () => {
  expect((await draft('david')).response.status).toBe(409);
  const input = details();
  const id = crypto.randomUUID();
  const create = (actor: string, body: Record<string, unknown>) =>
    runtime.request(actor, '/api/events', 'POST', { id, ...body });
  expect(await (await create('alice', input)).json()).toEqual({
    id,
    state: 'pending',
  });
  expect(await (await create('alice', input)).json()).toEqual({
    id,
    state: 'pending',
  });
  expect((await create('alice', { ...input, title: 'Lunch' })).status).toBe(
    409,
  );
  expect((await create('bob', input)).status).toBe(409);
  for (const invalid of [
    { title: '' },
    { title: 'x'.repeat(121) },
    { timeZone: 'Mars/Base' },
    { endsAt: input.startsAt },
    { endsAt: input.startsAt + 31 * day },
    { startsAt: 1.5 },
  ])
    expect(
      (
        await runtime.request('alice', '/api/events', 'POST', {
          id: crypto.randomUUID(),
          ...input,
          ...invalid,
        })
      ).status,
    ).toBe(400);
  // A draft waits for its photo before anyone, including the host, can open it.
  expect((await runtime.request('alice', `/api/events/${id}`)).status).toBe(
    404,
  );
  expect(await link(id)).toBeNull();
  await publish(id);
  expect(
    await (await runtime.request('alice', `/api/events/${id}`)).json(),
  ).toMatchObject({
    event: {
      id,
      title: 'Dinner',
      appearance: originalAppearance,
      cancelled: false,
      over: false,
      hosts: [{ handle: 'alice', displayName: 'Alice', hasAvatar: true }],
      counts: { going: 0, maybe: 0, declined: 0 },
      viewer: { isHost: true, isCreator: true, response: null },
    },
  });
  for (let index = 1; index < 10; index++)
    expect((await draft()).response.status).toBe(200);
  expect((await draft()).response.status).toBe(429);
});

it('unfurls only the event title and processed cover without a session or side effects', async () => {
  const title = 'Dinner & "friends" <script>alert(1)</script>';
  const input = details({ title });
  const { id, token, url } = await event(input);
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  await bucket.put(`events/${id}-thumb.webp`, 'processed thumbnail');
  await bucket.put(`events/${id}.webp`, 'full cover');
  const counts = async () =>
    Promise.all(
      ['event_access', 'event_response', 'membership', 'invitation'].map(
        async (table) =>
          runtime.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n'),
      ),
    );
  const before = await counts();
  // A crawler supplies no cookies, Origin header, or JavaScript execution.
  const response = await runtime.worker.dispatchFetch(url);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toContain('text/html');
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(response.headers.get('Cache-Control')).toContain('no-transform');
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  expect(response.headers.has('ETag')).toBe(false);
  expect(response.headers.has('Set-Cookie')).toBe(false);
  const html = await response.text();
  expect(html).toContain(
    'property="og:title" content="Dinner &amp; &quot;friends&quot; &lt;script&gt;alert(1)&lt;/script&gt;"',
  );
  expect(html).toContain(`property="og:url" content="${url}"`);
  expect(html).toContain(`property="og:image" content="${url}/photo"`);
  expect(html).toContain('name="twitter:card" content="summary_large_image"');
  expect(html).toContain('id="root"');
  for (const privateValue of [
    input.description,
    input.location,
    String(input.startsAt),
    input.timeZone,
    'Alice',
    'alice@example.com',
    id,
    '<script>alert(1)</script>',
    'og:description',
    'name="description"',
  ])
    expect(html).not.toContain(privateValue);
  const photo = await runtime.worker.dispatchFetch(`${url}/photo`);
  expect(photo.status).toBe(200);
  expect(photo.headers.get('Content-Type')).toBe('image/webp');
  expect(photo.headers.get('Cache-Control')).toContain('no-store');
  expect(await photo.text()).toBe('processed thumbnail');
  const head = await runtime.worker.dispatchFetch(url, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(await head.text()).toBe('');
  expect(await counts()).toEqual(before);
  expect((await runtime.request(null, `/api/events/${id}`)).status).toBe(401);
  expect((await runtime.request(null, `/media/events/${id}`)).status).toBe(404);
  expect(
    (await runtime.request(null, `/event/${token}/calendar.ics`)).status,
  ).toBe(404);
});

it('rechecks event share availability and blocks, including warm cover bytes', async () => {
  const { id, token } = await event();
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  await bucket.put(`events/${id}-thumb.webp`, 'thumbnail');
  const statuses = async (credential = token, actor: string | null = null) =>
    Promise.all(
      ['', '/photo'].map(async (suffix) => {
        const response = await runtime.request(
          actor,
          `/event/${credential}${suffix}`,
        );
        await response.arrayBuffer();
        return response.status;
      }),
    );
  expect(await statuses()).toEqual([200, 200]);
  expect(await statuses('bad')).toEqual([404, 404]);
  expect(await statuses('z'.repeat(48))).toEqual([404, 404]);
  expect(await statuses(id)).toEqual([404, 404]);
  await runtime.db
    .prepare(
      "INSERT INTO block(blocker_id,target_id,created_at) VALUES ('alice','bob',?)",
    )
    .bind(Date.now())
    .run();
  expect(await statuses(token, 'bob')).toEqual([404, 404]);
  // Public previews still work signed out; blocking is not a privacy promise.
  expect(await statuses()).toEqual([200, 200]);
  for (const state of ['pending', 'deleted']) {
    await runtime.db
      .prepare('UPDATE event SET state=? WHERE id=?')
      .bind(state, id)
      .run();
    expect(await statuses()).toEqual([404, 404]);
  }
  await publish(id);
  await runtime.db
    .prepare("UPDATE membership SET status='deleted' WHERE user_id='alice'")
    .run();
  expect(await statuses()).toEqual([404, 404]);
  await runtime.db
    .prepare("UPDATE membership SET status='active' WHERE user_id='alice'")
    .run();
  expect(await statuses()).toEqual([200, 200]);
  await newLinkVersion(id);
  expect(await statuses()).toEqual([404, 404]);
});

it('retains title/cover previews for closed events but denies them after creator deletion', async () => {
  const { id, token } = await event();
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  await bucket.put(`events/${id}-thumb.webp`, 'thumbnail');
  await runtime.db
    .prepare('UPDATE event SET starts_at=?,cancelled_at=? WHERE id=?')
    .bind(Date.now() - 2 * day, Date.now(), id)
    .run();
  expect((await check(token))?.open).toBe(false);
  for (const suffix of ['', '/photo']) {
    const response = await runtime.request(null, `/event/${token}${suffix}`);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  }
  expect(
    (await runtime.request('alice', `/api/events/${id}`, 'DELETE')).status,
  ).toBe(200);
  for (const suffix of ['', '/photo'])
    expect(
      (await runtime.request(null, `/event/${token}${suffix}`)).status,
    ).toBe(404);
});

it('keeps share previews closed during maintenance', async () => {
  const maintenance = await testRuntime(true);
  try {
    for (const suffix of ['', '/photo'])
      expect(
        (await maintenance.request(null, `/event/${'a'.repeat(48)}${suffix}`))
          .status,
      ).toBe(503);
  } finally {
    await maintenance.worker.dispose();
  }
});

it('previews a linked event, shows details after sign-in, and guests after answering', async () => {
  const { id, token, url } = await event();
  expect(new URL(url).pathname).toBe(`/event/${token}`);
  expect(new URL(url).search).toBe('');
  expect(new URL(url).hash).toBe('');
  // Signed out, expose only the preview (not times, location or people).
  expect(await check(token)).toEqual({
    id,
    open: true,
    preview: {
      appearance: { theme: 'original', fontPairing: 'original' },
      title: 'Dinner',
      date: expect.any(String),
      width: 4,
      height: 3,
    },
  });
  expect(await check('x'.repeat(48))).toBeNull();
  expect(await link(id, 'bob')).toBeNull();
  expect((await runtime.request('bob', `/api/events/${id}`)).status).toBe(404);
  expect((await open('bob', 'x'.repeat(48))).status).toBe(404);
  const openedView = await (await open('bob', token)).json();
  expect(openedView).toMatchObject({
    id,
    event: { id, counts: null, viewer: { isHost: false } },
  });
  expect(openedView).toEqual({
    id,
    ...((await (
      await runtime.request('bob', `/api/events/${id}`)
    ).json()) as object),
  });
  expect(await (await open('bob', token)).json()).toEqual(openedView);
  const opened = await runtime.db
    .prepare("SELECT link_id FROM event_access WHERE user_id='bob'")
    .first('link_id');
  expect(opened).toBe(await linkVersion(id));
  // Opening shows details and the URL, but not who answered.
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({
    event: {
      id,
      title: 'Dinner',
      counts: null,
      url,
      pendingHosts: [],
      viewer: { isHost: false, response: null },
    },
  });
  expect(
    await (
      await runtime.request('bob', `/api/events/${id}/guests?status=going`)
    ).json(),
  ).toEqual({ items: [], next: null });
  expect(
    await (await runtime.request('bob', `/api/events/${id}/activity`)).json(),
  ).toEqual({ items: [], next: null });
  expect((await message('bob', id, 'Hi')).response.status).toBe(409);
  // Hosts open their own link without a record.
  expect(await (await open('alice', token)).json()).toMatchObject({
    id,
    event: { id, viewer: { isHost: true } },
  });
  expect(
    await runtime.db
      .prepare("SELECT 1 FROM event_access WHERE user_id='alice'")
      .first(),
  ).toBeNull();

  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  await bucket.put(`events/${id}.webp`, new Uint8Array([1, 2, 3]));
  const media = (actor: string | null, headers = {}) =>
    runtime.request(actor, `/media/events/${id}`, 'GET', undefined, headers);
  expect((await media('bob')).status).toBe(200);
  expect((await media('alice')).status).toBe(200);
  expect((await media('carol')).status).toBe(404);
  expect((await media(null)).status).toBe(404);
  // The credential never authorizes anything without a session.
  expect((await media(null, { 'X-Event-Link': token })).status).toBe(404);

  // A new link version cuts off people who only opened the old one, not those
  // who answered.
  await respond('carol', id, 'going', token);
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({
    event: {
      counts: null,
      guestPreview: {
        total: 1,
        portraits: [expect.objectContaining({ initial: 'C' })],
      },
    },
  });
  await runtime.db.prepare("INSERT INTO block VALUES('carol','bob',1)").run();
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({
    event: { guestPreview: { total: 0, portraits: [] } },
  });
  const fresh = await newLinkVersion(id);
  expect(await check(token)).toBeNull();
  expect((await runtime.request('bob', `/api/events/${id}`)).status).toBe(404);
  expect((await media('bob')).status).toBe(404);
  expect((await open('bob', token)).status).toBe(404);
  expect(
    await (await runtime.request('carol', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { id, url: null } });
  expect(await (await open('bob', fresh.token)).json()).toMatchObject({
    id,
    event: { id },
  });
  expect(
    await runtime.db
      .prepare("SELECT link_id FROM event_access WHERE user_id='bob'")
      .first('link_id'),
  ).toBe(fresh.version);
});

it('admits answers through the current link and keeps them without it', async () => {
  const { id, token } = await event();
  expect((await respond('bob', id, 'going')).status).toBe(409);
  expect((await respond('bob', id, 'yes', token)).status).toBe(400);
  expect((await respond('bob', id, 'going', token)).status).toBe(200);
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({
    event: {
      counts: { going: 1, maybe: 0, declined: 0 },
      viewer: { isHost: false, isCreator: false, response: 'going' },
    },
  });
  expect((await respond('bob', id, 'maybe')).status).toBe(200);
  // Members without a profile photo can still answer events.
  expect((await respond('david', id, 'declined', token)).status).toBe(200);
  expect(
    await (
      await runtime.request('alice', `/api/events/${id}/guests?status=maybe`)
    ).json(),
  ).toEqual({
    items: [
      {
        handle: 'bob',
        displayName: 'Bob',
        hasAvatar: true,
        avatar: expect.any(String),
      },
    ],
    next: null,
  });
  expect(
    await (
      await runtime.request('bob', `/api/events/${id}/guests?status=declined`)
    ).json(),
  ).toEqual({
    items: [
      { handle: 'david', displayName: 'David', hasAvatar: false, avatar: null },
    ],
    next: null,
  });
  // Blocks with the creator deny the event; other blocks hide the person.
  await runtime.db.prepare("INSERT INTO block VALUES('alice','carol',1)").run();
  expect((await open('carol', token)).status).toBe(404);
  expect((await respond('carol', id, 'going', token)).status).toBe(409);
  await runtime.db.prepare("INSERT INTO block VALUES('bob','david',1)").run();
  expect(
    await (
      await runtime.request('bob', `/api/events/${id}/guests?status=declined`)
    ).json(),
  ).toEqual({ items: [], next: null });
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { counts: { going: 0, maybe: 1, declined: 0 } } });
  await runtime.db.prepare('DELETE FROM block').run();
  await runtime.db.prepare("INSERT INTO block VALUES('bob','alice',1)").run();
  expect((await runtime.request('bob', `/api/events/${id}`)).status).toBe(404);
  await runtime.db.prepare('DELETE FROM block').run();

  // Inactive guests disappear; disabled creators take the event with them.
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='david'")
    .run();
  // Concurrent GET results must never reach a disabled member.
  for (const path of ['/api/events', `/api/events/${id}`]) {
    const denied = await runtime.request('david', path);
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: 'Sign in to continue.' });
  }
  expect(
    await (
      await runtime.request('bob', `/api/events/${id}/guests?status=declined`)
    ).json(),
  ).toEqual({ items: [], next: null });
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='alice'")
    .run();
  expect((await runtime.request('bob', `/api/events/${id}`)).status).toBe(404);
  expect(await check(token)).toBeNull();
  await runtime.db.prepare("UPDATE membership SET status='active'").run();

  const cancelId = crypto.randomUUID();
  expect(
    (
      await runtime.request('bob', `/api/events/${id}/cancel`, 'POST', {
        messageId: cancelId,
      })
    ).status,
  ).toBe(404);
  for (let attempt = 0; attempt < 2; attempt++)
    expect(
      (
        await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
          messageId: cancelId,
        })
      ).status,
    ).toBe(200);
  expect((await respond('bob', id, 'going')).status).toBe(409);
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { cancelled: true } });
});

it('invites connected members in-app, shares guest access, and preserves consent and host permissions', async () => {
  const { id } = await event();
  const view = async (actor: string) =>
    (
      (await (await runtime.request(actor, `/api/events/${id}`)).json()) as {
        event: {
          hosts: { handle: string }[];
          pendingHostMembers: { id: string }[];
          pendingHosts: string[];
          viewer: { isHost: boolean; hostInvited: boolean };
        };
      }
    ).event;
  const add = (actor: string, userId: string) =>
    runtime.request(actor, `/api/events/${id}/hosts`, 'POST', { userId });
  const accept = (actor: string) =>
    runtime.request(actor, `/api/events/${id}/hosting`, 'POST');
  await connect('alice', 'bob');
  await connect('carol', 'alice');
  // Email bodies are retired, and strangers and unfinished accounts are rejected.
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/hosts`, 'POST', {
        email: 'bob@example.com',
      })
    ).status,
  ).toBe(400);
  expect((await add('alice', 'nobody')).status).toBe(409);
  await connect('alice', 'david');
  expect((await add('alice', 'david')).status).toBe(409);
  expect((await add('bob', 'carol')).status).toBe(409);
  expect((await accept('bob')).status).toBe(409);
  const beforeMembership = (
    await runtime.db.prepare('SELECT * FROM membership ORDER BY user_id').all()
  ).results;
  expect((await respond('alice', id, 'going')).status).toBe(200);
  const additions = await Promise.all([
    add('alice', 'bob'),
    add('alice', 'bob'),
  ]);
  expect(additions.map((r) => r.status)).toEqual([200, 200]);
  expect(await view('alice')).toMatchObject({
    pendingHosts: [],
    pendingHostMembers: [{ id: 'bob' }],
  });
  expect(await view('bob')).toMatchObject({
    pendingHostMembers: [],
    viewer: { isHost: false, hostInvited: true, hostInvitedBy: 'Alice' },
  });
  expect(
    await (await runtime.request('bob', '/api/events')).json(),
  ).toMatchObject({ items: [{ id, hostInvited: true }] });
  // An invitation shares guest access, but no host powers or guest list.
  expect((await view('bob')).hosts).toEqual([
    expect.objectContaining({ handle: 'alice' }),
  ]);
  expect(
    (
      await runtime.request('bob', `/api/events/${id}/appearance`, 'PATCH', {
        appearance: originalAppearance,
        expected: originalAppearance,
      })
    ).status,
  ).toBe(409);
  const accepted = await Promise.all([accept('bob'), accept('bob')]);
  expect(accepted.map((r) => r.status)).toEqual([200, 200]);
  expect(await view('bob')).toMatchObject({
    viewer: { isHost: true, hostInvited: false, hostInvitedBy: null },
  });
  expect((await view('alice')).pendingHostMembers).toEqual([]);
  expect((await add('alice', 'carol')).status).toBe(200);
  expect(
    (await runtime.request('carol', `/api/events/${id}/hosting`, 'DELETE'))
      .status,
  ).toBe(200);
  expect((await view('carol')).viewer.hostInvited).toBe(false);
  expect((await accept('carol')).status).toBe(409);
  // Declining/removing hosting retains the guest access already shared.
  expect((await runtime.request('carol', `/api/events/${id}`)).status).toBe(
    200,
  );
  expect(
    (await runtime.request('bob', `/api/events/${id}/hosts/alice`, 'DELETE'))
      .status,
  ).toBe(409);
  expect(
    (await runtime.request('carol', `/api/events/${id}/hosts/bob`, 'DELETE'))
      .status,
  ).toBe(409);
  expect((await add('alice', 'carol')).status).toBe(200);
  for (let attempt = 0; attempt < 2; attempt++)
    expect(
      (
        await runtime.request('bob', `/api/events/${id}/hosts`, 'DELETE', {
          userId: 'carol',
        })
      ).status,
    ).toBe(200);
  expect((await accept('carol')).status).toBe(409);
  for (let attempt = 0; attempt < 2; attempt++)
    expect(
      (await runtime.request('bob', `/api/events/${id}/hosts/bob`, 'DELETE'))
        .status,
    ).toBe(200);
  expect((await view('bob')).viewer.isHost).toBe(false);
  expect(
    (
      await runtime.db
        .prepare('SELECT * FROM membership ORDER BY user_id')
        .all()
    ).results,
  ).toEqual(beforeMembership);
});

it('notifies co-host invitations, tells the inviter about acceptance, and quiets invitations after a decline', async () => {
  const { id } = await event();
  const title = details().title;
  const hostingActivity = async (actor: string) =>
    (
      (await (
        await runtime.request(
          actor,
          '/api/notifications?includeJoined=1&includeEvents=1&includeHosting=1',
        )
      ).json()) as { items: (Activity & { hosting: boolean })[] }
    ).items.filter((item) => item.kind.startsWith('host_'));
  const hostingUnread = async (actor: string) =>
    (
      (await (
        await runtime.request(
          actor,
          '/api/notifications/unread-count?includeJoined=1&includeEvents=1&includeHosting=1',
        )
      ).json()) as { count: number }
    ).count;
  const queuedEmail = (actor: string) =>
    runtime.db
      .prepare(
        "SELECT event_key AS key FROM email_delivery WHERE recipient_id=? AND event_key LIKE 'host_%'",
      )
      .bind(actor)
      .all<{ key: string }>()
      .then((rows) => rows.results.map((row) => row.key));
  const add = (userId: string) =>
    runtime.request('alice', `/api/events/${id}/hosts`, 'POST', { userId });
  const hosting = (actor: string, method: 'POST' | 'DELETE') =>
    runtime.request(actor, `/api/events/${id}/hosting`, method);
  await connect('alice', 'bob');
  await connect('carol', 'alice');
  // Connecting already produced follower activity; count only what follows.
  const before = {
    bob: await hostingUnread('bob'),
    carol: await hostingUnread('carol'),
  };

  // A retried invitation is one unread notification with one queued email.
  expect(
    (await Promise.all([add('bob'), add('bob')])).map((r) => r.status),
  ).toEqual([200, 200]);
  const [invite] = await hostingActivity('bob');
  expect(invite).toMatchObject({
    key: `host_invite:${id}`,
    kind: 'host_invite',
    eventId: id,
    eventTitle: title,
    displayName: 'Alice',
    hosting: false,
    unread: true,
  });
  expect(await hostingUnread('bob')).toBe(before.bob + 1);
  expect(await queuedEmail('bob')).toEqual([`host_invite:${id}`]);
  // Older open clients never receive rows they cannot render.
  expect((await activity('bob')).map((item) => item.kind)).not.toContain(
    'host_invite',
  );
  expect(await unread('bob')).toBe(before.bob);

  // Withdrawing removes the notification and its queued email.
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/hosts`, 'DELETE', {
        userId: 'bob',
      })
    ).status,
  ).toBe(200);
  expect(await hostingActivity('bob')).toEqual([]);
  expect(await queuedEmail('bob')).toEqual([]);

  // Accepting keeps a read record for the new host and tells the inviter.
  expect((await add('bob')).status).toBe(200);
  const [again] = await hostingActivity('bob');
  expect(again.version).toBeGreaterThan(invite.version);
  expect(
    (await Promise.all([hosting('bob', 'POST'), hosting('bob', 'POST')])).map(
      (r) => r.status,
    ),
  ).toEqual([200, 200]);
  expect(await hostingActivity('bob')).toEqual([
    expect.objectContaining({
      kind: 'host_invite',
      hosting: true,
      unread: false,
    }),
  ]);
  expect(await hostingUnread('bob')).toBe(before.bob);
  expect(await hostingActivity('alice')).toEqual([
    expect.objectContaining({
      key: `host_accepted:${id}.bob`,
      kind: 'host_accepted',
      eventId: id,
      displayName: 'Bob',
      unread: true,
    }),
  ]);
  // Accepted-invitation alerts are push only by default.
  expect(await queuedEmail('alice')).toEqual([]);

  // Leaving hosting retires both records.
  expect(
    (await runtime.request('bob', `/api/events/${id}/hosts/bob`, 'DELETE'))
      .status,
  ).toBe(200);
  expect(await hostingActivity('bob')).toEqual([]);
  expect(await hostingActivity('alice')).toEqual([]);

  // Declining is silent for the inviter and removes the invitation.
  expect((await add('carol')).status).toBe(200);
  expect(await hostingUnread('carol')).toBe(before.carol + 1);
  expect((await hosting('carol', 'DELETE')).status).toBe(200);
  expect(await hostingActivity('carol')).toEqual([]);
  expect(await hostingActivity('alice')).toEqual([]);
  expect(await queuedEmail('carol')).toEqual([]);
  // Inviting again after a decline arrives quietly: read, with no alert.
  expect((await add('carol')).status).toBe(200);
  expect(await hostingActivity('carol')).toEqual([
    expect.objectContaining({
      kind: 'host_invite',
      hosting: false,
      unread: false,
    }),
  ]);
  expect(await hostingUnread('carol')).toBe(before.carol);
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM email_delivery e JOIN activity_read_state r ON r.revision=e.version WHERE e.recipient_id='carol' AND r.is_read=0",
      )
      .first('n'),
  ).toBe(0);
  // Accepting clears the decline, so later invitations notify normally.
  expect((await hosting('carol', 'POST')).status).toBe(200);
  expect(
    (await runtime.request('carol', `/api/events/${id}/hosts/carol`, 'DELETE'))
      .status,
  ).toBe(200);
  expect((await add('carol')).status).toBe(200);
  expect(await hostingUnread('carol')).toBe(before.carol + 1);

  // A cancelled event's open invitation leaves Activity.
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
        messageId: crypto.randomUUID(),
        body: '',
      })
    ).status,
  ).toBe(200);
  expect(await hostingActivity('carol')).toEqual([]);
});

it('searches only eligible connections and rechecks follow, block and event state on invitation and acceptance', async () => {
  const { id } = await event();
  const candidates = async (actor: string, query = '') =>
    (await (
      await runtime.request(
        actor,
        `/api/events/${id}/host-candidates?q=${encodeURIComponent(query)}`,
      )
    ).json()) as { items: { id: string }[]; next: string | null };
  const add = (userId: string) =>
    runtime.request('alice', `/api/events/${id}/hosts`, 'POST', { userId });
  const accept = () =>
    runtime.request('bob', `/api/events/${id}/hosting`, 'POST');
  await connect('alice', 'bob');
  await connect('carol', 'alice');
  await connect('alice', 'david');
  expect((await candidates('alice')).items.map((p) => p.id)).toEqual([
    'bob',
    'carol',
  ]);
  expect((await candidates('alice', 'BOB')).items.map((p) => p.id)).toEqual([
    'bob',
  ]);
  expect((await candidates('alice', '%')).items).toEqual([]);
  expect((await candidates('carol')).items).toEqual([]);
  expect(
    (await runtime.request(null, `/api/events/${id}/host-candidates`)).status,
  ).toBe(401);
  await runtime.db
    .prepare(
      "UPDATE follow SET status='pending' WHERE follower_id='alice' AND target_id='bob'",
    )
    .run();
  expect((await candidates('alice')).items.map((p) => p.id)).toEqual(['carol']);
  expect((await add('bob')).status).toBe(409);
  await connect('alice', 'bob');
  expect((await add('bob')).status).toBe(200);
  await runtime.db
    .prepare("DELETE FROM follow WHERE follower_id='alice' AND target_id='bob'")
    .run();
  expect((await accept()).status).toBe(409);
  await connect('alice', 'bob');
  await runtime.db.prepare("INSERT INTO block VALUES('bob','alice',1)").run();
  expect((await add('bob')).status).toBe(409);
  expect((await accept()).status).toBe(409);
  await runtime.db.prepare('DELETE FROM block').run();
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='bob'")
    .run();
  expect((await accept()).status).toBe(401);
  await runtime.db
    .prepare("UPDATE membership SET status='active' WHERE user_id='bob'")
    .run();
  await runtime.db
    .prepare('UPDATE event SET starts_at=0,ends_at=? WHERE id=?')
    .bind(Date.now() - 1, id)
    .run();
  expect((await add('carol')).status).toBe(409);
  expect((await accept()).status).toBe(409);
  await cleanupEvents(
    runtime.db as unknown as D1Database,
    (await runtime.worker.getR2Bucket('PHOTOS')) as unknown as R2Bucket,
  );
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_host_member_invite')
      .first('n'),
  ).toBe(0);
});

it('ignores retired email co-host invitations and drains them in bounded batches', async () => {
  const { id, token } = await event();
  await runtime.db.batch(
    Array.from({ length: 105 }, (_, n) =>
      runtime.db
        .prepare('INSERT INTO event_host_invite VALUES(?,?,?)')
        .bind(
          id,
          n === 0 ? 'bob@example.com' : `retired${n}@example.com`,
          Date.now(),
        ),
    ),
  );
  await open('bob', token);
  expect(
    await (await runtime.request('bob', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { viewer: { hostInvited: false } } });
  expect(
    (await runtime.request('bob', `/api/events/${id}/hosting`, 'POST')).status,
  ).toBe(409);
  expect(
    await (await runtime.request('alice', `/api/events/${id}`)).json(),
  ).toMatchObject({ event: { pendingHosts: [], pendingHostMembers: [] } });
  const bucket = (await runtime.worker.getR2Bucket(
    'PHOTOS',
  )) as unknown as R2Bucket;
  await cleanupEvents(runtime.db as unknown as D1Database, bucket);
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_host_invite')
      .first('n'),
  ).toBe(5);
  await cleanupEvents(runtime.db as unknown as D1Database, bucket);
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_host_invite')
      .first('n'),
  ).toBe(0);
});

it('closes answers when the event is over and lists upcoming and past events', async () => {
  const past = await event(
    details({ title: 'Brunch', startsAt: Date.now() - 13 * 3600000 }),
  );
  const ended = await event(
    details({
      title: 'Picnic',
      startsAt: Date.now() - 3 * 3600000,
      endsAt: Date.now() - 3600000,
    }),
  );
  const soon = await event(
    details({ title: 'Movie', startsAt: Date.now() + day }),
  );
  const later = await event(
    details({ title: 'Hike', startsAt: Date.now() + 3 * day }),
  );
  const tonight = await event(
    details({ title: 'Party', startsAt: Date.now() - 3600000 }),
  );
  expect((await respond('bob', past.id, 'going', past.token)).status).toBe(409);
  expect((await respond('bob', ended.id, 'going', ended.token)).status).toBe(
    409,
  );
  expect((await respond('bob', later.id, 'maybe', later.token)).status).toBe(
    200,
  );
  expect(
    (await respond('bob', tonight.id, 'going', tonight.token)).status,
  ).toBe(200);
  const titles = async (actor: string, when: string) =>
    (
      (await (
        await runtime.request(actor, `/api/events?when=${when}`)
      ).json()) as { items: { title: string }[] }
    ).items.map((item) => item.title);
  expect(await titles('alice', 'upcoming')).toEqual(['Party', 'Movie', 'Hike']);
  expect(await titles('alice', 'past')).toEqual(['Picnic', 'Brunch']);
  expect(await titles('bob', 'upcoming')).toEqual(['Party', 'Hike']);
  // Opened events are listed too, even when answering failed.
  expect(await titles('bob', 'past')).toEqual(['Picnic', 'Brunch']);
  expect((await runtime.request('alice', '/api/events?when=soon')).status).toBe(
    400,
  );
  void soon;
});

it('lists headcounts and a few faces, keeping answer counts for hosts and guests who answered', async () => {
  const party = await event(details({ title: 'Party' }));
  const off = await event(
    details({ title: 'Called off', startsAt: Date.now() + 2 * day }),
  );
  await respond('bob', party.id, 'going', party.token);
  await respond('carol', party.id, 'maybe', party.token);
  await open('david', party.token);
  await respond('bob', off.id, 'going', off.token);
  expect(
    (
      await runtime.request('alice', `/api/events/${off.id}/cancel`, 'POST', {
        messageId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(200);
  type Listed = {
    title: string;
    cancelled: boolean;
    counts: { going: number; maybe: number } | null;
    guests: number;
  };
  const list = async (actor: string, when = 'upcoming') =>
    (
      (await (
        await runtime.request(actor, `/api/events?when=${when}`)
      ).json()) as { items: Listed[] }
    ).items;
  // The host and a guest who answered see each answer's count.
  for (const actor of ['alice', 'bob'])
    expect(await list(actor)).toMatchObject([
      { title: 'Party', counts: { going: 1, maybe: 1 }, guests: 2 },
    ]);
  // Someone who only opened the link sees the combined headcount, as on the
  // event page.
  const [opened] = await list('david');
  expect(opened).toMatchObject({
    title: 'Party',
    counts: null,
    guests: 2,
    thumbnailUrl: `/media/events/${party.id}?size=thumb`,
  });
  for (const field of ['description', 'over', 'photoUrl'])
    expect(opened).not.toHaveProperty(field);
  expect(
    await (await runtime.request('david', `/api/events/${party.id}`)).json(),
  ).toMatchObject({
    event: {
      description: 'Bring a dish',
      over: false,
      photoUrl: `/media/events/${party.id}`,
    },
  });
  // Blocked people leave the counts.
  await runtime.db.prepare("INSERT INTO block VALUES('alice','carol',1)").run();
  expect(await list('alice')).toMatchObject([
    {
      counts: { going: 1, maybe: 0 },
      guests: 1,
    },
  ]);
  // Cancelled events leave Upcoming for Past even before they start.
  expect(await list('bob', 'past')).toMatchObject([
    {
      title: 'Called off',
      cancelled: true,
      counts: { going: 1 },
    },
  ]);
});

it('keeps events unlisted until a member opens their link, even for followers and pending hosts', async () => {
  const future = await event(details({ title: 'Unlisted future event' }));
  const past = await event(
    details({ title: 'Unlisted past event', startsAt: Date.now() - day }),
  );
  await runtime.db
    .prepare(
      "INSERT INTO follow(follower_id,target_id,status,created_at) VALUES ('bob','alice','accepted',?)",
    )
    .bind(Date.now())
    .run();
  await runtime.db
    .prepare('INSERT INTO event_host_invite VALUES(?,?,?)')
    .bind(future.id, 'bob@example.com', Date.now())
    .run();
  await message('alice', future.id, 'Private host message');
  for (const actor of ['bob', 'carol', 'david']) {
    for (const when of ['upcoming', 'past']) {
      expect(
        await (await runtime.request(actor, `/api/events?when=${when}`)).json(),
      ).toEqual({ items: [], next: null });
    }
    expect((await activity(actor)).filter((item) => item.eventId)).toEqual([]);
    for (const { id } of [future, past]) {
      for (const path of [
        `/api/events/${id}`,
        `/api/events/${id}/calendar.ics`,
        `/media/events/${id}`,
        `/media/events/${id}?size=thumb`,
      ])
        expect((await runtime.request(actor, path)).status).toBe(404);
      for (const path of [
        `/api/events/${id}/guests?status=going`,
        `/api/events/${id}/activity`,
      ]) {
        const response = await runtime.request(actor, path);
        expect(await response.json()).toEqual({ items: [], next: null });
      }
    }
  }
  expect(
    (await runtime.request('bob', `/api/events/${future.id}/hosting`, 'POST'))
      .status,
  ).toBe(409);
  expect((await respond('carol', future.id, 'going')).status).toBe(409);
  // Previews don't silently add an event to a signed-in member's account.
  await (await runtime.request('bob', `/event/${future.token}`)).text();
  expect(await (await runtime.request('bob', '/api/events')).json()).toEqual({
    items: [],
    next: null,
  });
  expect((await open('bob', future.token)).status).toBe(200);
  expect(
    await (await runtime.request('bob', '/api/events')).json(),
  ).toMatchObject({ items: [{ id: future.id }], next: null });
  expect(
    (await runtime.request('bob', `/api/events/${future.id}`)).status,
  ).toBe(200);
  expect((await runtime.request('bob', `/api/events/${past.id}`)).status).toBe(
    404,
  );
  expect(await (await runtime.request('carol', '/api/events')).json()).toEqual({
    items: [],
    next: null,
  });
});

it('pages events and their merged answers and messages', async () => {
  const { id, token } = await event();
  // Older creations keep these within the daily creation allowance.
  for (let index = 0; index < 22; index++) {
    const extra = await draft(
      'alice',
      details({ startsAt: Date.now() + (index + 2) * day }),
    );
    await publish(extra.id);
    await runtime.db
      .prepare('UPDATE event SET created_at=0 WHERE id=?')
      .bind(extra.id)
      .run();
  }
  const first = (await (
    await runtime.request('alice', '/api/events')
  ).json()) as { items: { id: string }[]; next: string | null };
  expect(first.items).toHaveLength(20);
  const second = (await (
    await runtime.request(
      'alice',
      `/api/events?cursor=${encodeURIComponent(first.next!)}`,
    )
  ).json()) as { items: { id: string }[]; next: string | null };
  expect(second.items).toHaveLength(3);
  expect(second.next).toBeNull();
  expect(first.items[0].id).toBe(id);

  await respond('bob', id, 'going', token);
  const posted: string[] = [];
  for (let index = 0; index < 22; index++) {
    const { messageId, response } = await message(
      'alice',
      id,
      `Update ${index}`,
    );
    expect(response.status).toBe(200);
    posted.push(messageId);
  }
  const log = async (cursor?: string) =>
    (await (
      await runtime.request(
        'bob',
        `/api/events/${id}/activity${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      )
    ).json()) as {
      items: {
        kind: string;
        body: string;
        handle: string;
        status: string | null;
        canDelete: boolean;
      }[];
      next: string | null;
    };
  const page = await log();
  expect(page.items).toHaveLength(20);
  expect(page.items[0]).toMatchObject({
    kind: 'message',
    body: 'Update 21',
    handle: 'alice',
    canDelete: false,
  });
  const rest = await log(page.next!);
  expect(rest.items.map((item) => item.kind)).toEqual([
    'message',
    'message',
    'response',
  ]);
  expect(rest.items.at(-1)).toMatchObject({ handle: 'bob', status: 'going' });
  expect(rest.next).toBeNull();
});

it('posts, retries and removes messages for hosts and guests only', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'maybe', token);
  expect((await message('david', id, 'Hi')).response.status).toBe(409);
  expect((await message('bob', id, ' ')).response.status).toBe(400);
  const { messageId, response } = await message('bob', id, 'See you there');
  expect(response.status).toBe(200);
  const retry = () =>
    runtime.request('bob', `/api/events/${id}/messages`, 'POST', {
      id: messageId,
      body: 'See you there',
    });
  expect((await retry()).status).toBe(200);
  expect(
    (
      await runtime.request('bob', `/api/events/${id}/messages`, 'POST', {
        id: messageId,
        body: 'Different',
      })
    ).status,
  ).toBe(409);
  const remove = (actor: string, target = messageId) =>
    runtime.request(actor, `/api/events/${id}/messages/${target}`, 'DELETE');
  expect((await remove('carol')).status).toBe(404);
  const second = await message('bob', id, 'Bringing chips');
  expect((await remove('alice', second.messageId)).status).toBe(200);
  expect((await remove('bob')).status).toBe(200);
  expect(
    (
      (await (
        await runtime.request('carol', `/api/events/${id}/activity`)
      ).json()) as { items: { kind: string }[] }
    ).items.map((item) => item.kind),
  ).toEqual(['response', 'response']);
});

it('notifies hosts of answers and guests of host messages and cancellation, with silent edits', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'maybe', token);
  const hostItems = await activity('alice');
  expect(
    hostItems.map((item) => [item.kind, item.handle, item.response]),
  ).toEqual([
    ['event_response', 'carol', 'maybe'],
    ['event_response', 'bob', 'going'],
  ]);
  expect(hostItems[0]).toMatchObject({ eventId: id, eventTitle: 'Dinner' });
  // Older clients that cannot render event activity do not receive it.
  expect(await activity('alice', false)).toEqual([]);
  expect(await unread('alice', false)).toBe(0);
  expect(await unread('alice')).toBe(2);
  const bobKey = hostItems[1].key;
  const version = hostItems[1].version;
  await respond('bob', id, 'going');
  expect(
    (await activity('alice')).find((item) => item.key === bobKey),
  ).toMatchObject({
    version,
  });
  await runtime.request('alice', '/api/notifications/read', 'POST', {
    items: [{ key: bobKey, version }],
  });
  expect(await unread('alice')).toBe(1);
  await respond('bob', id, 'declined');
  const changed = (await activity('alice')).find(
    (item) => item.key === bobKey,
  )!;
  expect(changed).toMatchObject({ response: 'declined', unread: true });
  expect(changed.version).toBeGreaterThan(version);

  // Guest messages reach hosts and everyone going or maybe going; host
  // messages reach every guest who answered.
  await message('carol', id, 'Bringing cake');
  expect(await activity('bob')).toEqual([]); // Can't go.
  expect((await activity('carol')).map((item) => item.kind)).toEqual([]);
  await message('bob', id, 'Running late');
  expect(await activity('carol')).toMatchObject([
    { kind: 'event_message', handle: 'bob', body: 'Running late' },
  ]);
  expect((await activity('alice'))[0]).toMatchObject({
    kind: 'event_message',
    messageKind: 'message',
    handle: 'bob',
    body: 'Running late',
  });
  await message('alice', id, 'Doors at 7');
  for (const guest of ['bob', 'carol'])
    expect((await activity(guest))[0]).toMatchObject({
      kind: 'event_message',
      messageKind: 'message',
      body: 'Doors at 7',
    });

  const patch = (
    input: Record<string, unknown>,
    messageId = crypto.randomUUID(),
  ) =>
    runtime.request('alice', `/api/events/${id}`, 'PATCH', {
      ...details(),
      ...input,
      messageId,
    });
  const current = (await (
    await runtime.request('alice', `/api/events/${id}`)
  ).json()) as { event: { startsAt: number } };
  expect(
    (await patch({ startsAt: current.event.startsAt, title: 'Supper' })).status,
  ).toBe(200);
  expect((await activity('bob'))[0]).toMatchObject({ body: 'Doors at 7' });
  expect(
    (
      await runtime.request('bob', `/api/events/${id}`, 'PATCH', {
        ...details(),
        messageId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(409);
  const moved = crypto.randomUUID();
  const input = {
    title: 'Supper',
    startsAt: current.event.startsAt + 3600000,
    location: '2 Main St',
  };
  expect((await patch(input, moved)).status).toBe(200);
  expect((await patch(input, moved)).status).toBe(200);
  expect((await activity('carol'))[0]).toMatchObject({
    messageKind: 'message',
    body: 'Doors at 7',
    eventTitle: 'Supper',
  });
  expect(
    (await activity('carol')).filter((item) => item.messageKind === 'changed'),
  ).toHaveLength(0);
  expect(
    await runtime.db
      .prepare("SELECT COUNT(*) AS n FROM event_message WHERE kind='changed'")
      .first('n'),
  ).toBe(0);
  await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
    messageId: crypto.randomUUID(),
  });
  expect((await activity('bob'))[0]).toMatchObject({
    messageKind: 'cancelled',
  });
  // Someone who stops being a participant stops seeing the event's activity.
  await runtime.db
    .prepare("DELETE FROM event_response WHERE user_id='carol'")
    .run();
  expect(await activity('carol')).toEqual([]);
});

type LogEntry = { key: string; likeCount: number; liked: number };
async function eventLog(actor: string, id: string) {
  const response = await runtime.request(actor, `/api/events/${id}/activity`);
  return ((await response.json()) as { items: LogEntry[] }).items;
}
const likeEntry = (actor: string, id: string, key: string, method = 'PUT') =>
  runtime.request(
    actor,
    `/api/events/${id}/activity/${encodeURIComponent(key)}/like`,
    method,
  );
async function likeActivity(actor: string) {
  const response = await runtime.request(
    actor,
    '/api/notifications?includeComments=1&includeEventLikes=1',
  );
  return ((await response.json()) as { items: Activity[] }).items.filter(
    (item) => item.kind === 'event_like',
  );
}

it('likes messages and answers once each, listing likers and notifying the author', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'maybe', token);
  const { messageId } = await message('bob', id, 'Bringing chips');
  const key = `m:${messageId}`;
  // Retries and simultaneous taps count once; liking your own is silent.
  await Promise.all([likeEntry('alice', id, key), likeEntry('alice', id, key)]);
  await likeEntry('carol', id, key);
  const own = await likeEntry('bob', id, key);
  expect(await own.json()).toEqual({ likeCount: 3, liked: 1 });
  expect((await likeEntry('alice', id, 'r:bob')).status).toBe(200);
  expect(
    (await eventLog('carol', id)).map((item) => [
      item.key,
      item.likeCount,
      item.liked,
    ]),
  ).toEqual([
    [key, 3, 1],
    ['r:carol', 0, 0],
    ['r:bob', 1, 0],
  ]);
  const likers = async (after = '') =>
    (await (
      await runtime.request(
        'carol',
        `/api/events/${id}/activity/${key}/likes?after=${after}`,
      )
    ).json()) as { items: { handle: string; displayName: string }[] };
  expect((await likers()).items.map((person) => person.handle)).toEqual([
    'alice',
    'bob',
    'carol',
  ]);
  expect((await likers('bob')).items).toHaveLength(1);

  const items = await likeActivity('bob');
  expect(items).toHaveLength(3);
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: `event_message_like:${messageId}.alice`,
        eventId: id,
        eventTitle: 'Dinner',
        displayName: 'Alice',
        messageKind: 'message',
        body: 'Bringing chips',
        unread: true,
      }),
      expect.objectContaining({
        key: `event_message_like:${messageId}.carol`,
      }),
      expect.objectContaining({
        key: `event_response_like:${id}.bob.alice`,
        eventId: id,
        messageKind: null,
        body: null,
      }),
    ]),
  );
  // Clients that cannot render them never receive them.
  const older = (await (
    await runtime.request('bob', '/api/notifications?includeComments=1')
  ).json()) as { items: unknown[] };
  expect(older.items).toEqual([]);
  const described = await Promise.all(
    items.map((item) =>
      describeNotification(
        runtime.db as unknown as D1Database,
        'bob',
        item.key,
        item.version,
      ),
    ),
  );
  expect(described.map((item) => item?.category)).toEqual([
    'comment_like',
    'comment_like',
    'comment_like',
  ]);
  expect(
    described.map((item) => notificationText(item!).summary).sort(),
  ).toEqual([
    'Alice likes your RSVP to Dinner.',
    'Alice likes your message in Dinner.',
    'Carol likes your message in Dinner.',
  ]);
  expect(notificationText(described[0]!).path).toBe(`#event/${id}`);
  // Reading one acknowledges it.
  await runtime.request('bob', '/api/notifications/read', 'POST', { items });
  expect((await likeActivity('bob')).some((item) => item.unread)).toBe(false);

  // Unliking, changing the answer and deleting the message each remove likes.
  expect(await (await likeEntry('carol', id, key, 'DELETE')).json()).toEqual({
    likeCount: 2,
    liked: 0,
  });
  expect(await likeActivity('bob')).toHaveLength(2);
  await respond('bob', id, 'maybe');
  expect((await likeActivity('bob')).map((item) => item.key)).toEqual([
    `event_message_like:${messageId}.alice`,
  ]);
  await runtime.request(
    'bob',
    `/api/events/${id}/messages/${messageId}`,
    'DELETE',
  );
  expect(await likeActivity('bob')).toEqual([]);
  expect((await likeEntry('alice', id, key)).status).toBe(404);
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_activity_like')
      .first('n'),
  ).toBe(0);
});

it('lets only people who can read an entry like it, and hides likes across blocks', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'maybe', token);
  const { messageId } = await message('bob', id, 'Bringing chips');
  const key = `m:${messageId}`;
  const list = (actor: string | null, target = key) =>
    runtime.request(actor, `/api/events/${id}/activity/${target}/likes`);
  // A stranger, someone who only opened the link, and a signed-out visitor.
  expect((await likeEntry('david', id, key)).status).toBe(404);
  await open('david', token);
  expect((await likeEntry('david', id, key)).status).toBe(404);
  expect((await list('david')).status).toBe(404);
  expect((await list(null)).status).toBe(401);
  // Keys must name an entry of this event.
  const other = await event();
  expect((await likeEntry('alice', other.id, key)).status).toBe(404);
  for (const invalid of ['r:david', 'm:nope', 'x:bob'])
    expect((await likeEntry('alice', id, invalid)).status).toBe(404);
  // A blast for other answers can't be liked, or found, by its message ID.
  const blast = crypto.randomUUID();
  await runtime.request('alice', `/api/events/${id}/update-blasts`, 'POST', {
    id: blast,
    body: 'Door code',
    audience: ['going'],
  });
  expect((await likeEntry('carol', id, `m:${blast}`)).status).toBe(404);
  expect((await likeEntry('bob', id, `m:${blast}`)).status).toBe(200);

  await likeEntry('carol', id, key);
  expect(await likeActivity('bob')).toHaveLength(1);
  await runtime.db.prepare("INSERT INTO block VALUES('bob','carol',1)").run();
  expect(await likeActivity('bob')).toEqual([]);
  expect(
    (await eventLog('bob', id)).find((item) => item.key === key),
  ).toMatchObject({ likeCount: 0 });
  expect((await likeEntry('carol', id, key)).status).toBe(404);
  expect((await list('carol')).status).toBe(404);
});

it('hides historical detail changes from the log, Activity, badge and read receipts', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  const messageId = crypto.randomUUID();
  await runtime.db
    .prepare(
      "INSERT INTO event_message(id,event_id,user_id,kind,body,created_at) VALUES(?,?,'alice','changed','time,location',?)",
    )
    .bind(messageId, id, Date.now())
    .run();
  const key = `event_message:${messageId}`;
  const version = await runtime.db
    .prepare(
      "SELECT revision FROM activity_read_state WHERE recipient_id='bob' AND event_key=?",
    )
    .bind(key)
    .first<number>('revision');
  expect(await activity('bob')).toEqual([]);
  expect(await unread('bob')).toBe(0);
  const log = (await (
    await runtime.request('bob', `/api/events/${id}/activity`)
  ).json()) as { items: { kind: string }[] };
  expect(log.items.map((item) => item.kind)).toEqual(['response']);
  await runtime.request('bob', '/api/notifications/read', 'POST', {
    items: [{ key, version }],
  });
  expect(
    await runtime.db
      .prepare(
        "SELECT is_read FROM activity_read_state WHERE recipient_id='bob' AND event_key=?",
      )
      .bind(key)
      .first('is_read'),
  ).toBe(0);
});

it('limits update blasts to the chosen answers while hosts hear every blast', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'maybe', token);
  await respond('david', id, 'declined', token);
  await connect('alice', 'carol');
  const path = `/api/events/${id}/update-blasts`;
  for (const audience of [
    [],
    ['bogus'],
    ['going', 'going'],
    'going',
    ['going', 'maybe', 'declined', 'going'],
  ])
    expect(
      (
        await runtime.request('alice', path, 'POST', {
          id: crypto.randomUUID(),
          body: 'Door code',
          audience,
        })
      ).status,
    ).toBe(400);
  const input = {
    id: crypto.randomUUID(),
    body: 'Door code 4417',
    audience: ['going'],
  };
  const results = await Promise.all([
    runtime.request('alice', path, 'POST', input),
    runtime.request('alice', path, 'POST', input),
  ]);
  expect(results.map((result) => result.status)).toEqual([200, 200]);
  // A retry cannot widen the audience of a blast already sent.
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        ...input,
        audience: ['going', 'maybe'],
      })
    ).status,
  ).toBe(409);
  const key = `event_message:${input.id}`;
  expect((await activity('bob')).map((item) => item.key)).toContain(key);
  for (const actor of ['carol', 'david'])
    expect((await activity(actor)).map((item) => item.key)).not.toContain(key);
  const log = async (actor: string) =>
    (
      (await (
        await runtime.request(actor, `/api/events/${id}/activity`)
      ).json()) as {
        items: { id: string | null; blast: boolean; audience: string[] }[];
      }
    ).items.filter((item) => item.id === input.id);
  expect(await log('alice')).toEqual([
    expect.objectContaining({ blast: true, audience: ['going'] }),
  ]);
  expect(await log('bob')).toHaveLength(1);
  expect(await log('carol')).toEqual([]);
  expect(await log('david')).toEqual([]);
  // Visibility follows the current answer.
  await respond('carol', id, 'going');
  expect(await log('carol')).toHaveLength(1);
  // A co-host hears every blast, whatever its audience.
  await runtime.request('alice', `/api/events/${id}/hosts`, 'POST', {
    userId: 'carol',
  });
  await runtime.request('carol', `/api/events/${id}/hosting`, 'POST');
  const maybe = {
    id: crypto.randomUUID(),
    body: 'Maybes: we have room',
    audience: ['maybe'],
  };
  expect((await runtime.request('alice', path, 'POST', maybe)).status).toBe(
    200,
  );
  expect((await activity('carol')).map((item) => item.key)).toContain(
    `event_message:${maybe.id}`,
  );
  expect((await activity('bob')).map((item) => item.key)).not.toContain(
    `event_message:${maybe.id}`,
  );
  // Choosing every answer is the same as everyone who answered.
  const everyone = {
    id: crypto.randomUUID(),
    body: 'See you soon',
    audience: ['declined', 'maybe', 'going'],
  };
  expect((await runtime.request('alice', path, 'POST', everyone)).status).toBe(
    200,
  );
  expect(
    await runtime.db
      .prepare('SELECT audience FROM event_message WHERE id=?')
      .bind(everyone.id)
      .first('audience'),
  ).toBeNull();
  for (const actor of ['bob', 'david'])
    expect((await activity(actor)).map((item) => item.key)).toContain(
      `event_message:${everyone.id}`,
    );
});

it('stages, attaches and authorizes message photos, and cleans them up with the message or event', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await respond('carol', id, 'going', token);
  await open('david', token);
  const db = runtime.db as unknown as D1Database;
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  const output = readFileSync('tests/fixtures/photos/still.webp');
  const env = {
    DB: db,
    PHOTOS: bucket,
    IMAGES: {
      info: async () => ({
        format: 'image/webp',
        width: 120,
        height: 80,
        fileSize: output.length,
      }),
      input: () => ({
        transform: () => ({
          output: async () => ({ response: () => new Response(output) }),
        }),
      }),
    },
  } as unknown as Env;
  const stage = (actor: string, upload = crypto.randomUUID()) =>
    saveMessagePhoto(
      env,
      actor,
      id,
      upload,
      new Request('http://localhost/upload', {
        method: 'PUT',
        body: readFileSync('tests/fixtures/photos/still.png'),
      }),
    );
  // Opening the link is not enough to post.
  expect(await stage('david')).toBe('missing');
  const upload = crypto.randomUUID();
  expect(await stage('bob', upload)).toBe('done');
  expect(await stage('bob', upload)).toBe('done');
  const post = (actor: string, body: Record<string, unknown>) =>
    runtime.request(actor, `/api/events/${id}/messages`, 'POST', body);
  expect(
    (await post('bob', { id: crypto.randomUUID(), body: '  ' })).status,
  ).toBe(400);
  // An upload belongs to its uploader.
  expect(
    (await post('alice', { id: crypto.randomUUID(), body: '', photo: upload }))
      .status,
  ).toBe(409);
  const messageId = crypto.randomUUID();
  const input = { id: messageId, body: '', photo: upload };
  expect((await post('bob', input)).status).toBe(200);
  expect((await post('bob', input)).status).toBe(200);
  // One photo, one message.
  expect(
    (
      await post('bob', {
        id: crypto.randomUUID(),
        body: 'Again',
        photo: upload,
      })
    ).status,
  ).toBe(409);
  const key = (await db
    .prepare('SELECT photo_key FROM event_message WHERE id=?')
    .bind(messageId)
    .first('photo_key')) as string;
  expect(key).toMatch(/^events\/messages\//);
  expect(
    await db
      .prepare('SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key=?')
      .bind(key)
      .first('n'),
  ).toBe(0);
  const log = (await (
    await runtime.request('alice', `/api/events/${id}/activity`)
  ).json()) as { items: Record<string, unknown>[] };
  expect(log.items.find((item) => item.id === messageId)).toMatchObject({
    kind: 'message',
    body: '',
    photo: {
      url: `/media/events/${id}/messages/${messageId}`,
      width: 120,
      height: 80,
    },
  });
  const media = (actor: string | null) =>
    runtime.request(actor, `/media/events/${id}/messages/${messageId}`);
  for (const actor of ['alice', 'bob', 'carol'])
    expect((await media(actor)).status).toBe(200);
  expect((await media('david')).status).toBe(404);
  expect((await media(null)).status).toBe(404);
  await db.prepare("INSERT INTO block VALUES('carol','bob',1)").run();
  expect((await media('carol')).status).toBe(404);
  await db.prepare('DELETE FROM block').run();
  // A photo staged too long ago must be chosen again.
  const stale = crypto.randomUUID();
  expect(await stage('carol', stale)).toBe('done');
  await db
    .prepare('UPDATE event_photo_upload SET created_at=? WHERE id=?')
    .bind(Date.now() - 51 * 60 * 1000, stale)
    .run();
  expect(
    (await post('carol', { id: crypto.randomUUID(), body: '', photo: stale }))
      .status,
  ).toBe(409);
  // Deleting the message ends access and queues the photo for removal.
  expect(
    (
      await runtime.request(
        'alice',
        `/api/events/${id}/messages/${messageId}`,
        'DELETE',
      )
    ).status,
  ).toBe(200);
  expect((await media('bob')).status).toBe(404);
  await db.prepare('UPDATE photo_cleanup SET not_before=0').run();
  for (let pass = 0; pass < 3; pass++)
    await cleanupEvents(db, bucket as unknown as R2Bucket);
  expect(await bucket.get(key)).toBeNull();
  expect(
    await db
      .prepare('SELECT COUNT(*) AS n FROM stored_object WHERE object_key=?')
      .bind(key)
      .first('n'),
  ).toBe(0);
  // Deleting the event queues every remaining message photo.
  const second = crypto.randomUUID();
  expect(await stage('carol', second)).toBe('done');
  const secondMessage = crypto.randomUUID();
  expect(
    (await post('carol', { id: secondMessage, body: 'Hi', photo: second }))
      .status,
  ).toBe(200);
  const secondKey = await db
    .prepare('SELECT photo_key FROM event_message WHERE id=?')
    .bind(secondMessage)
    .first('photo_key');
  expect(await deleteEvent(db, 'alice', id)).toBe(true);
  expect(
    await db
      .prepare('SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key=?')
      .bind(secondKey)
      .first('n'),
  ).toBe(1);
});

it('sends retry-safe update blasts to all participants, enforcing host access', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'declined', token);
  await respond('david', id, 'maybe', token);
  await open('carol', token);
  const path = `/api/events/${id}/update-blasts`;
  const input = { id: crypto.randomUUID(), body: '  Bring a jacket  ' };
  // Answered guests, link viewers, pending hosts and signed-out users cannot blast.
  for (const actor of ['bob', 'carol', 'david'])
    expect((await runtime.request(actor, path, 'POST', input)).status).toBe(
      409,
    );
  expect((await runtime.request(null, path, 'POST', input)).status).toBe(401);
  await connect('alice', 'carol');
  await runtime.request('alice', `/api/events/${id}/hosts`, 'POST', {
    userId: 'carol',
  });
  expect((await runtime.request('carol', path, 'POST', input)).status).toBe(
    409,
  );
  for (const body of ['', 'x'.repeat(2001)])
    expect(
      (await runtime.request('alice', path, 'POST', { ...input, body })).status,
    ).toBe(400);
  const results = await Promise.all([
    runtime.request('alice', path, 'POST', input),
    runtime.request('alice', path, 'POST', input),
  ]);
  expect(results.map((result) => result.status)).toEqual([200, 200]);
  for (const actor of ['bob', 'david']) {
    expect(await activity(actor)).toEqual([
      expect.objectContaining({
        body: 'Bring a jacket',
        unread: true,
        key: `event_message:${input.id}`,
      }),
    ]);
    expect(await unread(actor)).toBe(1);
  }
  expect(
    (await activity('carol')).filter((item) => item.eventId === id),
  ).toEqual([]);
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        ...input,
        body: 'Different message',
      })
    ).status,
  ).toBe(409);
  expect(
    (await runtime.request('carol', `/api/events/${id}/hosting`, 'POST'))
      .status,
  ).toBe(200);
  const cohostInput = { id: crypto.randomUUID(), body: 'Doors are open' };
  expect(
    (await runtime.request('carol', path, 'POST', cohostInput)).status,
  ).toBe(200);
  expect((await activity('alice'))[0]).toMatchObject({
    body: 'Doors are open',
  });
  await runtime.request('alice', `/api/events/${id}/hosts/carol`, 'DELETE');
  expect(
    (await runtime.request('carol', path, 'POST', cohostInput)).status,
  ).toBe(409);
  // Let earlier email finish before the block, which would stop it.
  await expect.poll(queuedEmails, { timeout: 5000 }).toBe(0);
  // Creator blocks hide already-sent blasts and their future email.
  await runtime.db.prepare("INSERT INTO block VALUES('bob','alice',1)").run();
  expect(await activity('bob')).toEqual([]);
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        id: crypto.randomUUID(),
        body: 'Another update',
      })
    ).status,
  ).toBe(200);
  expect(await activity('bob')).toEqual([]);
  await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
    messageId: crypto.randomUUID(),
  });
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        id: crypto.randomUUID(),
        body: 'Too late',
      })
    ).status,
  ).toBe(409);
  // One email per recipient per blast, including the sender's copy, despite
  // the concurrent retry, and cancellation is emailed by default.
  await expect.poll(() => sent.length, { timeout: 5000 }).toBe(10);
  await expect.poll(queuedEmails, { timeout: 5000 }).toBe(0);
  const received = (body: string) =>
    sent
      .filter((email) => email.text.includes(body))
      .flatMap((email) => email.to)
      .sort();
  expect(received('Bring a jacket')).toEqual([
    'alice@example.com',
    'bob@example.com',
    'david@example.com',
  ]);
  expect(received('Doors are open')).toEqual([
    'alice@example.com',
    'bob@example.com',
    'carol@example.com',
    'david@example.com',
  ]);
  expect(received('Another update')).toEqual([
    'alice@example.com',
    'david@example.com',
  ]);
  // bob blocked the creator, so the send recheck drops his queued copy.
  expect(
    sent
      .filter((email) => email.subject.includes('cancelled'))
      .flatMap((email) => email.to)
      .sort(),
  ).toEqual(['david@example.com']);
  expect(sent.every((email) => email.bcc.length === 0)).toBe(true);
});

async function queuedEmails() {
  return runtime.db
    .prepare('SELECT COUNT(*) AS n FROM email_delivery')
    .first<number>('n');
}
async function cron() {
  expect(
    (await (await runtime.worker.getWorker()).scheduled({ cron: '* * * * *' }))
      .outcome,
  ).toBe('ok');
}
async function setEmail(actor: string, category: string, email: boolean) {
  const response = await runtime.request(
    actor,
    '/api/notifications/preferences',
    'PUT',
    { category, push: true, email },
  );
  expect(response.status).toBe(200);
}

it('emails update blasts at most once to recipients who still allow and can see them', async () => {
  const { id, token } = await event();
  for (const [actor, status] of [
    ['bob', 'going'],
    ['carol', 'going'],
    ['david', 'maybe'],
  ])
    await respond(actor, id, status, token);
  await setEmail('david', 'update_blast', false);

  // A rejected email is released for a later attempt, rechecking recipients.
  mailStatus = 500;
  const path = `/api/events/${id}/update-blasts`;
  const blast = { id: crypto.randomUUID(), body: 'Doors at 7' };
  expect((await runtime.request('alice', path, 'POST', blast)).status).toBe(
    200,
  );
  await expect
    .poll(
      () =>
        runtime.db
          .prepare(
            'SELECT COUNT(*) AS n FROM email_delivery WHERE attempts=1 AND lease IS NULL',
          )
          .first('n'),
      { timeout: 5000 },
    )
    .toBe(3);
  expect(sent.map((email) => email.to[0]).sort()).toEqual([
    'alice@example.com',
    'bob@example.com',
    'carol@example.com',
  ]);
  sent = [];
  mailStatus = 200;
  await runtime.db.prepare("INSERT INTO block VALUES('carol','alice',1)").run();
  await runtime.db.prepare('UPDATE email_delivery SET available_at=0').run();
  await cron();
  expect(sent.map((email) => email.to[0]).sort()).toEqual([
    'alice@example.com',
    'bob@example.com',
  ]);
  const guest = sent.find((email) => email.to[0] === 'bob@example.com')!;
  expect(guest.subject).toBe('Update from Alice: Dinner');
  expect(guest.text).toContain('Doors at 7');
  expect(guest.text).toContain(`http://localhost:8787/#event/${id}`);
  expect(guest.text).not.toContain(token);
  const copy = sent.find((email) => email.to[0] === 'alice@example.com')!;
  expect(copy.text).toContain('You sent this update blast about Dinner.');
  expect(await queuedEmails()).toBe(0);
  await cron();
  expect(sent).toHaveLength(2);

  // An ordinary message's ID cannot be reused to send a blast, or vice versa.
  const ordinary = { id: crypto.randomUUID(), body: 'Just a message' };
  expect(
    (
      await runtime.request(
        'alice',
        `/api/events/${id}/messages`,
        'POST',
        ordinary,
      )
    ).status,
  ).toBe(200);
  expect((await runtime.request('alice', path, 'POST', ordinary)).status).toBe(
    409,
  );
  expect(
    (
      await runtime.request(
        'alice',
        `/api/events/${id}/messages`,
        'POST',
        blast,
      )
    ).status,
  ).toBe(409);

  // A dispatcher that stopped after claiming may already have sent, so its
  // abandoned claim is dropped rather than sent again.
  mailStatus = 500;
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        id: crypto.randomUUID(),
        body: 'Parking is behind the building',
      })
    ).status,
  ).toBe(200);
  await expect
    .poll(
      () =>
        runtime.db
          .prepare(
            'SELECT COUNT(*) AS n FROM email_delivery WHERE attempts=1 AND lease IS NULL',
          )
          .first('n'),
      { timeout: 5000 },
    )
    .toBe(2);
  sent = [];
  mailStatus = 200;
  await runtime.db
    .prepare(
      "UPDATE email_delivery SET lease='stopped',lease_until=1,available_at=0",
    )
    .run();
  await cron();
  expect(sent).toEqual([]);
  expect(await queuedEmails()).toBe(0);

  // Each event sends three blasts a day; ordinary messages are unaffected.
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        id: crypto.randomUUID(),
        body: 'Third update',
      })
    ).status,
  ).toBe(200);
  await expect.poll(() => sent.length, { timeout: 5000 }).toBe(2);
  const limited = await runtime.request('alice', path, 'POST', {
    id: crypto.randomUUID(),
    body: 'Fourth update',
  });
  expect(limited.status).toBe(409);
  expect(await limited.json()).toMatchObject({
    error: expect.stringContaining('3 a day per event'),
  });
  expect(
    (
      await runtime.request('alice', `/api/events/${id}/messages`, 'POST', {
        id: crypto.randomUUID(),
        body: 'Ordinary message',
      })
    ).status,
  ).toBe(200);
});

it('rolls back an update blast when Activity fan-out fails and enforces the shared daily message limit', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  const path = `/api/events/${id}/update-blasts`;
  const input = { id: crypto.randomUUID(), body: 'Doors at 7' };
  await runtime.db.exec(
    "CREATE TRIGGER fail_blast BEFORE INSERT ON activity_source WHEN NEW.kind='event_message' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;",
  );
  expect((await runtime.request('alice', path, 'POST', input)).status).toBe(
    500,
  );
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_message WHERE id=?')
      .bind(input.id)
      .first('n'),
  ).toBe(0);
  expect(await activity('bob')).toEqual([]);
  expect(await queuedEmails()).toBe(0);
  await runtime.db.exec('DROP TRIGGER fail_blast');
  expect((await runtime.request('alice', path, 'POST', input)).status).toBe(
    200,
  );
  await runtime.db.batch(
    Array.from({ length: 99 }, () =>
      runtime.db
        .prepare(
          "INSERT INTO event_message(id,event_id,user_id,kind,body,created_at) VALUES(?,?,'alice','message','synthetic',?)",
        )
        .bind(crypto.randomUUID(), id, Date.now()),
    ),
  );
  expect((await runtime.request('alice', path, 'POST', input)).status).toBe(
    200,
  );
  expect(
    (
      await runtime.request('alice', path, 'POST', {
        ...input,
        id: crypto.randomUUID(),
      })
    ).status,
  ).toBe(409);
});

it('lets people join only by signing in through an event link, recording the link', async () => {
  const { id, token } = await event();
  const linkId = await linkVersion(id);
  const requestEmail = (email: string, eventLink: string = token) =>
    runtime.request(
      null,
      '/api/auth/sign-in/magic-link',
      'POST',
      {
        email,
        callbackURL: `/#event/${id}`,
        errorCallbackURL: '/?error=event',
        metadata: { eventLink },
      },
      { 'CF-Connecting-IP': `192.0.2.${++ip}` },
    );
  const verify = async (message = sent.at(-1)!) => {
    const url = new URL(message.text.match(/https?:\/\/\S+/)![0]);
    return runtime.worker.dispatchFetch(url.toString(), {
      headers: { 'CF-Connecting-IP': `192.0.2.${++ip}` },
      redirect: 'manual',
    });
  };
  const as =
    (cookie: string) =>
    (path: string, init: { method?: string; body?: string } = {}) =>
      runtime.worker.dispatchFetch(`http://localhost:8787${path}`, {
        ...init,
        headers: {
          Cookie: cookie,
          Origin: 'http://localhost:8787',
          'Content-Type': 'application/json',
        },
      });
  // Without an event link, nobody new can request an email.
  expect(
    (
      await runtime.request(null, '/api/auth/sign-in/magic-link', 'POST', {
        email: 'erin@example.com',
        callbackURL: '/',
      })
    ).status,
  ).toBe(403);
  expect((await requestEmail('erin@example.com', 'x'.repeat(48))).status).toBe(
    403,
  );
  expect(sent).toHaveLength(0);
  expect((await requestEmail('erin@example.com')).status).toBe(200);
  const verified = await verify();
  expect(verified.status).toBe(302);
  expect(verified.headers.get('Location')).toBe(
    `http://localhost:8787/#event/${id}`,
  );
  const asErin = as(verified.headers.get('Set-Cookie')!.split(';')[0]);
  expect(
    await runtime.db
      .prepare(
        `SELECT m.invited_by AS inviter,i.kind,i.event_id AS eventId,i.event_link_id AS linkId,
        a.link_id AS opened FROM user u JOIN membership m ON m.user_id=u.id
        JOIN invitation i ON i.id=m.invitation_id JOIN event_access a ON a.user_id=u.id
        WHERE u.email='erin@example.com'`,
      )
      .first(),
  ).toEqual({
    inviter: 'alice',
    kind: 'shared',
    eventId: id,
    linkId,
    opened: linkId,
  });
  // New members give only a name; a unique username is generated.
  expect(await (await asErin('/api/bootstrap')).json()).toMatchObject({
    profile: null,
  });
  const name = (displayName: string, member = asErin) =>
    member('/api/people/self', {
      method: 'PUT',
      body: JSON.stringify({ displayName }),
    });
  expect((await name('Érin Example')).status).toBe(200);
  expect(await (await asErin('/api/bootstrap')).json()).toMatchObject({
    profile: {
      handle: 'erin_example',
      displayName: 'Érin Example',
      bio: '',
      hasAvatar: 0,
    },
  });
  // Changing the name keeps the generated username.
  expect(await (await name('Erin E')).json()).toMatchObject({
    profile: { handle: 'erin_example', displayName: 'Erin E' },
  });
  expect(await (await asErin(`/api/events/${id}`)).json()).toMatchObject({
    event: { counts: null, viewer: { response: null } },
  });
  expect(
    (
      await asErin(`/api/events/${id}/response`, {
        method: 'POST',
        body: JSON.stringify({ status: 'going' }),
      })
    ).status,
  ).toBe(200);
  expect((await asErin('/api/posts')).status).toBe(409);
  expect(
    (await activity('alice')).map((item) => [item.kind, item.displayName]),
  ).toEqual([['event_response', 'Erin E']]);
  expect(
    await runtime.db.prepare('SELECT COUNT(*) AS n FROM follow').first('n'),
  ).toBe(0);

  // The same name gets a different hidden username.
  await requestEmail('erin2@example.com');
  const asErin2 = as((await verify()).headers.get('Set-Cookie')!.split(';')[0]);
  expect((await name('Erin Example', asErin2)).status).toBe(200);
  expect(
    (
      (await (await asErin2('/api/bootstrap')).json()) as {
        profile: { handle: string };
      }
    ).profile.handle,
  ).toMatch(/^erin_example_[a-z0-9]{1,5}$/);

  // Existing members sign in through the link without new provenance.
  const before = await runtime.db
    .prepare("SELECT invitation_id FROM membership WHERE user_id='bob'")
    .first('invitation_id');
  expect((await requestEmail('bob@example.com')).status).toBe(200);
  expect((await verify()).status).toBe(302);
  expect(
    await runtime.db
      .prepare(
        "SELECT a.link_id AS opened,m.invitation_id AS invitation FROM event_access a JOIN membership m ON m.user_id=a.user_id WHERE a.user_id='bob'",
      )
      .first(),
  ).toEqual({ opened: linkId, invitation: before });

  // A new link version before verification rejects the pending email.
  await requestEmail('frank@example.com');
  await newLinkVersion(id);
  const rejected = await verify();
  expect(rejected.headers.get('Location')).toBe(`/?error=event#event/${token}`);
  expect(
    await runtime.db
      .prepare(
        "SELECT 1 FROM membership m JOIN user u ON u.id=m.user_id WHERE u.email='frank@example.com'",
      )
      .first(),
  ).toBeNull();
  // The joins through the old version stay attributed to it.
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM invitation WHERE event_link_id=?')
      .bind(linkId)
      .first('n'),
  ).toBe(2);

  // Closed events send no email to new people; members can still sign in.
  const other = await event();
  await runtime.request('alice', `/api/events/${other.id}/cancel`, 'POST', {
    messageId: crypto.randomUUID(),
  });
  expect(await check(other.token)).toMatchObject({ id: other.id, open: false });
  expect((await requestEmail('gina@example.com', other.token)).status).toBe(
    403,
  );
  expect((await requestEmail('bob@example.com', other.token)).status).toBe(200);
});

it('deletes an event for everyone, revokes warm media and activity, and cleans up its cover', async () => {
  const { id, token } = await event();
  const version = await linkVersion(id);
  await respond('bob', id, 'going', token);
  await open('david', token);
  await message('alice', id, 'Dinner is ready');
  expect(await activity('bob')).toHaveLength(1);
  expect(await unread('bob')).toBe(1);
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  const keys = [`events/${id}.webp`, `events/${id}-thumb.webp`];
  for (const key of keys) await bucket.put(key, new Uint8Array([1, 2, 3]));
  for (const size of ['', '?size=thumb']) {
    const photo = await runtime.request('bob', `/media/events/${id}${size}`);
    expect(photo.status).toBe(200);
    await photo.arrayBuffer();
  }
  const cache = await (
    await runtime.worker.getCaches()
  ).open('slowmass-private-images-v1');
  for (const key of keys)
    await expect
      .poll(async () =>
        Boolean(
          await cache.match(
            `http://localhost:8787/media/_objects/${encodeURIComponent(key)}`,
          ),
        ),
      )
      .toBe(true);

  const remove = () => runtime.request('alice', `/api/events/${id}`, 'DELETE');
  expect(
    (await Promise.all([remove(), remove()])).map((r) => r.status),
  ).toEqual([200, 200]);
  for (const actor of ['alice', 'bob', 'david']) {
    expect((await runtime.request(actor, `/api/events/${id}`)).status).toBe(
      404,
    );
    expect(
      (await runtime.request(actor, `/api/events/${id}/calendar.ics`)).status,
    ).toBe(404);
    expect(await (await runtime.request(actor, '/api/events')).json()).toEqual({
      items: [],
      next: null,
    });
    expect(await activity(actor)).toEqual([]);
    expect(await unread(actor)).toBe(0);
  }
  for (const size of ['', '?size=thumb'])
    expect(
      (await runtime.request('bob', `/media/events/${id}${size}`)).status,
    ).toBe(404);
  expect(
    (await runtime.request(null, '/api/event-link/photo', 'POST', { token }))
      .status,
  ).toBe(404);
  expect(await check(token)).toBeNull();
  expect((await open('bob', token)).status).toBe(404);
  expect((await respond('bob', id, 'maybe')).status).toBe(409);
  expect((await message('alice', id, 'Too late')).response.status).toBe(409);
  expect(
    await (
      await runtime.request('bob', `/api/events/${id}/guests?status=going`)
    ).json(),
  ).toEqual({ items: [], next: null });
  expect(
    await (await runtime.request('bob', `/api/events/${id}/activity`)).json(),
  ).toEqual({ items: [], next: null });
  expect(
    await runtime.db
      .prepare(
        'SELECT state,title,description,location,object_key,thumbnail_key,link_encrypted,link_id FROM event WHERE id=?',
      )
      .bind(id)
      .first(),
  ).toEqual({
    state: 'deleted',
    title: 'Deleted event',
    description: '',
    location: '',
    object_key: null,
    thumbnail_key: null,
    link_encrypted: null,
    link_id: version,
  });
  expect(
    (
      await runtime.db
        .prepare(
          "SELECT object_key FROM photo_cleanup WHERE object_key LIKE 'events/%' ORDER BY object_key",
        )
        .all()
    ).results,
  ).toEqual([...keys].sort().map((object_key) => ({ object_key })));
  await cleanupEvents(
    runtime.db as unknown as D1Database,
    bucket as unknown as R2Bucket,
  );
  for (const key of keys) expect(await bucket.get(key)).toBeNull();
  expect((await remove()).status).toBe(200);
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key LIKE 'events/%'",
      )
      .first('n'),
  ).toBe(0);
});

it('allows only the active creator to delete, including after cancellation or the event ends', async () => {
  const { id, token } = await event();
  const remove = (actor: string | null) =>
    runtime.request(actor, `/api/events/${id}`, 'DELETE');
  expect((await remove(null)).status).toBe(401);
  expect((await remove('carol')).status).toBe(404);
  await respond('bob', id, 'going', token);
  expect((await remove('bob')).status).toBe(404);
  await connect('alice', 'bob');
  await runtime.request('alice', `/api/events/${id}/hosts`, 'POST', {
    userId: 'bob',
  });
  expect((await remove('bob')).status).toBe(404);
  expect(
    (await runtime.request('bob', `/api/events/${id}/hosting`, 'POST')).status,
  ).toBe(200);
  expect((await remove('bob')).status).toBe(404);
  await runtime.request('alice', `/api/events/${id}/hosts/bob`, 'DELETE');
  expect((await remove('bob')).status).toBe(404);
  await runtime.db.prepare("INSERT INTO block VALUES('alice','bob',1)").run();
  expect((await remove('bob')).status).toBe(404);
  expect(
    (
      await runtime.request('alice', `/api/events/${id}`, 'DELETE', undefined, {
        Origin: 'https://elsewhere.example',
      })
    ).status,
  ).toBe(403);
  expect(
    await runtime.db
      .prepare('SELECT state FROM event WHERE id=?')
      .bind(id)
      .first('state'),
  ).toBe('published');
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key LIKE 'events/%'",
      )
      .first('n'),
  ).toBe(0);

  expect(
    (
      await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
        messageId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(200);
  expect((await remove('alice')).status).toBe(200);
  const past = await event(details({ startsAt: Date.now() - 2 * day }));
  expect(
    (await runtime.request('alice', `/api/events/${past.id}`, 'DELETE')).status,
  ).toBe(200);
  expect(
    await (await runtime.request('alice', '/api/events?when=past')).json(),
  ).toEqual({ items: [], next: null });
  const pending = await draft();
  expect(
    (await runtime.request('alice', `/api/events/${pending.id}`, 'DELETE'))
      .status,
  ).toBe(200);

  await runtime.db
    .prepare("UPDATE session SET expiresAt='2000-01-01' WHERE userId='alice'")
    .run();
  expect((await remove('alice')).status).toBe(401);
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='alice'")
    .run();
  expect(
    await deleteEvent(runtime.db as unknown as D1Database, 'alice', id),
  ).toBe(false);
});

it('rolls back deletion and media cleanup intent together when the write fails', async () => {
  const { id } = await event();
  await runtime.db
    .prepare(
      "CREATE TRIGGER fail_event_delete BEFORE UPDATE OF state ON event WHEN NEW.state='deleted' BEGIN SELECT RAISE(ABORT,'synthetic_delete_failure'); END",
    )
    .run();
  await expect(
    deleteEvent(runtime.db as unknown as D1Database, 'alice', id),
  ).rejects.toThrow('synthetic_delete_failure');
  expect((await runtime.request('alice', `/api/events/${id}`)).status).toBe(
    200,
  );
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key LIKE 'events/%'",
      )
      .first('n'),
  ).toBe(0);
  await runtime.db.prepare('DROP TRIGGER fail_event_delete').run();
  expect(
    (await runtime.request('alice', `/api/events/${id}`, 'DELETE')).status,
  ).toBe(200);
});

it('preserves admitted members and link provenance but rejects pending sign-ins after deletion', async () => {
  const { id, token } = await event();
  const requestEmail = (email: string) =>
    runtime.request(
      null,
      '/api/auth/sign-in/magic-link',
      'POST',
      {
        email,
        callbackURL: `/#event/${id}`,
        errorCallbackURL: '/?error=event',
        metadata: { eventLink: token },
      },
      { 'CF-Connecting-IP': `192.0.2.${++ip}` },
    );
  const verify = () =>
    runtime.worker.dispatchFetch(
      new URL(sent.at(-1)!.text.match(/https?:\/\/\S+/)![0]).toString(),
      {
        headers: { 'CF-Connecting-IP': `192.0.2.${++ip}` },
        redirect: 'manual',
      },
    );
  expect((await requestEmail('joined@example.com')).status).toBe(200);
  expect((await verify()).status).toBe(302);
  const snapshot = async () => ({
    invitations: (
      await runtime.db
        .prepare('SELECT * FROM invitation WHERE event_id=?')
        .bind(id)
        .all()
    ).results,
    memberships: (
      await runtime.db
        .prepare('SELECT * FROM membership ORDER BY user_id')
        .all()
    ).results,
    link: await runtime.db
      .prepare(
        'SELECT creator_id,link_id,link_hash,created_at FROM event WHERE id=?',
      )
      .bind(id)
      .first(),
  });
  const before = await snapshot();
  expect(before.invitations).toHaveLength(1);
  expect((await requestEmail('pending@example.com')).status).toBe(200);
  expect(
    (await runtime.request('alice', `/api/events/${id}`, 'DELETE')).status,
  ).toBe(200);
  expect((await verify()).headers.get('Location')).toBe(
    `/?error=event#event/${token}`,
  );
  expect(await snapshot()).toEqual(before);
  expect((await requestEmail('new@example.com')).status).toBe(403);
  expect(
    await runtime.db
      .prepare(
        "SELECT 1 FROM membership m JOIN user u ON u.id=m.user_id WHERE u.email='pending@example.com'",
      )
      .first(),
  ).toBeNull();
});

it('removes events, answers and messages with account deletion', async () => {
  const { id, token } = await event();
  await respond('bob', id, 'going', token);
  await message('bob', id, 'Hello');
  const { messageId } = await message('alice', id, 'Welcome');
  await likeEntry('bob', id, `m:${messageId}`);
  expect(await activity('alice')).toHaveLength(2);
  const remove = (actor: string) =>
    runtime.request(actor, '/api/me', 'DELETE', { confirmation: 'DELETE' });
  expect((await remove('bob')).status).toBe(200);
  const db = runtime.db as unknown as D1Database;
  await cleanupAccounts(db);
  expect(await activity('alice')).toEqual([]);
  expect(
    await runtime.db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM event_response WHERE user_id='bob') AS answers,(SELECT COUNT(*) FROM event_access WHERE user_id='bob') AS opened,(SELECT COUNT(*) FROM event_message WHERE user_id='bob' AND deleted_at IS NULL) AS messages,(SELECT COUNT(*) FROM event_activity_like) AS likes",
      )
      .first(),
  ).toEqual({ answers: 0, opened: 0, messages: 0, likes: 0 });
  await respond('carol', id, 'going', token);
  expect((await remove('alice')).status).toBe(200);
  expect((await runtime.request('carol', `/api/events/${id}`)).status).toBe(
    404,
  );
  await cleanupAccounts(db);
  expect(
    await runtime.db
      .prepare(
        'SELECT state,title,object_key AS key,link_encrypted AS link FROM event WHERE id=?',
      )
      .bind(id)
      .first(),
  ).toEqual({
    state: 'deleted',
    title: 'Deleted event',
    key: null,
    link: null,
  });
  expect(
    await runtime.db
      .prepare(
        "SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key LIKE 'events/%'",
      )
      .first('n'),
  ).toBe(2);
  // Abandoned drafts expire after a day.
  const stale = await draft('carol');
  await runtime.db
    .prepare('UPDATE event SET created_at=? WHERE id=?')
    .bind(Date.now() - 2 * day, stale.id)
    .run();
  await cleanupEvents(
    db,
    (await runtime.worker.getR2Bucket('PHOTOS')) as unknown as R2Bucket,
  );
  expect(
    await runtime.db
      .prepare('SELECT state FROM event WHERE id=?')
      .bind(stale.id)
      .first('state'),
  ).toBe('deleted');
});

it('processes cover photos for hosts and replaces them retry-safely', async () => {
  const images = await testRuntime(false, true);
  try {
    for (const id of ['alice', 'bob'])
      await images.request(id, '/api/people/self', 'PUT', {
        handle: id,
        displayName: id,
        bio: '',
      });
    await seedProfilePhotos(images.db);
    const id = crypto.randomUUID();
    expect(
      (
        await images.request('alice', '/api/events', 'POST', {
          id,
          ...details(),
        })
      ).status,
    ).toBe(200);
    const bytes = readFileSync('tests/fixtures/photos/oriented.jpg');
    const upload = (actor: string, key: string) =>
      images.request(
        actor,
        `/api/events/${id}/photo`,
        'PUT',
        new Blob([bytes], { type: 'image/jpeg' }),
        { 'Idempotency-Key': key, 'Content-Type': 'image/jpeg' },
      );
    const key = crypto.randomUUID();
    expect((await upload('bob', key)).status).toBe(404);
    expect((await upload('alice', key)).status).toBe(200);
    expect((await upload('alice', key)).status).toBe(200);
    const first = await images.db
      .prepare('SELECT state,object_key AS key,width FROM event WHERE id=?')
      .bind(id)
      .first<{ state: string; key: string; width: number }>();
    expect(first).toMatchObject({ state: 'published' });
    expect(first!.width).toBeGreaterThan(0);
    expect((await upload('alice', crypto.randomUUID())).status).toBe(200);
    expect(
      await images.db
        .prepare('SELECT 1 FROM photo_cleanup WHERE object_key=?')
        .bind(first!.key)
        .first(),
    ).not.toBeNull();
    expect((await images.request('alice', `/media/events/${id}`)).status).toBe(
      200,
    );
  } finally {
    await images.worker.dispose();
  }
});

it('drops cleanup entries for covers still in use so the queue keeps draining', async () => {
  const { id } = await event();
  const db = runtime.db as unknown as D1Database;
  const bucket = (await runtime.worker.getR2Bucket(
    'PHOTOS',
  )) as unknown as R2Bucket;
  const cover = `events/${id}.webp`;
  const thumbnail = `events/${id}-thumb.webp`;
  const orphan = `events/messages/${crypto.randomUUID()}.webp`;
  for (const key of [cover, orphan]) await bucket.put(key, 'synthetic');
  // Entries for the live cover sit ahead of a photo that is really due,
  // as a replacement that lost a race with cancellation once left them.
  await runtime.db
    .prepare(
      'INSERT INTO photo_cleanup(object_key,not_before) VALUES(?,-2),(?,-1),(?,0)',
    )
    .bind(cover, thumbnail, orphan)
    .run();
  await cleanupEvents(db, bucket);
  await cleanupEvents(db, bucket);
  expect(await bucket.get(cover)).not.toBeNull();
  expect(await bucket.get(orphan)).toBeNull();
  expect(
    await runtime.db
      .prepare(
        'SELECT COUNT(*) AS n FROM photo_cleanup WHERE object_key IN (?,?,?)',
      )
      .bind(cover, thumbnail, orphan)
      .first('n'),
  ).toBe(0);
  expect((await runtime.request('alice', `/media/events/${id}`)).status).toBe(
    200,
  );
});

it('authorizes preview cover bytes through the current link, including warm cache revocation', async () => {
  const { id, token } = await event(
    details({ startsAt: Date.UTC(2030, 0, 5, 3) }),
  );
  const bucket = await runtime.worker.getR2Bucket('PHOTOS');
  await bucket.put(`events/${id}-thumb.webp`, new Uint8Array([1, 2, 3]));
  const cover = (credential = token, actor: string | null = null) =>
    runtime.request(actor, '/api/event-link/photo', 'POST', {
      token: credential,
    });
  const preview = await check(token);
  expect(preview).toEqual({
    id,
    open: true,
    preview: {
      appearance: originalAppearance,
      title: 'Dinner',
      date: 'Friday, January 4, 2030',
      width: 4,
      height: 3,
    },
  });
  const response = await cover();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    new Uint8Array([1, 2, 3]),
  );
  const cache = await (
    await runtime.worker.getCaches()
  ).open('slowmass-private-images-v1');
  const cacheUrl = `http://localhost:8787/media/_objects/${encodeURIComponent(`events/${id}-thumb.webp`)}`;
  await expect
    .poll(async () => Boolean(await cache.match(cacheUrl)))
    .toBe(true);
  await bucket.delete(`events/${id}-thumb.webp`);
  const warm = await cover();
  expect(warm.status).toBe(200);
  expect(warm.headers.get('Server-Timing')).toContain('desc="hit"');
  await warm.arrayBuffer();
  expect((await cover('x'.repeat(48))).status).toBe(404);
  expect((await cover(id)).status).toBe(404);
  expect((await runtime.request(null, '/api/event-link/photo')).status).toBe(
    404,
  );
  expect(
    (
      await runtime.request(
        null,
        '/api/event-link/photo',
        'POST',
        { token },
        { Origin: 'https://elsewhere.example' },
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await runtime.request(null, '/api/event-link/photo', 'POST', {
        token: 'x'.repeat(1200),
      })
    ).status,
  ).toBe(413);
  // Reading a preview never creates an event-access row or membership.
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS n FROM event_access')
      .first('n'),
  ).toBe(0);
  await runtime.db
    .prepare(
      "INSERT INTO block(blocker_id,target_id,created_at) VALUES('alice','bob',?)",
    )
    .bind(Date.now())
    .run();
  expect((await cover(token, 'bob')).status).toBe(404);
  expect(
    await (
      await runtime.request('bob', '/api/event-link', 'POST', { token })
    ).json(),
  ).toEqual({ event: null });
  await runtime.db.prepare("DELETE FROM block WHERE target_id='bob'").run();
  // A replacement uses only the current processed cover.
  await bucket.put('events/replacement-thumb.webp', new Uint8Array([4, 5]));
  await runtime.db
    .prepare(
      "UPDATE event SET thumbnail_key='events/replacement-thumb.webp' WHERE id=?",
    )
    .bind(id)
    .run();
  expect(new Uint8Array(await (await cover()).arrayBuffer())).toEqual(
    new Uint8Array([4, 5]),
  );
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='alice'")
    .run();
  expect(await check(token)).toBeNull();
  expect((await cover()).status).toBe(404);
  await runtime.db
    .prepare("UPDATE membership SET status='active' WHERE user_id='alice'")
    .run();
  await newLinkVersion(id);
  expect(await check(token)).toBeNull();
  expect((await cover()).status).toBe(404);
});

it('keeps unpublished and deleted events out of previews and closes admission without leaking details', async () => {
  const { id, token } = await event();
  for (const state of ['pending', 'deleted']) {
    await runtime.db
      .prepare('UPDATE event SET state=? WHERE id=?')
      .bind(state, id)
      .run();
    expect(await check(token)).toBeNull();
    expect(
      (await runtime.request(null, '/api/event-link/photo', 'POST', { token }))
        .status,
    ).toBe(404);
  }
  await runtime.db
    .prepare("UPDATE event SET state='published',cancelled_at=? WHERE id=?")
    .bind(Date.now(), id)
    .run();
  expect(await check(token)).toMatchObject({
    open: false,
    preview: { title: 'Dinner' },
  });
  await runtime.db
    .prepare('UPDATE event SET cancelled_at=NULL,starts_at=? WHERE id=?')
    .bind(Date.now() - 2 * day, id)
    .run();
  expect(await check(token)).toMatchObject({ open: false });
  await runtime.db
    .prepare('UPDATE event SET starts_at=? WHERE id=?')
    .bind(Date.now() + day, id)
    .run();
  await runtime.db.prepare("DELETE FROM avatar WHERE user_id='alice'").run();
  expect(await check(token)).toMatchObject({ open: false });
});

it('exports a private calendar copy for hosts and event-only viewers without RSVP or invitation credentials', async () => {
  const startsAt = Date.UTC(2030, 2, 10, 9, 30);
  const { id, token, url } = await event(
    details({ startsAt, endsAt: startsAt + 7200000 }),
  );
  const path = `/api/events/${id}/calendar.ics`;
  expect((await runtime.request(null, path)).status).toBe(401);
  expect((await runtime.request('bob', path)).status).toBe(404);
  expect((await runtime.request('david', path)).status).toBe(404);
  await open('david', token);
  for (const actor of ['alice', 'david']) {
    const response = await runtime.request(actor, path);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'text/calendar; charset=utf-8',
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="slowmass-event.ics"',
    );
    const file = (await response.text()).replace(/\r\n /g, '');
    expect(file).toContain(`UID:${id}@localhost\r\n`);
    expect(file).toContain('SUMMARY:Dinner\r\n');
    expect(file).toContain(
      'DTSTART:20300310T093000Z\r\nDTEND:20300310T113000Z',
    );
    expect(file).toContain('LOCATION:1 Main St\r\n');
    expect(file).toContain('DESCRIPTION:Bring a dish');
    expect(file).toContain(`URL:http://localhost:8787/events/${id}\r\n`);
    expect(file).not.toContain(token);
    expect(file).not.toContain(url);
    expect(file).not.toContain('@example.com');
    expect(file).not.toContain('ATTENDEE:');
  }
  expect(
    await runtime.db
      .prepare('SELECT COUNT(*) AS count FROM event_response')
      .first('count'),
  ).toBe(0);
  const again = await runtime.request('david', path);
  expect(await again.text()).toContain(`UID:${id}@localhost`);
  await newLinkVersion(id);
  expect((await runtime.request('david', path)).status).toBe(404);
});

it('rechecks calendar access after blocks, removal, expired sessions and inactive membership', async () => {
  const { id, token } = await event();
  const path = `/api/events/${id}/calendar.ics`;
  await open('bob', token);
  expect((await runtime.request('bob', path)).status).toBe(200);
  for (const pair of [
    ['alice', 'bob'],
    ['bob', 'alice'],
  ]) {
    await runtime.db
      .prepare('INSERT INTO block VALUES(?,?,1)')
      .bind(...pair)
      .run();
    expect((await runtime.request('bob', path)).status).toBe(404);
    await runtime.db.prepare('DELETE FROM block').run();
  }
  await runtime.db
    .prepare("DELETE FROM event_access WHERE user_id='bob'")
    .run();
  expect((await runtime.request('bob', path)).status).toBe(404);
  await open('bob', token);
  await runtime.db
    .prepare("UPDATE membership SET status='disabled' WHERE user_id='alice'")
    .run();
  expect((await runtime.request('bob', path)).status).toBe(404);
  await runtime.db
    .prepare("UPDATE membership SET status='active' WHERE user_id='alice'")
    .run();
  await runtime.db
    .prepare("UPDATE session SET expiresAt=? WHERE userId='bob'")
    .bind(new Date(0).toISOString())
    .run();
  expect((await runtime.request('bob', path)).status).toBe(401);
});

it('does not export unpublished, deleted or cancelled events, including after a successful download', async () => {
  const { id } = await draft();
  const path = `/api/events/${id}/calendar.ics`;
  expect((await runtime.request('alice', path)).status).toBe(404);
  await publish(id);
  expect((await runtime.request('alice', path)).status).toBe(200);
  await runtime.request('alice', `/api/events/${id}/cancel`, 'POST', {
    messageId: crypto.randomUUID(),
  });
  expect((await runtime.request('alice', path)).status).toBe(404);
  const deleted = await event();
  await runtime.db
    .prepare("UPDATE event SET state='deleted' WHERE id=?")
    .bind(deleted.id)
    .run();
  expect(
    (await runtime.request('alice', `/api/events/${deleted.id}/calendar.ics`))
      .status,
  ).toBe(404);
});

it('paginates co-host connections without duplicates and enforces the host cap under concurrent invitations', async () => {
  const { id } = await event();
  const now = Date.now();
  for (let index = 0; index < 23; index++) {
    const userId = `member${String(index).padStart(2, '0')}`;
    await runtime.db.batch([
      runtime.db
        .prepare(
          'INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,1,?,?)',
        )
        .bind(userId, userId, `${userId}@example.com`, now, now),
      runtime.db
        .prepare(
          "INSERT INTO invitation(id,inviter_id,recipient_email,created_at,expires_at) VALUES(?,'alice',?,?,?)",
        )
        .bind(userId, `${userId}@example.com`, now, now + day),
      runtime.db
        .prepare(
          "INSERT INTO membership(user_id,invited_by,invitation_id,joined_at) VALUES(?,'alice',?,?)",
        )
        .bind(userId, userId, now),
      runtime.db
        .prepare(
          "INSERT INTO profile(user_id,handle,display_name,bio,created_at) VALUES(?,?,?,'',?)",
        )
        .bind(userId, userId, `Member ${index}`, now),
      runtime.db
        .prepare(
          'INSERT INTO avatar(user_id,object_key,width,height) VALUES(?,?,1,1)',
        )
        .bind(userId, `synthetic/${userId}`),
    ]);
    await connect('alice', userId);
    await connect(userId, 'alice');
  }
  const page = async (after = '') =>
    (await (
      await runtime.request(
        'alice',
        `/api/events/${id}/host-candidates?after=${after}`,
      )
    ).json()) as { items: { id: string }[]; next: string | null };
  const first = await page();
  expect(first.items).toHaveLength(20);
  const second = await page(first.next!);
  expect(second.items).toHaveLength(3);
  expect(second.next).toBeNull();
  expect(new Set([...first.items, ...second.items].map((p) => p.id)).size).toBe(
    23,
  );
  const add = (userId: string) =>
    runtime.request('alice', `/api/events/${id}/hosts`, 'POST', { userId });
  for (const member of first.items.slice(0, 8))
    expect((await add(member.id)).status).toBe(200);
  const race = await Promise.all([add('member08'), add('member09')]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await runtime.db
      .prepare(
        'SELECT COUNT(*) AS n FROM event_host_member_invite WHERE event_id=?',
      )
      .bind(id)
      .first('n'),
  ).toBe(9);
  // Failure midway through sharing rolls the invitation back too.
  await runtime.db
    .prepare("DELETE FROM event_host_member_invite WHERE user_id='member00'")
    .run();
  await runtime.db
    .prepare(
      "CREATE TRIGGER interrupt_host_share BEFORE INSERT ON event_access WHEN NEW.user_id='member10' BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END",
    )
    .run();
  expect((await add('member10')).status).toBe(500);
  expect(
    await runtime.db
      .prepare(
        "SELECT 1 FROM event_host_member_invite WHERE user_id='member10'",
      )
      .first(),
  ).toBeNull();
});

it('revokes pending hosting when its inviter leaves or the event link changes', async () => {
  const { id } = await event();
  const invite = (actor: string, userId: string) =>
    runtime.request(actor, `/api/events/${id}/hosts`, 'POST', { userId });
  const accept = (actor: string) =>
    runtime.request(actor, `/api/events/${id}/hosting`, 'POST');
  await connect('alice', 'bob');
  await connect('bob', 'carol');
  expect((await invite('alice', 'bob')).status).toBe(200);
  expect((await accept('bob')).status).toBe(200);
  expect((await invite('bob', 'carol')).status).toBe(200);
  expect(
    (await runtime.request('alice', `/api/events/${id}/hosts/bob`, 'DELETE'))
      .status,
  ).toBe(200);
  expect((await accept('carol')).status).toBe(409);
  await connect('alice', 'carol');
  await runtime.request('alice', `/api/events/${id}/hosts`, 'DELETE', {
    userId: 'carol',
  });
  expect((await invite('alice', 'carol')).status).toBe(200);
  await newLinkVersion(id);
  expect((await accept('carol')).status).toBe(409);
  expect((await runtime.request('carol', `/api/events/${id}`)).status).toBe(
    404,
  );
});
