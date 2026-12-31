import { mockUploads } from './support/upload';
import { act, createElement, type ReactElement } from 'react';
import {
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
  type ReactTestRendererJSON,
} from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forget, remember, remembered } from '../src/client/api/memory';
import { Welcome } from '../src/client/features/welcome/Welcome';
import { MemberApp } from '../src/client/features/people/MemberApp';
import { HeaderActions } from '../src/client/features/people/MemberNavigation';
import { Notifications } from '../src/client/features/notifications/Notifications';
import { EventPage, EventRoute } from '../src/client/features/events/EventPage';
import { EventsPage } from '../src/client/features/events/EventsPage';
import { EditEvent, EventForm } from '../src/client/features/events/EventForm';
import { PostCropEditor, fullPhoto } from '../src/client/features/posts';
import {
  clockTime,
  eventWhen,
  fromZoned,
  zoneName,
} from '../src/client/features/events/time';
import { CopyLink } from '../src/client/ui/CopyLink';
import { AvatarForm } from '../src/client/features/avatars/AvatarForm';
import { EventPreview } from '../src/client/features/events/EventPreview';
import {
  EventHostRow,
  EventSummary,
} from '../src/client/features/events/EventSummary';
import {
  originalAppearance,
  fontPairings,
} from '../src/shared/event-appearance';
import { pairings, palettes } from '../src/client/features/events/appearance';
import { appearanceDocument } from './support/appearance-document';

const authMocks = vi.hoisted(() => ({ magicLink: vi.fn() }));
vi.mock('better-auth/react', () => ({
  createAuthClient: () => ({
    signIn: { magicLink: authMocks.magicLink },
    signOut: vi.fn(),
  }),
}));
vi.mock('better-auth/client/plugins', () => ({ magicLinkClient: vi.fn() }));
// Decoding and resizing need a real canvas; message tests use the file as is.
vi.mock('../src/client/features/events/messagePhoto', () => ({
  prepareMessagePhoto: vi.fn(async (file: File) => file),
}));

type Request = {
  path: string;
  options?: RequestInit;
  settled: boolean;
  resolve: (response: Response) => void;
};
let requests: Request[];
let renderer: ReactTestRenderer;
const id = '11111111-2222-4333-8444-555555555555';
const token = 'a'.repeat(48);
const startsAt = Date.UTC(2030, 0, 5, 3, 0);
const details = {
  appearance: originalAppearance,
  id,
  title: 'Dinner',
  description: 'Bring a dish',
  location: '1 Main St',
  startsAt,
  endsAt: null,
  timeZone: 'America/Los_Angeles',
  width: 4,
  height: 3,
  cancelled: false,
  over: false,
  photoUrl: `/media/events/${id}`,
  thumbnailUrl: `/media/events/${id}?size=thumb`,
  hosts: [
    {
      handle: 'alice',
      displayName: 'Alice',
      hasAvatar: true,
      isCreator: true,
      isViewer: false,
    },
  ],
};
const url = `https://slowmass.com/event/${token}`;
function view(overrides: Record<string, unknown> = {}) {
  return {
    ...details,
    counts: { going: 1, maybe: 0, declined: 0 },
    pendingHostMembers: [],
    url,
    viewer: { isHost: false, isCreator: false, response: null },
    ...overrides,
  };
}
const host = { isHost: true, isCreator: true, response: null };
beforeEach(() => {
  // Screens remembered by an earlier test must not appear in the next.
  forget();
  mockUploads((path, options) => fetch(path, options));
  authMocks.magicLink.mockReset();
  requests = [];
  const events = new EventTarget();
  const documentEvents = new EventTarget();
  const { root, themeColor } = appearanceDocument();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('location', {
    hash: '#feed',
    pathname: '/',
    search: '',
    href: 'https://slowmass.com/',
    origin: 'https://slowmass.com',
    reload: vi.fn(),
  });
  vi.stubGlobal('navigator', { standalone: false });
  vi.stubGlobal('document', {
    documentElement: root,
    visibilityState: 'visible',
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    removeEventListener:
      documentEvents.removeEventListener.bind(documentEvents),
    dispatchEvent: documentEvents.dispatchEvent.bind(documentEvents),
    querySelector: vi.fn((selector: string) =>
      selector === 'meta[name="theme-color"]' ? themeColor : null,
    ),
  });
  vi.stubGlobal('window', {
    scrollY: 0,
    history: { scrollRestoration: 'auto', state: null, replaceState: vi.fn() },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    scrollTo: vi.fn(),
    matchMedia: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (path: string, options?: RequestInit) =>
        new Promise<Response>((resolve) =>
          requests.push({ path, options, settled: false, resolve }),
        ),
    ),
  );
});
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function mount(
  element: ReactElement,
  options?: Parameters<typeof create>[1],
) {
  await act(async () => {
    renderer = create(element, options);
  });
  if (!vi.isFakeTimers()) await act(async () => vi.dynamicImportSettled());
}
function visibleText(
  value:
    | ReactTestRendererJSON
    | ReactTestRendererJSON[]
    | string
    | null = renderer.toJSON(),
): string {
  if (typeof value === 'string') return value;
  if (!value) return '';
  return (Array.isArray(value) ? value : (value.children ?? []))
    .map((child) => visibleText(child))
    .join(' ');
}
function pending(path: string, method?: string) {
  const request = requests.find(
    (item) =>
      item.path.startsWith(path) &&
      !item.settled &&
      (!method || item.options?.method === method),
  );
  expect(request, `Pending request for ${path}`).toBeDefined();
  return request!;
}
async function reply(request: Request, data: unknown, status = 200) {
  request.settled = true;
  await act(async () => {
    request.resolve(Response.json(data, { status }));
  });
  if (!vi.isFakeTimers()) await act(async () => vi.dynamicImportSettled());
}
// The accessible name skips decoration hidden from assistive technology.
function labelText(value: ReactTestInstance | string): string {
  if (typeof value === 'string') return value;
  if (value.props['aria-hidden']) return '';
  return value.children.map(labelText).filter(Boolean).join(' ');
}
function button(label: string) {
  const found = renderer.root
    .findAllByType('button')
    .find(
      (item) =>
        item.props['aria-label'] === label ||
        item.children.map(labelText).join(' ').trim() === label,
    );
  expect(found, `Button ${label}`).toBeDefined();
  return found!;
}
async function click(label: string) {
  const target = button(label);
  expect(target.props.disabled).not.toBe(true);
  await act(async () => target.props.onClick());
}
async function type(id: string, value: string) {
  await act(async () =>
    renderer.root.findByProps({ id }).props.onChange({ target: { value } }),
  );
}
// The editor has its own Cancel beside the dialog's.
async function cancelDialog() {
  const cancel = renderer.root
    .findByType('dialog')
    .findAllByType('button')
    .find((item) => item.children.join('') === 'Cancel');
  expect(cancel, 'Dialog Cancel').toBeDefined();
  await act(async () => cancel!.props.onClick());
}
// The picker fields' native inputs, rather than their wrappers.
function nativeInput(id: string) {
  const found = renderer.root
    .findAllByProps({ id })
    .find((item) => item.type === 'input');
  expect(found, `Input ${id}`).toBeDefined();
  return found!;
}
async function submit() {
  await act(async () =>
    renderer.root
      .findAllByType('form')
      .at(-1)!
      .props.onSubmit({ preventDefault: vi.fn() }),
  );
}

async function chooseAppearance(name: string, value: string) {
  await act(async () =>
    renderer.root
      .findAllByType('input')
      .find(
        (input) => input.props.name === name && input.props.value === value,
      )!
      .props.onChange(),
  );
}
const rootStyle = (name: string) =>
  document.documentElement.style.getPropertyValue(name);

it('previews creation appearance locally and preserves it through cover retries', async () => {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 10, height: 10, close: vi.fn() })),
  );
  const saved = vi.fn();
  await mount(
    createElement(EventForm, { hosts: [], onSaved: saved, onCancel: vi.fn() }),
  );
  await type('event-title', 'Dinner');
  await type('event-date', '2030-01-04');
  await type('event-start', '19:00');
  await click('Style');
  await chooseAppearance('event-theme', 'disco');
  expect(rootStyle('--paper')).toBe(palettes.disco.paper);
  await cancelDialog();
  expect(rootStyle('--paper')).toBe(palettes.original.paper);
  await click('Style');
  await chooseAppearance('event-theme', 'starlight');
  await submit();
  await click('Style');
  await click('Font');
  await chooseAppearance('event-font', 'fascinate-inline');
  await submit();
  const appearance = {
    theme: 'starlight',
    fontPairing: 'fascinate-inline',
  };
  expect(rootStyle('--paper')).toBe(palettes.starlight.paper);
  expect(rootStyle('--heading-font')).toBe(
    pairings['fascinate-inline'].heading,
  );
  expect(renderer.root.findByProps({ id: 'event-title' }).props.value).toBe(
    'Dinner',
  );
  expect(requests).toHaveLength(0);
  await click('Style');
  await click('Font');
  await chooseAppearance('event-font', 'classic');
  await act(async () =>
    renderer.root
      .findByType('dialog')
      .props.onCancel({ preventDefault: vi.fn() }),
  );
  expect(rootStyle('--heading-font')).toBe(
    pairings['fascinate-inline'].heading,
  );

  const file = new File(['synthetic photo'], 'cover.webp', {
    type: 'image/webp',
  });
  await act(async () =>
    renderer.root.findByProps({ id: 'event-photo' }).props.onChange({
      target: { files: [file], value: '' },
    }),
  );
  await act(async () =>
    renderer.root
      .findByType(PostCropEditor)
      .props.onApply(file, fullPhoto, file),
  );
  await submit();
  const first = pending('/api/events', 'POST');
  const body = JSON.parse(String(first.options?.body));
  expect(body).toMatchObject({ title: 'Dinner', appearance });
  await reply(first, { id: body.id, state: 'pending' });
  const photo = pending(`/api/events/${body.id}/photo`);
  await reply(photo, { error: 'Try uploading again.' }, 503);
  expect(saved).not.toHaveBeenCalled();
  await submit();
  const retry = pending('/api/events', 'POST');
  expect(retry.options?.body).toBe(first.options?.body);
  await reply(retry, { id: body.id, state: 'pending' });
  const retryPhoto = pending(`/api/events/${body.id}/photo`);
  expect(retryPhoto.options?.headers).toEqual(photo.options?.headers);
  await reply(retryPhoto, { error: 'Try uploading again.' }, 503);

  await click('Style');
  await chooseAppearance('event-theme', 'pool');
  await submit();
  await submit();
  const changed = pending('/api/events', 'POST');
  const changedBody = JSON.parse(String(changed.options?.body));
  expect(changedBody.id).not.toBe(body.id);
  expect(changedBody.appearance).toEqual({ ...appearance, theme: 'pool' });
  await reply(changed, { id: changedBody.id, state: 'pending' });
  const changedPhoto = pending(`/api/events/${changedBody.id}/photo`);
  expect(changedPhoto.options?.headers).not.toEqual(photo.options?.headers);
  await reply(changedPhoto, { ok: true });
  expect(saved).toHaveBeenCalledExactlyOnceWith(changedBody.id);
  expect(remembered('event-created')).toBe(changedBody.id);
  expect(requests.some((request) => request.path.endsWith('/appearance'))).toBe(
    false,
  );
  await act(async () => renderer.unmount());
  expect(rootStyle('--paper')).toBe('');
  expect(rootStyle('--heading-font')).toBe('');
});

it('edits colors and fonts in separate dialogs without losing event details', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await type('event-title', 'Unsaved dinner title');
  await type('event-location', 'Unsaved location');
  await click('Style');
  expect(renderer.root.findAllByProps({ name: 'event-font' })).toHaveLength(0);
  await chooseAppearance('event-theme', 'disco');
  expect(rootStyle('--paper')).toBe(palettes.disco.paper);
  expect(rootStyle('--surface')).toBe(palettes.disco.surface);
  expect(rootStyle('--line')).toBe(palettes.disco.line);
  expect(rootStyle('--control-line')).toBe(palettes.disco.controlLine);
  expect(rootStyle('--heading-font')).toBe(pairings.original.heading);
  expect(requests.some((request) => request.path.endsWith('/appearance'))).toBe(
    false,
  );
  await cancelDialog();
  expect(rootStyle('--paper')).toBe('#ffffff');
  await click('Style');
  await click('Font');
  expect(renderer.root.findAllByProps({ name: 'event-theme' })).toHaveLength(0);
  const previews = renderer.root.findAllByProps({
    className: 'appearance-font',
  });
  expect(previews).toHaveLength(7);
  for (const [index, pairing] of fontPairings.entries()) {
    const title = previews[index].findByType('strong');
    expect(title.children).toEqual([pairings[pairing].name]);
    expect(title.props.style).toEqual({
      fontFamily: pairings[pairing].heading,
      fontWeight: pairings[pairing].headingWeight,
    });
    expect(previews[index].findAllByType('small')).toHaveLength(0);
  }
  for (const pairing of fontPairings) {
    await chooseAppearance('event-font', pairing);
    expect(rootStyle('--heading-font')).toBe(pairings[pairing].heading);
    expect(rootStyle('--heading-weight')).toBe(
      String(pairings[pairing].headingWeight),
    );
  }
  await cancelDialog();
  expect(rootStyle('--heading-font')).toBe(pairings.original.heading);
  await click('Style');
  await chooseAppearance('event-theme', 'starlight');
  await submit();
  await submit();
  const save = pending(`/api/events/${id}/appearance`);
  const color = { theme: 'starlight', fontPairing: 'original' };
  expect(JSON.parse(String(save.options?.body))).toEqual({
    appearance: color,
    expected: originalAppearance,
  });
  expect(
    requests.filter((request) => request.path.endsWith('/appearance')),
  ).toHaveLength(1);
  expect(button('Saving…').props.disabled).toBe(true);
  await reply(save, { appearance: color });
  expect(rootStyle('--paper')).toBe(palettes.starlight.paper);
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  await click('Style');
  await click('Font');
  await chooseAppearance('event-font', 'fascinate-inline');
  await submit();
  const fonts = pending(`/api/events/${id}/appearance`);
  const appearance = {
    theme: 'starlight',
    fontPairing: 'fascinate-inline',
  };
  expect(JSON.parse(String(fonts.options?.body))).toEqual({
    appearance,
    expected: color,
  });
  await reply(fonts, { appearance });
  expect(rootStyle('--heading-font')).toBe(
    pairings['fascinate-inline'].heading,
  );
  expect(renderer.root.findByProps({ id: 'event-title' }).props.value).toBe(
    'Unsaved dinner title',
  );
  expect(renderer.root.findByProps({ id: 'event-location' }).props.value).toBe(
    'Unsaved location',
  );
  expect(
    requests.filter(
      (request) =>
        request.path === `/api/events/${id}` &&
        request.options?.method === 'PATCH',
    ),
  ).toHaveLength(0);
  await act(async () => renderer.unmount());
  expect(rootStyle('--paper')).toBe('');
  expect(rootStyle('--surface')).toBe('');
  expect(rootStyle('--heading-font')).toBe('');
});

it('keeps failed appearance edits retryable and aborts saves when editing unmounts', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await click('Style');
  await chooseAppearance('event-theme', 'disco');
  await submit();
  const first = pending(`/api/events/${id}/appearance`);
  await reply(first, { error: 'The event changed. Reload it.' }, 409);
  expect(visibleText()).toContain('The event changed. Reload it.');
  expect(rootStyle('--paper')).toBe(palettes['disco'].paper);
  expect(button('Save style').props.disabled).toBe(false);
  await submit();
  const retry = pending(`/api/events/${id}/appearance`);
  expect(retry.options?.body).toBe(first.options?.body);
  await act(async () => renderer.unmount());
  expect(retry.options?.signal?.aborted).toBe(true);
  expect(rootStyle('--paper')).toBe('');
  await reply(retry, {
    appearance: { theme: 'disco', fontPairing: 'original' },
  });
  expect(rootStyle('--paper')).toBe('');
});

it('reloads conflicting appearance without dropping the event draft and uses the new save guard', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await type('event-description', 'Keep this unfinished description');
  await click('Style');
  await click('Font');
  await chooseAppearance('event-font', 'classic');
  await submit();
  await reply(
    pending(`/api/events/${id}/appearance`),
    { error: 'The event changed. Reload it.' },
    409,
  );
  await click('Reload appearance');
  expect(button('Loading…').props.disabled).toBe(true);
  const current = { theme: 'pool', fontPairing: 'bungee-shade' };
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: host, appearance: current }),
  });
  expect(rootStyle('--paper')).toBe(palettes.pool.paper);
  expect(rootStyle('--heading-font')).toBe(pairings['bungee-shade'].heading);
  await chooseAppearance('event-font', 'fascinate-inline');
  await submit();
  const save = pending(`/api/events/${id}/appearance`);
  const appearance = { theme: 'pool', fontPairing: 'fascinate-inline' };
  expect(JSON.parse(String(save.options?.body))).toEqual({
    appearance,
    expected: current,
  });
  await reply(save, { appearance });
  expect(
    renderer.root.findByProps({ id: 'event-description' }).props.value,
  ).toBe('Keep this unfinished description');
});

it.each([
  { viewer: { ...host, isHost: false } },
  { viewer: host, cancelled: true },
])(
  'keeps appearance editing unavailable for an ineligible editor: %j',
  async (event) => {
    await mount(
      createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
    );
    await reply(pending(`/api/events/${id}`), { event: view(event) });
    expect(renderer.root.findAllByType('form')).toHaveLength(0);
    expect(rootStyle('--paper')).toBe('');
  },
);

it('moves appearance out of the event menu and themes the edit page until navigation away', async () => {
  location.hash = `#event/${id}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'alice',
        displayName: 'Alice',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const event = view({
    viewer: host,
    appearance: { theme: 'golden-hour', fontPairing: 'handwritten' },
  });
  await reply(pending(`/api/events/${id}`), { event });
  await reply(pending(`/api/events/${id}/guests`), { items: [], next: null });
  await reply(pending(`/api/events/${id}/activity`), { items: [], next: null });
  expect(visibleText()).not.toContain('Appearance');
  await click('Edit event');
  await act(async () => window.dispatchEvent(new Event('hashchange')));
  await reply(pending(`/api/events/${id}`), { event });
  expect(button('Style')).toBeDefined();
  expect(rootStyle('--paper')).toBe(palettes['golden-hour'].paper);
  expect(rootStyle('--heading-font')).toBe(pairings.handwritten.heading);
  await act(async () => {
    location.hash = '#events';
    window.dispatchEvent(new Event('hashchange'));
  });
  expect(rootStyle('--paper')).toBe('');
  expect(rootStyle('--surface')).toBe('');
});

it('restores ordinary app styling on navigation and uses the next event’s own pairing', async () => {
  location.hash = `#event/${id}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'bob',
        displayName: 'Bob',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: null,
      appearance: { theme: 'disco', fontPairing: 'classic' },
    }),
  });
  expect(rootStyle('--heading-font')).toContain('Fraunces');
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Host controls' }),
  ).toHaveLength(0);
  await act(async () => {
    location.hash = '#settings';
    window.dispatchEvent(new Event('hashchange'));
  });
  expect(rootStyle('--heading-font')).toBe('');
  expect(
    document.documentElement.getAttribute('data-event-appearance'),
  ).toBeNull();
  const other = '22222222-3333-4444-8555-666666666666';
  await act(async () => {
    location.hash = `#event/${other}`;
    window.dispatchEvent(new Event('hashchange'));
  });
  await reply(pending(`/api/events/${other}`), {
    event: view({
      id: other,
      counts: null,
      appearance: { theme: 'pool', fontPairing: 'bungee-shade' },
    }),
  });
  expect(rootStyle('--paper')).toBe(palettes.pool.paper);
  expect(rootStyle('--heading-font')).toContain('Bungee Shade');
});

it('themes only the current authorized signed-out preview and clears it on leaving the link', async () => {
  location.hash = `#event/${token}`;
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  await reply(pending('/api/event-link'), {
    event: {
      id,
      open: true,
      preview: {
        title: 'Dinner',
        date: 'Friday',
        width: 4,
        height: 3,
        appearance: { theme: 'golden-hour', fontPairing: 'monoton' },
      },
    },
  });
  expect(rootStyle('--paper')).toBe(palettes['golden-hour'].paper);
  expect(rootStyle('--heading-font')).toContain('Monoton');
  expect(rootStyle('--body-font')).toBe('');
  await act(async () => {
    location.hash = '';
    window.dispatchEvent(new Event('hashchange'));
  });
  expect(rootStyle('--paper')).toBe('');
  expect(rootStyle('--heading-font')).toBe('');
  expect(renderer.root.findAllByType(EventPreview)).toHaveLength(0);
});

it('opens profile previews from event avatars and gates following for viewers without a photo', async () => {
  location.hash = `#event/${id}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'erin',
        displayName: 'Erin',
        bio: '',
        hasAvatar: 0,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  expect(pending('/api/notifications/unread-count').path).toContain(
    'includeEvents=1',
  );
  await reply(pending(`/api/events/${id}`), {
    event: view({
      viewer: { isHost: false, isCreator: false, response: 'going' },
    }),
  });
  expect(visibleText()).toContain('Dinner');
  expect(visibleText()).toMatch(/Hosted by\s+Alice/);
  // Events stays in the main navigation instead of a back control.
  expect(visibleText()).not.toContain('Back to');
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Main navigation' }),
  ).toHaveLength(1);
  await reply(pending(`/api/events/${id}/guests`), {
    items: [{ handle: 'bob_k3j9z', displayName: 'Bob', hasAvatar: false }],
    next: null,
  });
  expect(visibleText()).not.toContain('bob_k3j9z');
  const profileLinks = renderer.root
    .findAllByType('a')
    .filter(
      (link) =>
        String(link.props.href).startsWith('#profile') &&
        link.props['aria-label'] !== 'Profile',
    );
  expect(profileLinks).toHaveLength(1);
  expect(profileLinks[0].props.href).toBe('#profile/alice');
  expect(profileLinks[0].props['aria-label']).toBe('View Alice’s profile');
  await act(async () => {
    location.hash = profileLinks[0].props.href;
    window.dispatchEvent(new Event('hashchange'));
  });
  await reply(pending('/api/people/alice'), {
    profile: {
      handle: 'alice',
      displayName: 'Alice',
      bio: null,
      relationship: 'none',
    },
  });
  expect(visibleText()).toMatch(/\balice\b/);
  expect(visibleText()).toContain('This account is private');
  expect(visibleText()).not.toContain('Set up your account');
  expect(
    renderer.root.findByProps({ className: 'back-control' }).props.href,
  ).toBe(`#event/${id}`);
  expect(
    requests.some((request) => request.path.startsWith('/api/posts')),
  ).toBe(false);
  await click('Request to follow');
  expect(visibleText()).toContain('Set up your account');
  expect(
    renderer.root.findByProps({ className: 'button-link' }).props.href,
  ).toBe(`#event/${id}`);
  expect(
    requests.some((request) => request.path === '/api/people/alice/request'),
  ).toBe(false);
});

it('lets event-only members browse, scroll, search, and open profiles from Find', async () => {
  location.hash = '#people';
  const observers: { callback: IntersectionObserverCallback }[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(public callback: IntersectionObserverCallback) {
        observers.push(this);
      }
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  const reachEnd = () =>
    act(async () =>
      observers
        .at(-1)!
        .callback(
          [{ isIntersecting: true }] as IntersectionObserverEntry[],
          {} as IntersectionObserver,
        ),
    );
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'erin',
        displayName: 'Erin',
        bio: '',
        hasAvatar: 0,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
    { createNodeMock: () => ({}) },
  );
  expect(
    renderer.root.findByProps({ 'aria-label': 'Find' }).props[
      'aria-description'
    ],
  ).toBeUndefined();
  expect(visibleText()).not.toContain('Set up your account');
  const first = pending('/api/people/discover');
  const seed = new URL(first.path, location.origin).searchParams.get('seed');
  const cursor = `0:${'a'.repeat(32)}`;
  await reply(first, {
    items: [{ handle: 'alice', relationship: 'accepted' }],
    next: cursor,
  });
  await reachEnd();
  const second = pending('/api/people/discover');
  const params = new URL(second.path, location.origin).searchParams;
  expect(params.get('seed')).toBe(seed);
  expect(params.get('after')).toBe(cursor);
  await reply(second, {
    items: [{ handle: 'bob', relationship: 'pending' }],
    next: null,
  });
  const list = () =>
    renderer.root.findByProps({ className: 'people-list discover-list' });
  const handles = () =>
    list()
      .findAllByType('a')
      .map((item) => item.props.href);
  expect(handles()).toEqual(['#profile/alice', '#profile/bob']);
  expect(
    list()
      .findAllByType('img')
      .map((image) => [image.props.loading, image.props.decoding]),
  ).toEqual([
    ['lazy', 'async'],
    ['lazy', 'async'],
  ]);

  expect(
    list()
      .findAll((node) =>
        String(node.props.className).startsWith('person-status'),
      )
      .map((node) => (node.children.at(-1) as typeof node).children[0]),
  ).toEqual(['Following', 'Requested']);
  // The last page has no cursor, so nothing watches for more.
  expect(observers).toHaveLength(1);
  vi.useFakeTimers();
  try {
    await type('find-person', 'alc');
    await act(async () => vi.advanceTimersByTimeAsync(350));
  } finally {
    vi.useRealTimers();
  }
  const search = pending('/api/people/discover');
  expect(new URL(search.path, location.origin).searchParams.get('q')).toBe(
    'alc',
  );
  await reply(search, {
    items: [{ handle: 'alice', relationship: 'none' }],
    next: null,
  });
  const link = renderer.root
    .findAllByType('a')
    .find((item) => item.props.href === '#profile/alice')!;
  await act(async () => {
    location.hash = link.props.href;
    window.dispatchEvent(new Event('hashchange'));
  });
  await reply(pending('/api/people/alice'), {
    profile: {
      handle: 'alice',
      displayName: 'Alice',
      bio: null,
      relationship: 'none',
    },
  });
  expect(button('Request to follow')).toBeDefined();
  expect(
    renderer.root.findByProps({ className: 'back-control' }).props.href,
  ).toBe('#people');
  expect(
    requests.some((request) => request.path.startsWith('/api/posts')),
  ).toBe(false);
});

it('keeps Activity and Settings in the event-only phone header', async () => {
  await mount(
    createElement(HeaderActions, {
      page: 'notifications',
      unreadCount: 3,
      eventOnly: true,
    }),
  );
  const links = renderer.root.findAllByType('a');
  expect(links.map((link) => link.props.href)).toEqual([
    '#notifications',
    '#settings',
  ]);
  expect(links[0].props['aria-description']).toBe('3 unread notifications.');
  expect(
    renderer.root.findByProps({ className: 'nav-badge' }).children,
  ).toEqual(['3']);
});

it('puts New event in place of Activity in the Events phone header', async () => {
  await mount(
    createElement(HeaderActions, {
      page: 'events',
      unreadCount: 3,
      eventOnly: false,
      newEvent: true,
    }),
  );
  expect(
    renderer.root.findAllByType('a').map((link) => link.props.href),
  ).toEqual(['#new-event']);
  expect(visibleText()).toContain('New event');
});

it('opens an event from its URL, then shows guests only after answering', async () => {
  location.hash = `#event/${token}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'bob',
        displayName: 'Bob',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const opened = pending('/api/events/open');
  expect(JSON.parse(String(opened.options?.body))).toEqual({ token });
  await reply(opened, { id, event: view({ counts: null }) });
  expect(requests.some((request) => request.path === `/api/events/${id}`)).toBe(
    false,
  );
  expect(visibleText()).toContain('RSVP to see guest updates and messages');
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Invite people' }),
  ).toHaveLength(0);
  expect(visibleText()).toContain('Guests');
  expect(
    requests.some((request) => /\/guests|\/activity/.test(request.path)),
  ).toBe(false);
  expect(visibleText()).not.toContain('Back to');
  expect(button('Going').props['aria-pressed']).toBe(false);
  await click('Going');
  const answer = pending(`/api/events/${id}/response`);
  // Answering needs no credential once the event is open.
  expect(JSON.parse(String(answer.options?.body))).toEqual({
    status: 'going',
  });
  const confetti = () =>
    renderer.root.findAllByProps({ className: 'event-confetti' });
  expect(confetti()).toHaveLength(0);
  await reply(answer, { status: 'going' });
  expect(confetti()).toHaveLength(1);
  expect(confetti()[0].props.popover).toBe('manual');
  await reply(pending(`/api/events/${id}`), {
    event: view({
      viewer: { isHost: false, isCreator: false, response: 'going' },
    }),
  });
  expect(button('Going').props['aria-pressed']).toBe(true);
  expect(button('Going').props['aria-expanded']).toBe(false);
  expect(button('Maybe').props.disabled).toBe(true);
  const mutations = requests.filter((request) =>
    request.path.endsWith('/response'),
  ).length;
  await click('Going');
  expect(button('Going').props['aria-pressed']).toBe(true);
  expect(button('Going').props['aria-expanded']).toBe(true);
  expect(button('Maybe').props.disabled).toBe(false);
  expect(
    requests.filter((request) => request.path.endsWith('/response')),
  ).toHaveLength(mutations);
  const previousBurst = confetti()[0];
  await click('Going');
  expect(button('Going').props['aria-expanded']).toBe(false);
  expect(confetti()).toHaveLength(1);
  expect(confetti()[0]).not.toBe(previousBurst);
  expect(
    requests.filter((request) => request.path.endsWith('/response')),
  ).toHaveLength(mutations);
  await click('Going');
  await click('Maybe');
  const changed = pending(`/api/events/${id}/response`);
  expect(JSON.parse(String(changed.options?.body))).toEqual({
    status: 'maybe',
  });
  await reply(
    changed,
    { error: 'Could not save your answer. Try again.' },
    503,
  );
  expect(button('Going').props['aria-pressed']).toBe(true);
  expect(button('Going').props['aria-expanded']).toBe(true);
  expect(button('Maybe').props.disabled).toBe(false);
  await click('Maybe');
  await reply(pending(`/api/events/${id}/response`), { status: 'maybe' });
  expect(button('Maybe').props['aria-pressed']).toBe(true);
  expect(button('Maybe').props['aria-expanded']).toBe(false);
  expect(button('Going').props.disabled).toBe(true);
  expect(visibleText()).toContain('Guests');
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Invite people' }),
  ).toHaveLength(0);
});

it('explains an unavailable link instead of showing an event', async () => {
  location.hash = `#event/${token}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'bob',
        displayName: 'Bob',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(
    pending('/api/events/open'),
    { error: 'This event link isn’t available.' },
    404,
  );
  expect(visibleText()).toContain('This event link isn’t available.');
  expect(
    requests.some((request) => request.path.startsWith(`/api/events/${id}`)),
  ).toBe(false);
});

it('shows the shareable URL in the address bar', async () => {
  const replaceState = vi.fn();
  window.history = { state: null, replaceState } as unknown as History;
  location.hash = `#event/${id}`;
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view() });
  expect(replaceState).toHaveBeenCalledWith(null, '', `/event/${token}`);
});

it.each(['path', 'fragment'])(
  'shows a limited event preview and ties email sign-in to its %s link',
  async (kind) => {
    location.hash = kind === 'fragment' ? `#event/${token}` : '';
    location.pathname = kind === 'path' ? `/event/${token}` : '/';
    await mount(createElement(Welcome));
    expect(requests.map(({ path }) => path)).toEqual(['/api/bootstrap']);
    await reply(pending('/api/bootstrap'), {
      signInAvailable: true,
      user: null,
      profile: null,
    });
    const check = pending('/api/event-link');
    expect(JSON.parse(String(check.options?.body))).toEqual({ token });
    await reply(check, {
      event: {
        id,
        open: true,
        preview: {
          title: 'Dinner',
          date: 'Friday, January 4, 2030',
          width: 4,
          height: 3,
        },
      },
    });
    expect(visibleText()).toContain('Dinner');
    expect(visibleText()).toContain('Friday, January 4, 2030');
    expect(visibleText()).toContain('Enter your email to see details and RSVP');
    expect(visibleText()).not.toContain('Bring a dish');
    expect(visibleText()).not.toContain('1 Main St');
    expect(visibleText()).not.toContain('Alice');
    const cover = pending('/api/event-link/photo');
    expect(JSON.parse(String(cover.options?.body))).toEqual({ token });
    expect(
      requests.some(
        (request) =>
          request.path.startsWith('/media/') ||
          request.path.startsWith('/api/events'),
      ),
    ).toBe(false);
    await type('email', 'Erin@Example.com ');
    authMocks.magicLink.mockResolvedValue({ error: null });
    await submit();
    expect(authMocks.magicLink).toHaveBeenCalledWith({
      email: 'erin@example.com',
      callbackURL: `/#event/${id}`,
      errorCallbackURL: '/?error=event',
      metadata: { eventLink: token },
    });
    expect(visibleText()).toContain(
      'Open the link in your email to see the event.',
    );
  },
);

it('falls back to normal sign-in for a link that no longer works', async () => {
  location.hash = `#event/${token}`;
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  await reply(pending('/api/event-link'), { event: null });
  expect(visibleText()).toContain('This event link isn’t available');
  await type('email', 'bob@example.com');
  authMocks.magicLink.mockResolvedValue({ error: null });
  await submit();
  expect(authMocks.magicLink).toHaveBeenCalledWith({
    email: 'bob@example.com',
    callbackURL: '/',
    errorCallbackURL: '/?error=signin',
  });
});

it('describes event activity and links to the event', async () => {
  await mount(createElement(Notifications, {}));
  const page = pending('/api/notifications');
  expect(page.path).toContain('includeEvents=1');
  await reply(page, {
    items: [
      {
        key: `event_response:${id}.bob`,
        kind: 'event_response',
        eventId: id,
        eventTitle: 'Dinner',
        handle: 'bob_q1',
        displayName: 'Bob B',
        response: 'maybe',
        version: 1,
        unread: true,
        createdAt: 1,
      },
      {
        key: 'event_message:m',
        kind: 'event_message',
        eventId: id,
        eventTitle: 'Dinner',
        handle: 'alice',
        displayName: 'Alice',
        messageKind: 'message',
        body: 'Bring a jacket',
        version: 2,
        unread: false,
        createdAt: 2,
      },
      {
        key: `event_response_like:${id}.alice.carol`,
        kind: 'event_like',
        eventId: id,
        eventTitle: 'Dinner',
        displayName: 'Carol',
        messageKind: null,
        body: null,
        version: 3,
        unread: true,
        createdAt: 3,
      },
    ],
    next: null,
  });
  expect(visibleText()).toContain('Carol likes your RSVP to Dinner.');
  // Guests never choose usernames, so event activity shows names.
  expect(visibleText()).toContain('Bob B might go to Dinner.');
  expect(visibleText()).not.toContain('bob_q1');
  expect(visibleText()).toContain('Alice posted in Dinner.');
  expect(visibleText()).toContain('Bring a jacket');
  expect(
    renderer.root
      .findAllByProps({ className: 'notification-post' })
      .map((link) => link.props.href),
  ).toEqual([`#event/${id}`, `#event/${id}`, `#event/${id}`]);
});

it('edits details silently in the event time zone', async () => {
  const saved = vi.fn();
  await mount(
    createElement(EditEvent, { id, onSaved: saved, onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: host }),
  });
  const cover = renderer.root.findByProps({ alt: 'Current event cover photo' });
  expect(cover.props.src).toBe(details.photoUrl);
  expect(cover.props.width).toBe(details.width);
  expect(cover.props.height).toBe(details.height);
  expect(renderer.root.findByProps({ id: 'event-date' }).props.value).toBe(
    '2030-01-04',
  );
  expect(renderer.root.findByProps({ id: 'event-start' }).props.value).toBe(
    '19:00',
  );
  await type('event-start', '20:30');
  await type('event-end', '01:00');
  await submit();
  const patch = pending(`/api/events/${id}`);
  const body = JSON.parse(String(patch.options?.body));
  expect(patch.options?.method).toBe('PATCH');
  expect(body).toMatchObject({
    title: 'Dinner',
    startsAt: fromZoned('2030-01-04', '20:30', 'America/Los_Angeles'),
    // An end before the start finishes the next day.
    endsAt: fromZoned('2030-01-05', '01:00', 'America/Los_Angeles'),
    timeZone: 'America/Los_Angeles',
  });
  expect(body.messageId).toBeUndefined();
  expect(visibleText()).not.toMatch(/notif(?:y|ies|ication)/i);
  await reply(patch, { ok: true });
  expect(saved).toHaveBeenCalledWith(id);
  expect(remembered('event-created')).toBeUndefined();
});

it('creates an event on a preview of its page, edited in place', async () => {
  location.hash = '#new-event';
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'alice',
        displayName: 'Alice',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  // Cancel at the bottom replaces the back control.
  expect(renderer.root.findAllByProps({ className: 'back-control' })).toEqual(
    [],
  );
  expect(visibleText()).toContain('Add cover photo');
  expect(visibleText()).toContain('Choose a date');
  expect(visibleText()).toContain('Choose a start time');
  expect(visibleText()).toMatch(/Hosted by\s+Alice/);
  // Leaving the editor from a host avatar would drop the draft.
  expect(
    renderer.root.findAllByProps({ className: 'event-person-link' }),
  ).toHaveLength(0);
  // The end time waits for a start time.
  expect(renderer.root.findAllByProps({ id: 'event-end' })).toHaveLength(0);
  await type('event-title', 'Dinner\nparty');
  expect(renderer.root.findByProps({ id: 'event-title' }).props.value).toBe(
    'Dinner party',
  );
  await submit();
  expect(visibleText()).toContain('Choose a date and start time.');
  // Selecting the date opens the native picker, as do Enter and Space.
  const showPicker = vi.fn();
  const date = nativeInput('event-date');
  await act(async () => date.props.onClick({ currentTarget: { showPicker } }));
  const enter = {
    key: 'Enter',
    preventDefault: vi.fn(),
    currentTarget: { showPicker },
  };
  await act(async () => date.props.onKeyDown(enter));
  expect(enter.preventDefault).toHaveBeenCalledOnce();
  expect(showPicker).toHaveBeenCalledTimes(2);
  // Without picker support, the focused field still takes typed input.
  await act(async () =>
    date.props.onClick({
      currentTarget: {
        showPicker: () => {
          throw new Error('Unsupported');
        },
      },
    }),
  );
  await type('event-date', '2030-01-04');
  await type('event-start', '19:00');
  await type('event-end', '01:00');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = fromZoned('2030-01-04', '19:00', timeZone)!;
  expect(visibleText()).toContain(
    eventWhen({ startsAt: start, endsAt: null, timeZone }).date,
  );
  expect(visibleText()).toContain(clockTime('19:00'));
  expect(visibleText()).toContain(clockTime('01:00'));
  expect(visibleText()).toContain('next day');
  expect(visibleText()).toContain(zoneName(start, timeZone));
  await click('Remove end time');
  expect(nativeInput('event-end').props.value).toBe('');
  expect(visibleText()).toContain('End time');
  expect(visibleText()).not.toContain('next day');
  expect(button('Create event')).toBeDefined();
  await click('Cancel');
  expect(location.hash).toBe('#events');
});

it('edits an event on its page and cancels back to it', async () => {
  location.hash = `#event/${id}/edit`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'alice',
        displayName: 'Alice',
        bio: '',
        hasAvatar: 1,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  expect(renderer.root.findAllByProps({ className: 'back-control' })).toEqual(
    [],
  );
  expect(visibleText()).toContain(eventWhen(details).date);
  expect(visibleText()).toMatch(/Hosted by\s+Alice/);
  expect(
    renderer.root.findByProps({ id: 'event-photo' }).props['aria-label'],
  ).toBe('Change cover photo');
  expect(button('Save')).toBeDefined();
  await click('Cancel');
  expect(location.hash).toBe(`#event/${id}`);
  expect(requests.some((request) => request.options?.method === 'PATCH')).toBe(
    false,
  );
});

it.each([true, false])(
  'lets a host (creator: %s) send an update blast with retry-safe text and clear delivery guidance',
  async (isCreator) => {
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), {
      event: view({ viewer: { ...host, isCreator } }),
    });
    await reply(pending(`/api/events/${id}/activity`), {
      items: [],
      next: null,
    });
    await click('Email blast');
    expect(visibleText()).toContain(
      '1 person who answered and the other hosts',
    );
    expect(visibleText()).toContain(
      'get this by email, unless they turned off email for update blasts.',
    );
    for (const removed of [
      'always get a copy',
      'push',
      'in Activity',
      'You get a copy',
      '3 update blasts a day',
    ])
      expect(
        renderer.root
          .findByType('dialog')
          .findAll(
            (node) =>
              typeof node.type === 'string' &&
              node.children.some(
                (child) => typeof child === 'string' && child.includes(removed),
              ),
          ),
      ).toHaveLength(0);
    const send = renderer.root
      .findByType('dialog')
      .findByProps({ type: 'submit' });
    expect(labelText(send)).toBe('Send email blast');
    expect(send.props.disabled).toBe(true);
    // Every answer is chosen at first; hosts narrow the audience.
    const boxes = () =>
      renderer.root
        .findByType('dialog')
        .findAllByProps({ type: 'checkbox' })
        .filter((box) => box.type === 'input');
    expect(boxes().map((box) => box.props.checked)).toEqual([true, true, true]);
    const toggle = async (index: number, checked: boolean) =>
      act(async () => boxes()[index].props.onChange({ target: { checked } }));
    for (const index of [0, 1, 2]) await toggle(index, false);
    expect(visibleText()).toContain('Choose at least one answer.');
    // With nobody chosen, nothing claims who gets it.
    expect(visibleText()).not.toContain('get this by email');
    await toggle(1, true);
    await toggle(0, true);
    expect(visibleText()).toContain(
      'who answered Going or Maybe and the other hosts',
    );
    expect(boxes().map((box) => box.props.checked)).toEqual([
      true,
      true,
      false,
    ]);
    const field = renderer.root.findByType('dialog').findByType('textarea');
    await type(field.props.id, 'Bring a jacket');
    await submit();
    const first = pending(`/api/events/${id}/update-blasts`);
    expect(first.options?.method).toBe('POST');
    expect(JSON.parse(String(first.options?.body))).toMatchObject({
      id: expect.any(String),
      body: 'Bring a jacket',
      audience: ['going', 'maybe'],
    });
    expect(button('Sending…').props.disabled).toBe(true);
    await submit();
    expect(
      requests.filter((request) => request.path.endsWith('/update-blasts')),
    ).toHaveLength(1);
    await reply(first, { error: 'Connection interrupted. Try again.' }, 503);
    expect(visibleText()).toContain('Connection interrupted. Try again.');
    expect(
      renderer.root.findByType('dialog').findByType('textarea').props.value,
    ).toBe('Bring a jacket');
    await submit();
    const retry = pending(`/api/events/${id}/update-blasts`);
    expect(retry.options?.body).toBe(first.options?.body);
    await reply(retry, { id: JSON.parse(String(first.options?.body)).id });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(visibleText()).toContain('Update blast sent.');
    expect(pending(`/api/events/${id}/activity`)).toBeDefined();
  },
);

it('starts a new update blast attempt when its message changes after failure', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await click('Email blast');
  const fieldId = renderer.root.findByType('dialog').findByType('textarea')
    .props.id;
  await type(fieldId, 'First update');
  await submit();
  const first = pending(`/api/events/${id}/update-blasts`);
  await reply(first, { error: 'Try again.' }, 503);
  await type(fieldId, 'Corrected update');
  await submit();
  const corrected = pending(`/api/events/${id}/update-blasts`);
  expect(JSON.parse(String(corrected.options?.body)).id).not.toBe(
    JSON.parse(String(first.options?.body)).id,
  );
});

it.each([
  { viewer: { isHost: false, isCreator: false, response: 'going' } },
  {
    viewer: {
      isHost: false,
      isCreator: false,
      response: null,
      hostInvited: true,
    },
  },
  { viewer: host, cancelled: true },
])(
  'withholds the update blast control when unavailable: %j',
  async (overrides) => {
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), { event: view(overrides) });
    if (overrides.viewer.isCreator) await click('More event options');
    else
      expect(
        renderer.root.findAllByProps({ 'aria-label': 'Host controls' }),
      ).toHaveLength(0);
    expect(visibleText()).not.toContain('Email blast');
  },
);

it.each([
  { cancelled: false, over: false },
  { cancelled: true, over: false },
  { cancelled: false, over: true },
])(
  'keeps creator deletion available with confirmation for %j',
  async (state) => {
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), {
      event: view({ viewer: host, ...state }),
    });
    await click('More event options');
    if (state.cancelled)
      expect(
        renderer.root.findAllByProps({ role: 'menuitem' }).map(labelText),
      ).toEqual(['Delete event']);
    await click('Delete event');
    expect(visibleText()).toContain('removes the event for everyone');
    expect(visibleText()).toContain('Guests won’t be notified');
    expect(requests.filter((r) => r.options?.method === 'DELETE')).toHaveLength(
      0,
    );
    await click('Cancel');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(requests.filter((r) => r.options?.method === 'DELETE')).toHaveLength(
      0,
    );
  },
);

it('excludes deletion from co-host controls', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...host, isCreator: false } }),
  });
  await click('More event options');
  expect(visibleText()).toContain('Cancel event');
  expect(visibleText()).not.toContain('Delete event');
});

it('blocks duplicate deletion, preserves failures for retry, and returns to Events only after success', async () => {
  location.hash = `#event/${id}`;
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: host, cancelled: true }),
  });
  await click('More event options');
  await click('Delete event');
  const confirm = button('Delete event');
  await act(async () => {
    confirm.props.onClick();
    confirm.props.onClick();
  });
  expect(requests.filter((r) => r.options?.method === 'DELETE')).toHaveLength(
    1,
  );
  expect(button('Cancel').props.disabled).toBe(true);
  expect(button('Saving…').props.disabled).toBe(true);
  await reply(
    pending(`/api/events/${id}`, 'DELETE'),
    { error: 'Could not delete. Try again.' },
    503,
  );
  expect(location.hash).toBe(`#event/${id}`);
  expect(visibleText()).toContain('Could not delete. Try again.');
  await click('Delete event');
  await reply(pending(`/api/events/${id}`, 'DELETE'), { ok: true });
  expect(location.hash).toBe('#events');
});

it('does not redirect after leaving while deletion is pending', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await click('More event options');
  await click('Delete event');
  await click('Delete event');
  const request = pending(`/api/events/${id}`, 'DELETE');
  await act(async () => renderer.unmount());
  location.hash = '#settings';
  expect(request.options?.signal?.aborted).toBe(true);
  await reply(request, { ok: true });
  expect(location.hash).toBe('#settings');
});

it.each([
  ['creator', true],
  ['co-host', false],
] as const)(
  'shows the event link with a copy button for the %s',
  async (_, isCreator) => {
    const viewer = { ...host, isCreator };
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { standalone: false, clipboard: { writeText } });
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), { event: view({ viewer }) });
    expect(visibleText()).not.toContain('Share link');
    expect(visibleText()).not.toContain('Edit hosts');
    await click('Invite people');
    expect(visibleText()).toContain(
      'It works even if they’re not on slowmass.',
    );
    // The link itself only shows if copying fails.
    const field = () =>
      renderer.root.findAllByProps({ 'aria-label': 'Your event link' });
    expect(field()).toHaveLength(0);
    await click('Copy event link');
    expect(writeText).toHaveBeenCalledWith(url);
    expect(visibleText()).toContain('Link copied.');

    await act(async () => renderer.unmount());
    requests = [];
    forget();
    vi.stubGlobal('navigator', { standalone: false });
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), { event: view({ viewer }) });
    await click('Invite people');
    await click('Copy event link');
    expect(visibleText()).toContain('Couldn’t copy the link.');
    expect(field()[0].props.value).toBe(url);
  },
);

it('opens Invite people only the first time a created event loads', async () => {
  const dialogs = () =>
    renderer.root
      .findAllByType('dialog')
      .filter((dialog) => dialog.findAllByType(CopyLink).length > 0);
  remember('event-created', id);
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  expect(dialogs()).toHaveLength(1);
  await click('Close invite people');
  expect(dialogs()).toHaveLength(0);

  await act(async () => renderer.unmount());
  // Returning shows the remembered page at once.
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  expect(button('Invite people')).toBeDefined();
  expect(dialogs()).toHaveLength(0);
});

it('searches connections and invites members to co-host without email', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await type('event-title', 'Unsaved dinner title');
  await click('Add hosts');
  const bob = { id: 'bob', handle: 'bob', displayName: 'Bob', hasAvatar: true };
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [bob],
    next: null,
  });
  expect(renderer.root.findAllByProps({ type: 'email' })).toHaveLength(0);
  const search = renderer.root.findByProps({ type: 'search' });
  await act(async () => search.props.onChange({ target: { value: 'Bob' } }));
  await submit();
  expect(pending(`/api/events/${id}/host-candidates`).path).toContain('q=Bob');
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [bob],
    next: null,
  });
  await click('Ask Bob to co-host');
  const added = pending(`/api/events/${id}/hosts`);
  expect(added.options?.method).toBe('POST');
  expect(JSON.parse(String(added.options?.body))).toEqual({ userId: 'bob' });
  await reply(added, { ok: true });
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [],
    next: null,
  });
  expect(visibleText()).toContain('Pending');
  expect(visibleText()).not.toContain('bob@example.com');
  await click('Cancel request to Bob');
  const removed = pending(`/api/events/${id}/hosts`);
  expect(removed.options?.method).toBe('DELETE');
  expect(JSON.parse(String(removed.options?.body))).toEqual({ userId: 'bob' });
  await reply(removed, { ok: true });
  await click('Done');
  expect(renderer.root.findByProps({ id: 'event-title' }).props.value).toBe(
    'Unsaved dinner title',
  );
  await click('Add hosts');
  expect(visibleText()).not.toContain('Pending');
});

it('offers retry after connection loading fails, appends more, and ignores an invite response after closing', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await click('Add hosts');
  await reply(
    pending(`/api/events/${id}/host-candidates`),
    { error: 'Try later' },
    503,
  );
  expect(visibleText()).toContain('Try later');
  await click('Retry');
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [{ id: 'bob', handle: 'bob', displayName: 'Bob', hasAvatar: true }],
    next: 'bob',
  });
  await click('Show more connections');
  expect(pending(`/api/events/${id}/host-candidates`).path).toContain(
    'after=bob',
  );
  // Loaded connections stay invitable while the next page loads.
  expect(button('Ask Bob to co-host').props.disabled).toBe(false);
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [{ id: 'cat', handle: 'cat', displayName: 'Cat', hasAvatar: true }],
    next: null,
  });
  expect(visibleText()).toContain('Cat');
  await click('Ask Bob to co-host');
  const request = pending(`/api/events/${id}/hosts`);
  await act(async () => renderer.unmount());
  expect(request.options?.signal?.aborted).toBe(true);
  await reply(request, { ok: true });
});

it('keeps the event draft and invitation available after a failed host mutation', async () => {
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  await type('event-description', 'Unsaved description');
  await click('Add hosts');
  const bob = { id: 'bob', handle: 'bob', displayName: 'Bob', hasAvatar: true };
  await reply(pending(`/api/events/${id}/host-candidates`), {
    items: [bob],
    next: null,
  });
  await click('Ask Bob to co-host');
  expect(button('Done').props.disabled).toBe(true);
  expect(button('Close hosts').props.disabled).toBe(true);
  await reply(pending(`/api/events/${id}/hosts`), { error: 'Try later' }, 503);
  expect(visibleText()).toContain('Try later');
  expect(button('Ask Bob to co-host').props.disabled).toBe(false);
  expect(
    renderer.root.findByProps({ 'aria-label': 'People asked to host' })
      .children,
  ).toHaveLength(0);
  await click('Done');
  expect(
    renderer.root.findByProps({ id: 'event-description' }).props.value,
  ).toBe('Unsaved description');
});

it.each(['Done', 'Close hosts'])(
  '%s closes host management without changing saved invitations or the event draft',
  async (close) => {
    await mount(
      createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
    );
    await reply(pending(`/api/events/${id}`), {
      event: view({ viewer: host }),
    });
    await type('event-title', 'Draft title');
    await click('Add hosts');
    expect(visibleText()).toContain('No one waiting to accept.');
    const bob = {
      id: 'bob',
      handle: 'bob',
      displayName: 'Bob',
      hasAvatar: true,
    };
    await reply(pending(`/api/events/${id}/host-candidates`), {
      items: [bob],
      next: null,
    });
    await click('Ask Bob to co-host');
    await reply(pending(`/api/events/${id}/hosts`), { ok: true });
    const writes = requests.filter(
      (request) => request.options?.method === 'POST',
    ).length;
    await click(close);
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(renderer.root.findByProps({ id: 'event-title' }).props.value).toBe(
      'Draft title',
    );
    expect(
      requests.filter((request) => request.options?.method === 'POST'),
    ).toHaveLength(writes);
    await click('Add hosts');
    expect(visibleText()).toContain('Pending');
    expect(visibleText().replace(/\s+/g, ' ')).toContain('8 of 10 spots left');
  },
);

it('leaves the editor after a co-host stops hosting', async () => {
  const cohost = {
    handle: 'bob',
    displayName: 'Bob',
    hasAvatar: true,
    isCreator: false,
    isViewer: true,
  };
  await mount(
    createElement(EditEvent, { id, onSaved: vi.fn(), onCancel: vi.fn() }),
  );
  await reply(pending(`/api/events/${id}`), {
    event: view({
      viewer: { ...host, isCreator: false },
      hosts: [...details.hosts, cohost],
    }),
  });
  await click('Add hosts');
  await click('Stop hosting');
  await reply(pending(`/api/events/${id}/hosts/bob`), { ok: true });
  expect(location.hash).toBe('#events');
});

it('confirms before declining a co-host invitation', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  const invited = {
    isHost: false,
    isCreator: false,
    hostInvited: true,
    hostInvitedBy: 'Alice Avery',
    response: 'maybe',
  };
  await reply(pending(`/api/events/${id}`), {
    event: view({ counts: null, viewer: invited }),
  });
  const rsvp = () =>
    renderer.root.findByProps({ className: 'event-section event-rsvp' });
  expect(rsvp().props['data-pinned']).toBeUndefined();
  await click('Decline');
  expect(renderer.root.findByType('dialog')).toBeDefined();
  expect(visibleText()).toMatch(/Alice Avery\s+would need to invite you/);
  await cancelDialog();
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  expect(requests.some((r) => r.path.endsWith('/hosting'))).toBe(false);
  await click('Decline');
  await act(async () =>
    renderer.root
      .findByType('dialog')
      .findAllByType('button')
      .find((item) => item.children.join('') === 'Decline')!
      .props.onClick(),
  );
  const declined = pending(`/api/events/${id}/hosting`, 'DELETE');
  await reply(declined, { ok: true });
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...invited, hostInvited: false } }),
  });
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  expect(visibleText()).not.toContain('invited you to co-host');
  expect(rsvp().props['data-pinned']).toBe(true);
});

it('asks invited members to accept hosting', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: null,
      viewer: {
        isHost: false,
        isCreator: false,
        hostInvited: true,
        hostInvitedBy: 'Alice Avery',
        response: null,
      },
    }),
  });
  expect(visibleText()).toMatch(
    /Alice Avery\s+invited you to co-host\. Co-hosts are shown to everyone with the link\./,
  );
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Invite people' }),
  ).toHaveLength(0);
  await click('Accept co-host invitation');
  const accepted = pending(`/api/events/${id}/hosting`);
  expect(accepted.options?.method).toBe('POST');
  await reply(accepted, { ok: true });
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  expect(visibleText()).not.toContain('invited you to co-host');
  expect(button('Invite people')).toBeDefined();
});

it('gives hosts a controls bar in place of the pinned RSVP bar', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: host, counts: null }),
  });
  const bar = renderer.root.findByProps({ 'aria-label': 'Host controls' });
  expect(
    bar.findAllByType('button').map((item) => item.props['aria-label']),
  ).toEqual(['Invite people', undefined, 'Edit event', 'More event options']);
  expect(labelText(bar.findAllByType('button')[1])).toBe('Email blast');
  const rsvp = renderer.root.findByProps({
    className: 'event-section event-rsvp',
  });
  expect(rsvp.props['data-pinned']).toBeUndefined();
  await act(async () => renderer.unmount());

  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ counts: null }),
  });
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Host controls' }),
  ).toHaveLength(0);
  expect(
    renderer.root.findByProps({ className: 'event-section event-rsvp' }).props[
      'data-pinned'
    ],
  ).toBeUndefined();
});

it.each(['going', 'maybe', 'declined'] as const)(
  'keeps the guest RSVP sticky after answering %s',
  async (response) => {
    await mount(createElement(EventPage, { id, linkProfiles: true }));
    await reply(pending(`/api/events/${id}`), {
      event: view({ viewer: { ...view().viewer, response } }),
    });
    const rsvp = renderer.root.findByProps({
      className: 'event-section event-rsvp',
    });
    expect(rsvp.props['data-pinned']).toBe(true);
    expect(rsvp.parent?.findByType(EventSummary)).toBeDefined();
  },
);

it('puts the message composer above the event activity', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...host, response: 'going' } }),
  });
  await reply(pending(`/api/events/${id}/activity`), {
    items: [],
    next: null,
  });
  const text = visibleText();
  expect(text.indexOf('No activity yet.')).toBeGreaterThan(-1);
  const section = renderer.root.findByProps({
    'aria-labelledby': `activity-${id}`,
  });
  const order = section
    .findAll((node) => typeof node.type === 'string')
    .filter((node) => node.type === 'p' || node.type === 'form')
    .map((node) => node.type);
  expect(order.indexOf('form')).toBeLessThan(order.indexOf('p'));
});

it('shows older event activity through the fallback button and rereads it after posting', async () => {
  const entry = (key: string, body: string) => ({
    key,
    kind: 'message',
    id: key,
    status: null,
    body,
    createdAt: startsAt,
    handle: 'alice',
    displayName: 'Alice',
    hasAvatar: true,
    canDelete: false,
  });
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...host, response: 'going' } }),
  });
  await reply(pending(`/api/events/${id}/guests`), { items: [], next: null });
  await reply(pending(`/api/events/${id}/activity`), {
    items: [entry('m2', 'Newest')],
    next: 'm2',
  });
  await click('Show more activity');
  expect(pending(`/api/events/${id}/activity`).path).toContain('cursor=m2');
  // Earlier entries stay while the next page loads.
  expect(visibleText()).toContain('Newest');
  await reply(pending(`/api/events/${id}/activity`), {
    items: [entry('m1', 'Oldest')],
    next: null,
  });
  expect(visibleText()).toContain('Oldest');
  expect(visibleText()).not.toContain('Show more activity');
  await act(async () =>
    renderer.root
      .findByType('textarea')
      .props.onChange({ target: { value: 'Hello' } }),
  );
  await submit();
  await reply(pending(`/api/events/${id}/messages`, 'POST'), { ok: true });
  // Posting rereads both loaded pages as one fresh cursor chain, in one
  // request.
  expect(pending(`/api/events/${id}/activity`).path).toBe(
    `/api/events/${id}/activity?pages=2`,
  );
  await reply(pending(`/api/events/${id}/activity`), {
    pages: [
      { items: [entry('m3', 'Hello'), entry('m2', 'Newest')], next: 'm2' },
      { items: [entry('m2', 'Newest'), entry('m1', 'Oldest')], next: null },
    ],
  });
  const rows = renderer.root.findAll(
    (node) => node.type === 'li' && node.props.className === 'comment-row',
  );
  expect(rows).toHaveLength(3);
});

it('likes event activity from its row and lists likers by name', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...host, response: 'going' } }),
  });
  await reply(pending(`/api/events/${id}/activity`), {
    items: [
      {
        key: 'r:bob',
        kind: 'response',
        id: null,
        status: 'going',
        body: '',
        createdAt: startsAt,
        handle: 'bob_q1',
        displayName: 'Bob B',
        hasAvatar: false,
        canDelete: false,
        blast: false,
        audience: null,
        photo: null,
        likeCount: 0,
        liked: 0,
      },
    ],
    next: null,
  });
  await click('Like RSVP');
  const path = `/api/events/${id}/activity/r%3Abob/like`;
  const like = pending(path, 'PUT');
  expect(button('Like RSVP').props.disabled).toBe(true);
  await reply(like, { error: 'Try again.' }, 503);
  expect(visibleText()).toContain('Try again.');
  await click('Like RSVP');
  await reply(pending(path, 'PUT'), { likeCount: 1, liked: 1 });
  expect(button('Unlike RSVP').props['aria-pressed']).toBe(true);
  await click('See 1 RSVP likes');
  await reply(pending(`${path}s`), {
    items: [{ handle: 'dana_x2', displayName: 'Dana', hasAvatar: false }],
    next: null,
  });
  expect(visibleText()).toContain('Dana');
  expect(visibleText()).not.toContain('dana_x2');
});

it('labels update blasts and their audience, and posts a photo with an optional caption', async () => {
  const createUrl = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:message-photo');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: { ...host, response: 'going' } }),
  });
  await reply(pending(`/api/events/${id}/guests`), { items: [], next: null });
  const base = {
    status: null,
    createdAt: startsAt,
    hasAvatar: true,
    canDelete: false,
    blast: false,
    audience: null,
    photo: null,
  };
  await reply(pending(`/api/events/${id}/activity`), {
    items: [
      {
        ...base,
        key: 'm:blast',
        kind: 'message',
        id: 'blast',
        body: 'Door code 4417',
        handle: 'alice',
        displayName: 'Alice',
        blast: true,
        audience: ['going', 'maybe'],
      },
      {
        ...base,
        key: 'm:photo',
        kind: 'message',
        id: 'photo',
        body: '',
        handle: 'bob',
        displayName: 'Bob',
        photo: {
          url: `/media/events/${id}/messages/photo`,
          width: 120,
          height: 80,
        },
      },
    ],
    next: null,
  });
  expect(visibleText()).toContain('Update blast · Sent to Going, Maybe');
  const enlarge = button('Enlarge photo from Bob');
  expect(enlarge.findByType('img').props).toMatchObject({
    src: `/media/events/${id}/messages/photo`,
    alt: 'Photo from Bob',
    width: 120,
    height: 80,
  });
  // A photo alone can be posted; the caption is optional.
  expect(button('Post message').props.disabled).toBe(true);
  const file = new File(['synthetic photo'], 'party.webp', {
    type: 'image/webp',
  });
  await act(async () =>
    renderer.root
      .findByProps({ 'aria-label': 'Add a photo' })
      .props.onChange({ target: { files: [file], value: '' } }),
  );
  expect(createUrl).toHaveBeenCalledWith(file);
  expect(renderer.root.findByProps({ alt: 'Photo to post' }).props.src).toBe(
    'blob:message-photo',
  );
  expect(button('Post message').props.disabled).toBe(false);
  await submit();
  const upload = pending(`/api/events/${id}/message-photos/`);
  expect(upload.options?.method).toBe('PUT');
  const uploadId = upload.path.split('/').at(-1);
  await reply(upload, { error: 'Try again.' }, 503);
  expect(visibleText()).toContain('Try again.');
  await submit();
  const retry = pending(`/api/events/${id}/message-photos/`);
  // A retry reuses the upload ID, so the server converges on one photo.
  expect(retry.path.split('/').at(-1)).toBe(uploadId);
  await reply(retry, { ok: true });
  const post = pending(`/api/events/${id}/messages`, 'POST');
  expect(JSON.parse(String(post.options?.body))).toMatchObject({
    body: '',
    photo: uploadId,
  });
  await reply(post, { ok: true });
  expect(renderer.root.findAllByProps({ alt: 'Photo to post' })).toHaveLength(
    0,
  );
  expect(revoke).toHaveBeenCalledWith('blob:message-photo');
});

it('appends guests and events as their lists are extended', async () => {
  const guest = (handle: string) => ({
    handle,
    displayName: handle,
    hasAvatar: false,
  });
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: { going: 30, maybe: 0, declined: 0 },
      viewer: { ...host, response: 'going' },
    }),
  });
  await reply(pending(`/api/events/${id}/guests`), {
    items: [guest('ann')],
    next: 'ann',
  });
  await reply(pending(`/api/events/${id}/activity`), { items: [], next: null });
  await click('View all');
  await reply(pending(`/api/events/${id}/guests`), {
    items: [guest('ann')],
    next: 'ann',
  });
  await click('Show more guests');
  expect(pending(`/api/events/${id}/guests`).path).toContain('cursor=ann');
  await reply(pending(`/api/events/${id}/guests`), {
    items: [guest('ben')],
    next: null,
  });
  const dialog = renderer.root.findByType('dialog');
  expect(dialog.findAllByType('li')).toHaveLength(2);
  expect(visibleText()).toContain('ben');
  expect(visibleText()).not.toContain('Show more guests');
  await act(async () => renderer.unmount());

  const item = (eventId: string) => ({
    ...details,
    id: eventId,
    title: `Event ${eventId}`,
    isHost: false,
    response: null,
    counts: null,
    guests: 0,
  });
  await mount(createElement(EventsPage, { canCreate: false }));
  // Past starts loading only after Upcoming reaches its last page.
  await reply(pending('/api/events?when=upcoming'), {
    items: [item('u1')],
    next: 'u1',
  });
  expect(requests.some((r) => r.path.includes('when=past'))).toBe(false);
  await click('Show more events');
  await reply(pending('/api/events?when=upcoming&cursor=u1'), {
    items: [item('u2')],
    next: null,
  });
  await reply(pending('/api/events?when=past'), {
    items: [item('e1')],
    next: 'e1',
  });
  await click('Show more events');
  await reply(pending('/api/events?when=past&cursor=e1'), {
    items: [item('e2')],
    next: null,
  });
  for (const title of ['Event u1', 'Event u2', 'Event e1', 'Event e2'])
    expect(visibleText()).toContain(title);
  expect(visibleText()).not.toContain('Show more events');
});

it('groups upcoming events as themed rows with headcounts and your status', async () => {
  const row = (overrides: Record<string, unknown>) => ({
    ...details,
    isHost: false,
    response: null,
    counts: null,
    guests: 0,
    ...overrides,
  });
  await mount(createElement(EventsPage, { canCreate: true }));
  await reply(pending('/api/events?when=upcoming'), {
    items: [
      row({
        id: 'e0',
        title: 'Started',
        startsAt: Date.now() - 3600000,
        endsAt: Date.now() + 3600000,
        response: 'going',
        counts: { going: 1, maybe: 0 },
        guests: 1,
      }),
      row({
        id: 'e1',
        title: 'Hosted',
        isHost: true,
        counts: { going: 8, maybe: 2 },
        guests: 10,
        appearance: { theme: 'disco', fontPairing: 'classic' },
      }),
      row({
        id: 'e2',
        title: 'Answered',
        response: 'maybe',
        counts: { going: 0, maybe: 1 },
        guests: 1,
      }),
      row({ id: 'e3', title: 'Opened', guests: 3, location: '' }),
      row({ id: 'e4', title: 'Asked', hostInvited: true }),
    ],
    next: null,
  });
  await reply(pending('/api/events?when=past'), { items: [], next: null });
  expect(
    renderer.root
      .findAllByProps({ className: 'event-group-label' })
      .map((node) => node.children.join('')),
  ).toEqual(['Happening now', expect.stringMatching(/^January 2030$/)]);
  const rows = renderer.root.findAll(
    (node) => node.type === 'a' && node.props.className === 'event-row',
  );
  const text = (index: number) =>
    rows[index]
      .findAll(() => true)
      .flatMap((node) =>
        node.children.filter((child) => typeof child === 'string'),
      )
      .join(' ');
  expect(rows.map((node) => node.props.href)).toEqual(
    ['e0', 'e1', 'e2', 'e3', 'e4'].map((eventId) => `#event/${eventId}`),
  );
  expect(text(0)).toContain('Now');
  expect(text(0)).toContain('until');
  expect(text(1)).toContain('1 Main St · 8 going · 2 maybe');
  expect(text(1)).toContain('Hosting');
  expect(rows[1].props.style['--event-row-detail']).toBe(palettes.disco.detail);
  expect(rows[1].findByType('img').props.src).toBe(details.thumbnailUrl);
  expect(text(2)).toContain('1 maybe');
  expect(text(2)).toContain('Maybe');
  // Without an answer, only the combined headcount.
  expect(text(3)).toContain('3 guests');
  expect(text(3)).not.toContain(' · 3 guests');
  expect(text(3)).toContain('Invited');
  expect(text(4)).toContain('Asked to co-host');
  expect(text(4)).toContain('No guests yet');
  // With no past events, the list just ends.
  expect(visibleText()).not.toContain('Past');
  expect(
    renderer.root.findByProps({
      className: 'new-event-link events-desktop-new',
    }).props.href,
  ).toBe('#new-event');
});

it('lists past events as flat rows, marking cancelled ones, below a note when nothing is upcoming', async () => {
  await mount(createElement(EventsPage, { canCreate: true }));
  await reply(pending('/api/events?when=upcoming'), { items: [], next: null });
  await reply(pending('/api/events?when=past'), {
    items: [
      {
        ...details,
        id: 'off',
        title: 'Called off',
        cancelled: true,
        isHost: false,
        response: 'going',
        counts: { going: 4, maybe: 0 },
        guests: 4,
      },
      {
        ...details,
        id: 'done',
        title: 'Done',
        isHost: true,
        response: 'going',
        counts: { going: 9, maybe: 1 },
        guests: 10,
      },
    ],
    next: null,
  });
  expect(visibleText()).toContain('No upcoming events');
  expect(visibleText()).toContain(
    'Create one and share its link with friends.',
  );
  expect(visibleText()).toContain('Past');
  expect(visibleText()).not.toContain('No events yet');
  const rows = renderer.root.findAll(
    (node) => node.type === 'a' && node.props['data-past'],
  );
  expect(rows.map((node) => node.props['data-cancelled'])).toEqual([
    true,
    undefined,
  ]);
  const text = (index: number) =>
    rows[index]
      .findAll(() => true)
      .flatMap((node) =>
        node.children.filter((child) => typeof child === 'string'),
      )
      .join(' ');
  expect(text(0)).toMatch(/Called off .*Jan.*Cancelled/);
  expect(text(0)).not.toContain('Went');
  expect(text(1)).toContain('1 Main St · 9 went');
  expect(text(1)).toContain('Hosted');
  expect(rows[0].findByType('img').props.src).toBe(details.thumbnailUrl);
});

it('says when there are no events at all, by whether the member can host', async () => {
  for (const canCreate of [true, false]) {
    forget();
    await mount(createElement(EventsPage, { canCreate }));
    expect(visibleText()).toContain('Loading events…');
    await reply(pending('/api/events?when=upcoming'), {
      items: [],
      next: null,
    });
    expect(visibleText()).toContain('Loading events…');
    await reply(pending('/api/events?when=past'), { items: [], next: null });
    expect(visibleText()).toContain('No events yet');
    expect(visibleText()).not.toContain('No upcoming events');
    expect(visibleText().includes('Create one')).toBe(canCreate);
    expect(
      renderer.root.findAllByProps({ href: '#new-event' }).length > 0,
    ).toBe(canCreate);
    await act(async () => renderer.unmount());
  }
});

it('shows a new member the event preview with a name field, then the event once named', async () => {
  location.hash = `#event/${id}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: null,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: null,
      appearance: { theme: 'golden-hour', fontPairing: 'handwritten' },
    }),
  });
  // The signed-out preview's content, with a name field instead of email.
  expect(visibleText()).toContain('Dinner');
  expect(visibleText()).toContain(eventWhen(details).date);
  expect(
    renderer.root.findByProps({ alt: 'Cover photo for Dinner' }).props.src,
  ).toBe(details.photoUrl);
  expect(rootStyle('--paper')).toBe(palettes['golden-hour'].paper);
  expect(visibleText()).toContain('Enter your name to see details and RSVP.');
  expect(visibleText()).toContain('Hosts and other guests see this name.');
  expect(visibleText()).not.toContain('What’s your name?');
  expect(
    renderer.root
      .findByProps({ className: 'joined-field' })
      .findByProps({ id: 'display-name' }).type,
  ).toBe('input');
  expect(button('Continue').props.type).toBe('submit');
  // Details wait for a name.
  expect(visibleText()).not.toContain('Bring a dish');
  expect(visibleText()).not.toContain('1 Main St');
  expect(visibleText()).not.toMatch(/Hosted by/);
  expect(renderer.root.findAllByProps({ 'aria-label': 'Your answer' })).toEqual(
    [],
  );
  await type('display-name', 'Bob');
  await submit();
  const save = pending('/api/people/self');
  expect(JSON.parse(String(save.options?.body))).toEqual({
    displayName: 'Bob',
    bio: '',
  });
  await reply(save, {
    profile: { handle: 'bob_k3j9z', displayName: 'Bob', bio: '', hasAvatar: 0 },
  });
  expect(location.hash).toBe(`#event/${id}`);
  await reply(pending(`/api/events/${id}`), { event: view({ counts: null }) });
  expect(visibleText()).toContain('Bring a dish');
  expect(visibleText()).toMatch(/Hosted by\s+Alice/);
  expect(button('Going')).toBeDefined();
});

it('opens an event link for a new member before showing its preview', async () => {
  location.hash = `#event/${token}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: null,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const opened = pending('/api/events/open');
  expect(JSON.parse(String(opened.options?.body))).toEqual({ token });
  await reply(opened, { id, event: view({ counts: null }) });
  expect(requests.some((request) => request.path === `/api/events/${id}`)).toBe(
    false,
  );
  expect(visibleText()).toContain('Enter your name to see details and RSVP.');
  expect(visibleText()).not.toContain('Bring a dish');
  expect(renderer.root.findByProps({ id: 'display-name' })).toBeDefined();
});

it('lets members without a photo change just their name', async () => {
  location.hash = '#edit';
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'alex_c_k3j9z',
        displayName: 'Alex',
        bio: '',
        hasAvatar: 0,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  expect(renderer.root.findAllByProps({ id: 'handle' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ id: 'bio' })).toHaveLength(0);
  expect(visibleText()).not.toContain('alex_c_k3j9z');
  await type('display-name', 'Alex C');
  await submit();
  const save = pending('/api/people/self');
  expect(JSON.parse(String(save.options?.body))).toEqual({
    displayName: 'Alex C',
    bio: '',
  });
  await reply(save, {
    profile: {
      handle: 'alex_c_k3j9z',
      displayName: 'Alex C',
      bio: '',
      hasAvatar: 0,
    },
  });
  expect(location.hash).toBe('#settings');
});

it.each(['feed', 'compose', 'profile/erin'])(
  'gates %s without private reads and resumes it after photo setup',
  async (destination) => {
    location.hash = `#event/${id}`;
    await mount(
      createElement(MemberApp, {
        initialProfile: {
          handle: 'erin',
          displayName: 'Erin',
          bio: '',
          hasAvatar: 0,
        },
        onSignOut: vi.fn(),
        signingOut: false,
      }),
    );
    await reply(pending(`/api/events/${id}`), {
      event: view({ counts: null }),
    });
    const nav = renderer.root.findByProps({ 'aria-label': 'Main navigation' });
    expect(nav.findAllByProps({ className: 'nav-lock' })).toHaveLength(0);
    expect(nav.findAllByType('img')).toHaveLength(0);
    const target = nav
      .findAllByType('a')
      .find(
        (link) =>
          link.props.href === `#${destination}` &&
          link.props.className === 'nav-link',
      )!;
    expect(target.props['aria-description']).toContain('Set up your username');
    const before = requests.length;
    await act(async () => {
      location.hash = `#${destination}`;
      window.dispatchEvent(new Event('hashchange'));
    });
    expect(visibleText()).toContain('Set up your account');
    expect(visibleText()).toContain('Follow requests need your approval');
    expect(renderer.root.findAllByType(AvatarForm)).toHaveLength(0);
    const back = renderer.root.findByProps({
      className: 'button-link',
    });
    expect(back.props.href).toBe(`#event/${id}`);
    expect(requests.slice(before)).toEqual([]);
    expect(button('Continue').props.className).toBe('primary-button');
    await click('Continue');
    expect(button('Finish').props.disabled).toBe(true);
    expect(button('Choose profile photo')).toBeDefined();
    await selectSetupPhoto();
    expect(requests.slice(before)).toEqual([]);
    await type('handle', 'erin_photos');
    await submit();
    const username = pending('/api/people/self');
    expect(JSON.parse(String(username.options?.body))).toEqual({
      handle: 'erin_photos',
      displayName: 'Erin',
      bio: '',
    });
    await reply(username, {
      profile: {
        handle: 'erin_photos',
        displayName: 'Erin',
        bio: '',
        hasAvatar: 0,
      },
    });
    expect(visibleText()).toContain('Set up your account');
    expect(button('Finishing…').props.disabled).toBe(true);
    await reply(pending('/api/avatar'), { ok: true });
    expect(
      requests.some((request) => request.path === '/api/people/erin'),
    ).toBe(false);
    await act(async () => window.dispatchEvent(new Event('hashchange')));
    expect(location.hash).toBe(
      destination.startsWith('profile/')
        ? '#profile/erin_photos'
        : `#${destination}`,
    );
    expect(
      renderer.root.findAllByProps({ className: 'nav-lock' }),
    ).toHaveLength(0);
    expect(renderer.root.findAllByType(AvatarForm)).toHaveLength(0);
    expect(visibleText()).not.toContain('Set up your account');
  },
);

it('lets members leave setup for their event without changing access', async () => {
  location.hash = `#event/${id}`;
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'erin',
        displayName: 'Erin',
        bio: '',
        hasAvatar: 0,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending(`/api/events/${id}`), { event: view({ counts: null }) });
  await act(async () => {
    location.hash = '#compose';
    window.dispatchEvent(new Event('hashchange'));
  });
  const href = renderer.root.findByProps({
    className: 'button-link',
  }).props.href;
  await act(async () => {
    location.hash = href;
    window.dispatchEvent(new Event('hashchange'));
  });
  await reply(pending(`/api/events/${id}`), { event: view({ counts: null }) });
  expect(visibleText()).toContain('RSVP to see guest updates and messages');
  expect(renderer.root.findAllByProps({ className: 'nav-lock' })).toHaveLength(
    0,
  );
});

it('retries a failed preview cover and releases its in-memory URL on unmount', async () => {
  const createUrl = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:preview');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await mount(
    createElement(EventPreview, {
      token,
      preview: {
        title: 'Dinner',
        date: 'Friday',
        width: 4,
        height: 3,
        appearance: originalAppearance,
      },
    }),
  );
  await reply(pending('/api/event-link/photo'), {}, 503);
  expect(visibleText()).toContain('Couldn’t load the event photo');
  await click('Try photo again');
  const request = pending('/api/event-link/photo');
  request.settled = true;
  await act(async () =>
    request.resolve(
      new Response(new Uint8Array([1]), {
        headers: { 'Content-Type': 'image/webp' },
      }),
    ),
  );
  expect(createUrl).toHaveBeenCalledOnce();
  expect(renderer.root.findByType('img').props.src).toBe('blob:preview');
  await act(async () => renderer.unmount());
  expect(revoke).toHaveBeenCalledWith('blob:preview');
});

it('links available avatars in host, guest, activity, and host-dialog sections', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view({ viewer: host }) });
  const people = [
    { handle: 'bob', displayName: 'Bob', hasAvatar: true },
    { handle: 'carol', displayName: 'Carol', hasAvatar: false },
  ];
  await reply(pending(`/api/events/${id}/guests`), {
    items: people,
    next: null,
  });
  await reply(pending(`/api/events/${id}/activity`), {
    items: people.map((person) => ({
      ...person,
      key: person.handle,
      kind: 'response',
      id: null,
      status: 'going',
      body: '',
      createdAt: Date.now(),
      canDelete: false,
    })),
    next: null,
  });
  const avatarLinks = () =>
    renderer.root
      .findAllByType('a')
      .filter((link) => link.props.className === 'event-person-link');
  expect(avatarLinks().map((link) => link.props.href)).toEqual([
    '#profile/alice',
    '#profile/bob',
    '#profile/bob',
  ]);
  expect(
    avatarLinks().every((link) => link.props['aria-label'].startsWith('View ')),
  ).toBe(true);
  expect(
    renderer.root.findAllByProps({ className: 'event-person-initial' }),
  ).toHaveLength(2);
});

it('shows only inert portraits and an overflow count before RSVP', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: null,
      guestPreview: {
        total: 7,
        portraits: Array.from({ length: 7 }, (_, i) => ({
          initial: 'A',
          avatarHandle: `guest${i}`,
        })),
      },
    }),
  });
  const row = renderer.root.findByProps({ 'aria-label': 'Guest preview' });
  expect(row.findAllByType('img')).toHaveLength(4);
  expect(row.findAllByType('a')).toHaveLength(0);
  expect(row.findAllByType('button')).toHaveLength(0);
  expect(
    row.findByProps({ className: 'event-guest-more' }).children.join(''),
  ).toBe('+3');
  expect(visibleText()).toMatch(/7\s+guests/);
  expect(visibleText()).toContain('RSVP to see guest updates and messages');
  expect(
    requests.some((request) => /\/guests|\/activity/.test(request.path)),
  ).toBe(false);
});

it('fills remaining guest preview slots with Maybe guests after Going guests', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ counts: { going: 2, maybe: 4, declined: 1 } }),
  });
  const guest = (handle: string) => ({
    handle,
    displayName: handle,
    hasAvatar: true,
  });
  await reply(pending(`/api/events/${id}/guests?status=going`), {
    items: ['a', 'b'].map(guest),
    next: null,
  });
  await reply(pending(`/api/events/${id}/guests?status=maybe`), {
    items: ['c', 'd', 'e', 'f'].map(guest),
    next: null,
  });
  const row = renderer.root.findByProps({ className: 'event-guest-row' });
  expect(row.findAllByType('a').map((link) => link.props.href)).toEqual(
    ['a', 'b', 'c', 'd'].map((handle) => `#profile/${handle}`),
  );
  expect(button('View all 6 going or maybe').children).toEqual(['+', '2']);
});

it('summarizes guests in a row and lists every answer under View all', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({
      viewer: host,
      counts: { going: 7, maybe: 0, declined: 1 },
    }),
  });
  expect(visibleText()).toContain('7 going · 1 can’t go');
  const row = pending(`/api/events/${id}/guests`);
  expect(row.path).toBe(`/api/events/${id}/guests?status=going`);
  await reply(row, {
    items: [
      {
        handle: 'a1',
        displayName: 'Alexandra Montgomery-Whitfield',
        hasAvatar: true,
      },
      { handle: 'b1', displayName: 'Bob', hasAvatar: false },
      { handle: 'c1', displayName: 'Cy', hasAvatar: true },
      { handle: 'd1', displayName: 'Di', hasAvatar: true },
      { handle: 'e1', displayName: 'Ed', hasAvatar: true },
      { handle: 'f1', displayName: 'Flo', hasAvatar: true },
      { handle: 'g1', displayName: 'Gus', hasAvatar: true },
    ],
    next: null,
  });
  await reply(pending(`/api/events/${id}/activity`), { items: [], next: null });
  const guestRow = renderer.root.findByProps({ className: 'event-guest-row' });
  // A full row shows four guests and counts the rest; captions use first names
  // while assistive technology hears the whole name.
  expect(guestRow.findAllByType('li')).toHaveLength(5);
  expect(visibleText(renderer.toJSON())).toContain('Alexandra');
  expect(
    guestRow.findAllByProps({ className: 'visually-hidden' })[0].children,
  ).toEqual(['Alexandra Montgomery-Whitfield']);
  expect(button('View all 7 going').children).toEqual(['+', '3']);
  expect(renderer.root.findAllByProps({ role: 'tablist' })).toHaveLength(0);
  await click('View all');
  expect(renderer.root.findAllByProps({ role: 'tablist' })).toHaveLength(1);
  await reply(pending(`/api/events/${id}/guests?status=going`), {
    items: [
      {
        handle: 'a1',
        displayName: 'Alexandra Montgomery-Whitfield',
        hasAvatar: true,
      },
    ],
    next: null,
  });
  expect(visibleText()).toContain('Alexandra Montgomery-Whitfield');
  await click('Close guests');
  expect(renderer.root.findAllByProps({ role: 'tablist' })).toHaveLength(0);
});

it('shows maybe guests in the row when no one is going', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ viewer: host, counts: { going: 0, maybe: 2, declined: 0 } }),
  });
  expect(visibleText()).toContain('2 maybe');
  expect(pending(`/api/events/${id}/guests`).path).toBe(
    `/api/events/${id}/guests?status=maybe`,
  );
});

it.each(['onLoad', 'onError'])(
  'shows the loaded list thumbnail until the full cover settles (%s)',
  async (settled) => {
    await mount(createElement(EventsPage, { canCreate: true }));
    await reply(pending('/api/events?when=upcoming'), {
      items: [
        { ...details, isHost: true, response: null, counts: null, guests: 0 },
      ],
      next: null,
    });
    const row = renderer.root.findByProps({ className: 'event-row' });
    const src = row.findByType('img').props.src;
    row.props.onClick({
      currentTarget: {
        querySelector: () => ({
          complete: true,
          naturalWidth: 320,
          getAttribute: () => src,
        }),
      },
    });
    await act(async () =>
      renderer.update(createElement(EventPage, { id, linkProfiles: true })),
    );
    await reply(pending(`/api/events/${id}`), {
      event: view({ counts: null }),
    });
    const cover = button('Enlarge event photo').findByType('img');
    expect(cover.props.src).toBe(details.photoUrl);
    expect(button('Enlarge event photo').props.style.background).toContain(
      details.thumbnailUrl,
    );
    expect(cover.props.style.opacity).toBe(0);
    await act(async () => cover.props[settled]());
    expect(cover.props.style).toBeUndefined();
    expect(
      button('Enlarge event photo').props.style.background,
    ).toBeUndefined();
  },
);

it('opens the authorized event cover in the shared zoomable photo viewer and closes it', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), { event: view({ counts: null }) });
  expect(
    renderer.root.findAllByProps({ className: 'image-viewer' }),
  ).toHaveLength(0);
  expect(button('Enlarge event photo').props['aria-haspopup']).toBe('dialog');
  // CSS derives both the cover's shape and its wide-screen width from this.
  expect(button('Enlarge event photo').props.style).toEqual({
    '--event-photo-ratio': '4 / 3',
  });
  await click('Enlarge event photo');
  expect(button('Enlarge event photo').props['aria-expanded']).toBe(true);
  expect(
    renderer.root.findAllByProps({ className: 'photo-zoom-stage' }),
  ).toHaveLength(1);
  const photo = renderer.root.findByProps({ className: 'image-viewer-photo' });
  expect(photo.props.src).toBe(`/media/events/${id}`);
  expect(photo.props.alt).toBe('Cover photo for Dinner');
  expect(photo.props.width).toBe(4);
  expect(photo.props.height).toBe(3);
  expect(visibleText()).toContain('Loading event photo');
  await act(async () => photo.props.onLoad());
  expect(visibleText()).not.toContain('Loading event photo');
  await click('Close event photo');
  expect(
    renderer.root.findAllByProps({ className: 'image-viewer' }),
  ).toHaveLength(0);
  expect(button('Enlarge event photo').props['aria-expanded']).toBe(false);
});

it('keeps username conflicts in setup and preserves another member’s destination', async () => {
  location.hash = '#profile/alice';
  await mount(
    createElement(MemberApp, {
      initialProfile: {
        handle: 'erin',
        displayName: 'Erin',
        bio: '',
        hasAvatar: 0,
      },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/people/alice'), {
    profile: {
      handle: 'alice',
      displayName: 'Alice',
      bio: null,
      relationship: 'none',
    },
  });
  await click('Request to follow');
  expect(visibleText()).toContain('Set up your account');
  expect(
    renderer.root.findByProps({ className: 'button-link' }).props.href,
  ).toBe('#events');
  await click('Continue');
  await selectSetupPhoto();
  await type('handle', 'alice');
  await submit();
  await reply(
    pending('/api/people/self'),
    { error: 'That username is unavailable. Choose another.' },
    409,
  );
  expect(visibleText()).toContain('That username is unavailable');
  expect(renderer.root.findByProps({ id: 'handle' }).props.value).toBe('alice');
  expect(requests.some((request) => request.path === '/api/avatar')).toBe(
    false,
  );
  await type('handle', 'erin_photos');
  await submit();
  await reply(pending('/api/people/self'), {
    profile: {
      handle: 'erin_photos',
      displayName: 'Erin',
      bio: '',
      hasAvatar: 0,
    },
  });
  expect(location.hash).toBe('#profile/alice/join');
  await reply(pending('/api/avatar'), { ok: true });
  expect(location.hash).toBe('#profile/alice');
  await reply(pending('/api/people/alice'), {
    profile: {
      handle: 'alice',
      displayName: 'Alice',
      bio: null,
      relationship: 'none',
    },
  });
  expect(
    requests.some((request) => request.path === '/api/people/alice/request'),
  ).toBe(false);
  await click('Request to follow');
  expect(pending('/api/people/alice/request', 'POST')).toBeDefined();
});

async function selectSetupPhoto() {
  await act(async () =>
    renderer.root.findByType(AvatarForm).props.onSelect({
      id: crypto.randomUUID(),
      blob: new Blob(['synthetic crop'], { type: 'image/webp' }),
    }),
  );
}

it.each([false, true])(
  'offers calendar providers from the date row, beneath the crowned hosts (complete profile: %s)',
  async (linkProfiles) => {
    await mount(createElement(EventPage, { id, linkProfiles }));
    await reply(pending(`/api/events/${id}`), {
      event: view({ counts: null }),
    });
    const info = renderer.root.findByProps({
      className: 'event-information',
    });
    const children = info.children.filter(
      (child): child is ReactTestInstance => typeof child !== 'string',
    );
    // Add to calendar ends the date row; the location links to maps below it.
    const when = renderer.root.findByProps({
      className: 'event-detail-row event-when',
    });
    expect(when.children.at(-1)).toBe(button('Add to calendar'));
    const location = children.at(-1)!;
    expect(location.type).toBe('div');
    expect(
      location
        .findAllByType('span')
        .some((span) => span.children[0] === '1 Main St'),
    ).toBe(true);
    const maps = location.findByType('a');
    expect(location.children.at(-1)).toBe(maps);
    expect(maps.props['aria-label']).toBe('Open in Google Maps');
    expect(maps.props.href).toBe(
      'https://www.google.com/maps/search/?api=1&query=1%20Main%20St',
    );
    // The crowned hosts sit just above the date and location rows.
    const heading = renderer.root.findByProps({
      className: 'event-details event-heading',
    });
    const parts = heading.children.filter(
      (child): child is ReactTestInstance => typeof child !== 'string',
    );
    expect(parts[parts.indexOf(info) - 1].type).toBe(EventHostRow);
    const hosts = parts[parts.indexOf(info) - 1].findByProps({
      className: 'event-hosts',
    });
    // The description follows as a note signed by the one host.
    const quote = renderer.root.findByProps({ className: 'event-quote' });
    expect(parts[parts.indexOf(info) + 1].findByType('figure')).toBe(quote);
    expect(labelText(quote)).toContain('Bring a dish');
    expect(labelText(quote.findByType('figcaption'))).toBe('From Alice');
    expect(hosts.findByType('svg').props['aria-hidden']).toBe('true');
    expect(hosts.children[0]).toBe(hosts.findByType('svg'));
    const before = requests.length;
    await click('Add to calendar');
    const providers = renderer.root
      .findByProps({ 'aria-label': 'Calendar provider' })
      .findAllByType('a');
    expect(providers.map(labelText)).toEqual([
      'Google Calendar',
      'Apple Calendar',
      'Outlook',
    ]);
    const google = new URL(providers[0].props.href);
    expect(google.pathname).toBe('/calendar/render');
    expect(google.searchParams.get('action')).toBe('TEMPLATE');
    expect(google.searchParams.get('text')).toBe('Dinner');
    expect(providers[1].props.href).toBe(`/api/events/${id}/calendar.ics`);
    expect(new URL(providers[2].props.href).searchParams.get('subject')).toBe(
      'Dinner',
    );
    for (const provider of providers) {
      expect(provider.props.target).toBe('_blank');
      expect(provider.props.rel).toBe('noopener noreferrer');
      expect(decodeURIComponent(provider.props.href)).not.toContain(token);
    }
    expect(requests.slice(before)).toEqual([]);
    await act(async () =>
      renderer.root
        .findByType('dialog')
        .props.onCancel({ preventDefault: vi.fn() }),
    );
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await click('Add to calendar');
    await click('Close add to calendar');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  },
);

it('keeps the calendar action on the date row below multiple hosts when there is no location', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: true }));
  await reply(pending(`/api/events/${id}`), {
    event: view({
      counts: null,
      location: '',
      endsAt: startsAt + 7200000,
      hosts: [
        ...details.hosts,
        { ...details.hosts[0], handle: 'bob', displayName: 'Bob' },
      ],
    }),
  });
  expect(visibleText()).toContain('Alice and Bob');
  expect(
    renderer.root.findAllByProps({ className: 'event-host-crown' }),
  ).toHaveLength(1);
  const info = renderer.root.findByProps({ className: 'event-information' });
  const when = renderer.root.findByProps({
    className: 'event-detail-row event-when',
  });
  expect(info.children).toEqual([when]);
  expect(when.children.at(-1)).toBe(button('Add to calendar'));
  const heading = renderer.root.findByProps({
    className: 'event-details event-heading',
  });
  expect(heading.children.indexOf(renderer.root.findByType(EventHostRow))).toBe(
    heading.children.indexOf(info) - 1,
  );
  expect(labelText(renderer.root.findByType('figcaption'))).toBe(
    'From the hosts',
  );
  await act(async () => renderer.unmount());
});

it('does not offer calendar export for cancelled or inaccessible events', async () => {
  await mount(createElement(EventPage, { id, linkProfiles: false }));
  await reply(pending(`/api/events/${id}`), {
    event: view({ cancelled: true, counts: null }),
  });
  expect(visibleText()).not.toContain('Add to calendar');
  await act(async () => renderer.unmount());
  await mount(createElement(EventPage, { id, linkProfiles: false }));
  await reply(pending(`/api/events/${id}`), { error: 'Event not found.' }, 404);
  expect(visibleText()).not.toContain('Add to calendar');
});

it('falls back to a detail read when an older Worker returns only an event ID', async () => {
  await mount(createElement(EventRoute, { param: token, linkProfiles: true }));
  await reply(pending('/api/events/open'), { id });
  await reply(pending(`/api/events/${id}`), { event: view({ counts: null }) });
  expect(visibleText()).toContain('Bring a dish');
});

it('ignores an admission response after navigating to a different event', async () => {
  await mount(createElement(EventRoute, { param: token, linkProfiles: true }));
  const old = pending('/api/events/open');
  const other = '22222222-2222-4333-8444-555555555555';
  await act(async () =>
    renderer.update(
      createElement(EventRoute, { param: other, linkProfiles: true }),
    ),
  );
  expect(old.options?.signal?.aborted).toBe(true);
  await reply(pending(`/api/events/${other}`), {
    event: view({ id: other, title: 'Current event', counts: null }),
  });
  await reply(old, { id, event: view({ title: 'Old event', counts: null }) });
  expect(visibleText()).toContain('Current event');
  expect(visibleText()).not.toContain('Old event');
});
