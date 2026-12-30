import { PullToReload } from '../src/client/features/install';
import { Compose } from '../src/client/features/posts/Compose';
import { mockUploads } from './support/upload';
import { act, createElement, type ReactElement } from 'react';
import {
  create,
  type ReactTestRenderer,
  type ReactTestRendererJSON,
} from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forget } from '../src/client/api/memory';
import { Welcome } from '../src/client/features/welcome/Welcome';
import { MemberApp } from '../src/client/features/people/MemberApp';
import {
  Discover,
  DiscoverHistoryProvider,
} from '../src/client/features/people/Discover';
import { CommentHistoryProvider } from '../src/client/features/interactions';
import { Connections } from '../src/client/features/people/Connections';
import { ProfilePage } from '../src/client/features/people/ProfilePage';
import { PostDetail, PostList } from '../src/client/features/posts/Posts';
import { Notifications } from '../src/client/features/notifications/Notifications';
import { Interactions } from '../src/client/features/interactions/Interactions';
import { AvatarForm } from '../src/client/features/avatars/AvatarForm';
import { PostCropEditor } from '../src/client/features/posts/PostCropEditor';
import { fullPhoto } from '../src/client/features/posts/crop';

const authMocks = vi.hoisted(() => ({
  magicLink: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('better-auth/react', () => ({
  createAuthClient: () => ({
    signIn: { magicLink: authMocks.magicLink },
    signOut: authMocks.signOut,
  }),
}));
vi.mock('better-auth/client/plugins', () => ({ magicLinkClient: vi.fn() }));

type Request = {
  path: string;
  options?: RequestInit;
  settled: boolean;
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
};
let requests: Request[];
let renderer: ReactTestRenderer;
beforeEach(() => {
  // Screens remembered by an earlier test must not appear in the next.
  forget();
  mockUploads((path, options) => fetch(path, options));
  authMocks.magicLink.mockReset();
  authMocks.signOut.mockReset();
  requests = [];
  const events = new EventTarget();
  const documentEvents = new EventTarget();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('location', {
    hash: '#feed',
    search: '',
    origin: 'https://slowmass.com',
    reload: vi.fn(),
    replace: vi.fn(),
    assign: vi.fn((hash: string) => {
      location.hash = hash;
    }),
  });
  vi.stubGlobal('navigator', { standalone: false });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    removeEventListener:
      documentEvents.removeEventListener.bind(documentEvents),
    dispatchEvent: documentEvents.dispatchEvent.bind(documentEvents),
    querySelector: vi.fn(() => null),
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
  // Deliberately allow aborted responses to arrive: the client must ignore them.
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (path: string, options?: RequestInit) =>
        new Promise<Response>((resolve, reject) =>
          requests.push({ path, options, settled: false, resolve, reject }),
        ),
    ),
  );
});
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function mount(element: ReactElement) {
  await act(async () => {
    renderer = create(element);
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
function pending(path: string) {
  const request = requests.find(
    (item) => item.path.startsWith(path) && !item.settled,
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
async function click(label: string) {
  const button = renderer.root.findAllByType('button').find(
    (item) =>
      item.props['aria-label'] === label ||
      // Settings rows lead with an icon element; match their text.
      item.children.filter((child) => typeof child === 'string').join('') ===
        label,
  );
  expect(button, `Button ${label}`).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await act(async () => {
    button!.props.onClick();
  });
}
async function confirmAction(label: string) {
  const button = renderer.root
    .findByType('dialog')
    .findAllByType('button')
    .find((item) => item.children.join('') === label);
  expect(button, `Confirmation ${label}`).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await act(async () => button!.props.onClick());
}

it('shows a unified unread badge, preserves it on failures, and pauses polling while hidden', async () => {
  vi.useFakeTimers();
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/notifications/unread-count'), { count: 3 });
  expect(
    renderer.root.findByProps({ className: 'nav-badge' }).children,
  ).toEqual(['3']);
  expect(
    renderer.root.findByProps({ 'aria-label': 'Activity' }).props[
      'aria-description'
    ],
  ).toContain('3 unread notifications');
  Object.assign(document, { visibilityState: 'hidden' });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(60_000);
  });
  expect(
    requests.filter((request) => request.path.includes('unread-count')),
  ).toHaveLength(1);
  Object.assign(document, { visibilityState: 'visible' });
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await reply(pending('/api/notifications/unread-count'), {}, 503);
  expect(
    renderer.root.findByProps({ className: 'nav-badge' }).children,
  ).toEqual(['3']);
  await act(async () => window.dispatchEvent(new Event('focus')));
  const stale = pending('/api/notifications/unread-count');
  await act(async () => window.dispatchEvent(new Event('online')));
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(stale.options?.signal?.aborted).toBe(false);
  expect(
    requests.filter((request) => request.path.includes('unread-count')),
  ).toHaveLength(3);
  await reply(stale, { count: 100 });
  expect(
    renderer.root.findByProps({ className: 'nav-badge' }).children,
  ).toEqual(['99+']);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('hashchange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(
    requests.filter((request) => request.path.includes('unread-count')),
  ).toHaveLength(3);
  await act(async () => vi.advanceTimersByTime(30_000));
  await act(async () => window.dispatchEvent(new Event('focus')));
  await reply(pending('/api/notifications/unread-count'), { count: 0 });
  expect(renderer.root.findAllByProps({ className: 'nav-badge' })).toHaveLength(
    0,
  );
});

it('replaces an older badge read after a confirmed mutation and ignores its late result', async () => {
  location.hash = '#notifications';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const old = pending('/api/notifications/unread-count');
  await act(async () =>
    renderer.root.findByType(Notifications).props.onChange(),
  );
  const reads = requests.filter((request) =>
    request.path.includes('unread-count'),
  );
  expect(reads).toHaveLength(2);
  expect(old.options?.signal?.aborted).toBe(true);
  await reply(reads[1], { count: 1 });
  await reply(old, { count: 8 });
  expect(
    renderer.root.findByProps({ className: 'nav-badge' }).children,
  ).toEqual(['1']);
});

it('shows a new follower as a profile link without follow-request decisions', async () => {
  await mount(createElement(Notifications));
  await reply(pending('/api/notifications?'), {
    items: [
      {
        key: 'follower:bob',
        kind: 'follower',
        handle: 'bob',
        version: 1,
        unread: true,
        createdAt: 1,
      },
    ],
    next: null,
  });
  expect(visibleText().replace(/\s+/g, ' ')).toContain(
    'bob started following you.',
  );
  expect(renderer.root.findByType('a').props.href).toBe('#profile/bob');
  expect(renderer.root.findAllByType('button')).toHaveLength(0);
  expect(
    renderer.root.findByProps({ 'data-notification-key': 'follower:bob' }),
  ).toBeDefined();
});
it.each(['follow', 'dismiss'] as const)(
  'handles follow-back %s, retries failures, and refreshes eligibility',
  async (action) => {
    await mount(createElement(Notifications));
    const item = {
      key: 'follower:bob',
      kind: 'follower',
      handle: 'bob',
      version: 7,
      unread: true,
      createdAt: 1,
      canFollowBack: true,
    };
    await reply(pending('/api/notifications?'), { items: [item], next: null });
    const avatar = renderer.root.findByType('img');
    expect(renderer.root.findByType('img').props.src).toBe('/media/avatar/bob');
    const label =
      action === 'follow' ? 'Follow back' : 'Dismiss follow back for bob';
    const path =
      action === 'follow'
        ? '/api/people/bob/request'
        : '/api/notifications/dismiss-follow-back';
    await click(label);
    expect(
      renderer.root
        .findAllByType('button')
        .every((button) => button.props.disabled),
    ).toBe(true);
    const request = pending(path);
    expect(request.options?.method).toBe('POST');
    if (action === 'dismiss')
      expect(JSON.parse(String(request.options?.body))).toEqual({
        key: item.key,
        version: item.version,
      });
    await reply(request, { error: 'Try again.' }, 503);
    expect(visibleText()).toContain('Try again.');
    await click(label);
    await reply(pending(path), { ok: true });
    expect(renderer.root.findByType('img')).toBe(avatar);
    expect(visibleText()).not.toContain('Loading notifications');
    await reply(pending('/api/notifications?'), {
      items: [{ ...item, canFollowBack: false }],
      next: null,
    });
    expect(renderer.root.findAllByType('button')).toHaveLength(0);
    expect(renderer.root.findByType('img')).toBe(avatar);
    expect(visibleText()).toContain('started following you.');
  },
);
it('batches visible notification receipts, retries failure, and keeps seen requests actionable', async () => {
  vi.useFakeTimers();
  const onChange = vi.fn();
  let intersection: IntersectionObserverCallback;
  const takeRecords = vi.fn(() => []);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersection = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      takeRecords = takeRecords;
    },
  );
  const elements = ['request:bob', 'likes:one', 'comment:two'].map((key) => ({
    getAttribute: () => key,
  }));
  await act(async () => {
    renderer = create(createElement(Notifications, { onChange }), {
      createNodeMock: (node) =>
        node.type === 'ul' ? { querySelectorAll: () => elements } : null,
    });
  });
  await reply(pending('/api/notifications?'), {
    items: [
      {
        key: 'request:bob',
        kind: 'request',
        handle: 'bob',
        version: 1,
        unread: true,
        createdAt: 1,
      },
      {
        key: 'likes:one',
        kind: 'likes',
        postId: 'one',
        count: 2,
        version: 2,
        unread: true,
        createdAt: 2,
      },
      {
        key: 'comment:two',
        kind: 'comment',
        postId: 'two',
        handle: 'bob',
        body: 'Hi',
        version: 3,
        unread: true,
        createdAt: 3,
      },
    ],
    next: null,
  });
  expect(requests).toHaveLength(1);
  await act(async () =>
    intersection(
      elements.slice(0, 2).map((target) => ({
        target,
        isIntersecting: true,
        intersectionRatio: 1,
      })) as unknown as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    ),
  );
  await act(async () => vi.advanceTimersByTime(249));
  expect(requests).toHaveLength(1);
  await act(async () => vi.advanceTimersByTime(2));
  const receipt = pending('/api/notifications/read');
  const expected = {
    items: [
      { key: 'request:bob', version: 1 },
      { key: 'likes:one', version: 2 },
    ],
  };
  expect(JSON.parse(receipt.options!.body as string)).toEqual(expected);
  await reply(receipt, {}, 503);
  expect(onChange).not.toHaveBeenCalled();
  expect(visibleText()).toContain('Could not save read status. Retrying…');
  await act(async () => vi.advanceTimersByTime(1000));
  const retry = pending('/api/notifications/read');
  expect(JSON.parse(retry.options!.body as string)).toEqual(expected);
  await reply(retry, { ok: true });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(visibleText()).not.toContain('Could not save read status');
  expect(visibleText()).toContain('requested to follow you.');
  await click('Accept');
  await reply(pending('/api/people/bob/accept'), { ok: true });
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(visibleText()).not.toContain('Loading notifications…');
  expect(visibleText()).not.toContain('requested to follow you.');
  expect(renderer.root.findAllByType('img')).toHaveLength(2);
});
function noLogin() {
  expect(renderer.root.findAllByType('form')).toHaveLength(0);
  expect(visibleText()).not.toContain('Welcome to slowmass');
}

it('keeps the profile photo mounted through follow request and cancellation without restarting posts', async () => {
  await mount(createElement(ProfilePage, { handle: 'alice' }));
  const profile = { ...ownProfile, bio: null, relationship: 'none' };
  await reply(pending('/api/people/alice'), { profile });
  const avatar = renderer.root.findByProps({ src: '/media/avatar/alice' });
  for (const [label, action, relationship] of [
    ['Request to follow', 'request', 'pending'],
    ['Cancel request', 'cancel', 'none'],
  ]) {
    await click(label);
    await reply(pending(`/api/people/alice/${action}`), { ok: true });
    expect(renderer.root.findByProps({ src: '/media/avatar/alice' })).toBe(
      avatar,
    );
    expect(visibleText()).not.toContain('Loading profile');
    expect(
      renderer.root.findByProps({ 'aria-label': label }).props.disabled,
    ).toBe(true);
    await reply(pending('/api/people/alice'), {
      profile: { ...profile, relationship },
    });
    expect(renderer.root.findByProps({ src: '/media/avatar/alice' })).toBe(
      avatar,
    );
    expect(
      renderer.root.findAllByProps({ className: 'post-grid' }),
    ).toHaveLength(0);
  }
  expect(
    requests.filter((request) => request.path.startsWith('/api/posts?')),
  ).toHaveLength(1);
  expect(location.reload).not.toHaveBeenCalled();
});

it('clears a retained profile after denied revalidation and ignores late refreshes after navigation', async () => {
  await mount(createElement(ProfilePage, { handle: 'alice' }));
  const profile = { ...ownProfile, bio: null, relationship: 'none' };
  await reply(pending('/api/people/alice'), { profile });
  await click('Request to follow');
  await reply(pending('/api/people/alice/request'), { ok: true });
  await reply(
    pending('/api/people/alice'),
    { error: 'Profile unavailable' },
    403,
  );
  expect(renderer.root.findAllByType('img')).toHaveLength(0);
  expect(visibleText()).toContain('Profile unavailable');
  await click('Retry');
  await reply(pending('/api/people/alice'), { profile });
  await click('Request to follow');
  await reply(pending('/api/people/alice/request'), { ok: true });
  const late = pending('/api/people/alice');
  await act(async () =>
    renderer.update(createElement(ProfilePage, { handle: 'bob' })),
  );
  expect(late.options?.signal?.aborted).toBe(true);
  expect(renderer.root.findAllByType('img')).toHaveLength(0);
  await reply(pending('/api/people/bob'), {
    profile: { ...profile, handle: 'bob' },
  });
  await reply(late, { profile: { ...profile, relationship: 'accepted' } });
  expect(renderer.root.findByType('img').props.src).toBe('/media/avatar/bob');
  expect(renderer.root.findAllByProps({ className: 'post-grid' })).toHaveLength(
    0,
  );
});

it('deletes only the chosen feed card while preserving other photos, open comments, and drafts through refreshed counts', async () => {
  await mount(createElement(PostList));
  const target = { ...post('target'), isOwner: true };
  const survivor = post('survivor');
  await reply(pending('/api/posts?'), {
    items: [target, survivor],
    next: null,
  });
  const photo = renderer.root.findByProps({ src: survivor.mediaUrl });
  const card = renderer.root.findAllByType('article')[1];
  await act(async () =>
    card.findByProps({ 'aria-label': 'Show comments' }).props.onClick(),
  );
  await reply(pending('/api/interactions/survivor/comments?'), {
    items: [],
    next: null,
  });
  const field = card.findByType('textarea');
  await act(async () =>
    field.props.onChange({ target: { value: 'Keep my draft' } }),
  );
  await click('Post options');
  await click('Delete post');
  await act(async () =>
    renderer.root
      .findByType('dialog')
      .findByType('form')
      .props.onSubmit({ preventDefault: vi.fn() }),
  );
  await reply(pending('/api/posts/target'), { ok: true });
  expect(renderer.root.findAllByType('article')).toEqual([card]);
  expect(renderer.root.findByProps({ src: survivor.mediaUrl })).toBe(photo);
  expect(field.props.value).toBe('Keep my draft');
  await reply(pending('/api/posts?'), {
    items: [{ ...survivor, likeCount: 3, liked: 1, commentCount: 2 }],
    next: null,
  });
  expect(renderer.root.findByProps({ src: survivor.mediaUrl })).toBe(photo);
  expect(renderer.root.findByType('textarea')).toBe(field);
  expect(field.props.value).toBe('Keep my draft');
  expect(
    renderer.root.findByProps({ 'aria-label': 'Unlike post' }),
  ).toBeDefined();
  expect(
    requests.filter((request) =>
      request.path.startsWith('/api/interactions/survivor/comments?'),
    ),
  ).toHaveLength(1);
});
const ownProfile = {
  handle: 'alice',
  displayName: 'Alice',
  bio: 'Hello',
  hasAvatar: 1,
};
function post(id: string) {
  return {
    id,
    handle: 'alice',
    displayName: 'Alice',
    caption: `Photo ${id}`,
    altText: '',
    width: 100,
    height: 100,
    publishedAt: 1,
    isOwner: false,
    mediaUrl: `/media/post/${id}`,
    thumbnailUrl: `/media/post/${id}?size=grid`,
    likeCount: 0,
    commentCount: 0,
    liked: 0,
  };
}

const signedIn = {
  signInAvailable: true,
  user: { id: 'alice', name: 'Alice' },
  profile: ownProfile,
};

it('loads the feed after one bootstrap request without login, onboarding, or redundant account reads', async () => {
  await mount(createElement(Welcome));
  expect(visibleText()).toContain('Loading slowmass…');
  noLogin();
  expect(requests.map((request) => request.path)).toEqual(['/api/bootstrap']);
  await reply(pending('/api/bootstrap'), signedIn);
  expect(visibleText()).toContain('Loading posts…');
  expect(visibleText()).not.toContain('Create your profile');
  expect(requests.map((request) => request.path)).toEqual([
    '/api/bootstrap',
    '/api/posts?',
    '/api/notifications/unread-count?includeJoined=1&includeEvents=1&includeHosting=1&includeComments=1&includeEventLikes=1&includeUnread=1',
  ]);
  await reply(pending('/api/posts?'), { items: [], next: null });
  expect(visibleText()).toContain('No posts yet.');
  noLogin();
});

it('shows login only after bootstrap confirms a signed-out session', async () => {
  await mount(createElement(Welcome));
  noLogin();
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  expect(
    renderer.root.findByProps({ 'aria-label': 'Send sign-in link' }).props.type,
  ).toBe('submit');
  expect(visibleText()).not.toContain('No password is needed.');
  expect(visibleText()).not.toContain('Loading slowmass');
});

it('keeps uninvited addresses on the welcome form and allows a successful retry', async () => {
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  await act(async () => {
    renderer.root.findByProps({ id: 'email' }).props.onChange({
      target: { value: 'Uninvited@Example.com' },
    });
  });
  authMocks.magicLink.mockResolvedValueOnce({
    error: { code: 'INVITATION_REQUIRED', status: 403 },
  });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  expect(visibleText()).toContain('There’s no slowmass account for this email');
  expect(visibleText()).not.toContain('Open the sign-in link in your email.');
  expect(renderer.root.findByProps({ id: 'email' }).props.value).toBe(
    'Uninvited@Example.com',
  );
  expect(authMocks.magicLink).toHaveBeenLastCalledWith({
    email: 'uninvited@example.com',
    callbackURL: '/',
    errorCallbackURL: '/?error=signin',
  });
  // After joining through an invite link, the same address can retry in place.
  authMocks.magicLink.mockResolvedValueOnce({
    data: { status: true },
    error: null,
  });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  expect(visibleText()).toContain('Open the sign-in link in your email.');
  expect(visibleText()).toContain('uninvited@example.com');
  expect(visibleText()).not.toContain('no slowmass account');
});

const inviteToken = 'b'.repeat(48);

it('asks signed-out invite link holders only for an email, tied to the link', async () => {
  location.hash = `#invite/${inviteToken}`;
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  expect(visibleText()).toContain('Checking this invite link…');
  const check = pending('/api/invite-link/check');
  expect(check.options?.method).toBe('POST');
  expect(JSON.parse(String(check.options?.body))).toEqual({
    token: inviteToken,
  });
  await reply(check, { available: true });
  expect(visibleText()).toContain('You’re invited to slowmass');
  await act(async () => {
    renderer.root.findByProps({ id: 'email' }).props.onChange({
      target: { value: 'Erin@Example.com ' },
    });
  });
  authMocks.magicLink.mockResolvedValueOnce({
    error: { code: 'INVITATION_REQUIRED', status: 403 },
  });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  expect(authMocks.magicLink).toHaveBeenLastCalledWith({
    email: 'erin@example.com',
    callbackURL: '/',
    errorCallbackURL: '/?error=invite',
    metadata: { inviteLink: inviteToken },
  });
  expect(visibleText()).toContain(
    'This invite link isn’t taking new people anymore.',
  );
  authMocks.magicLink.mockResolvedValueOnce({ error: null });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  expect(visibleText()).toContain('Open the sign-in link in your email.');
});

it('falls back to normal sign-in for an invite link that no longer works', async () => {
  location.hash = `#invite/${inviteToken}`;
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  await reply(pending('/api/invite-link/check'), { available: false });
  expect(visibleText()).toContain('This invite link isn’t available.');
  expect(visibleText()).not.toContain('You’re invited');
  await act(async () => {
    renderer.root.findByProps({ id: 'email' }).props.onChange({
      target: { value: 'bob@example.com' },
    });
  });
  authMocks.magicLink.mockResolvedValueOnce({ error: null });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  expect(authMocks.magicLink).toHaveBeenLastCalledWith({
    email: 'bob@example.com',
    callbackURL: '/',
    errorCallbackURL: '/?error=signin',
  });
});

it('explains a failed invite sign-in and asks members without a link to get an invite link', async () => {
  location.search = '?error=invite';
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: true,
    user: null,
    profile: null,
  });
  expect(visibleText()).toContain(
    'Sign in with your email. New here? Ask a member to text you an invite link.',
  );
  expect(visibleText()).toContain(
    'That sign-in link could not be used to join.',
  );
});

it('drops an invite link from the address when a member is already signed in', async () => {
  Object.assign(location, {
    hash: `#invite/${inviteToken}`,
    pathname: '/',
  });
  const replaceState = vi.fn(() => {
    location.hash = '';
  });
  window.history = { state: null, replaceState } as unknown as History;
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), signedIn);
  expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  expect(pending('/api/posts?')).toBeDefined();
  expect(
    requests.some((item) => item.path.startsWith('/api/invite-link')),
  ).toBe(false);
});

it('sends members who named themselves outside an event on to username and photo setup', async () => {
  location.hash = '';
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), { ...signedIn, profile: null });
  expect(visibleText()).toContain(
    'Next, you’ll choose a username and add a profile photo.',
  );
  await act(async () => {
    renderer.root.findByProps({ id: 'display-name' }).props.onChange({
      target: { value: 'Erin' },
    });
  });
  await act(async () => {
    await renderer.root.findByType('form').props.onSubmit({
      preventDefault: vi.fn(),
    });
  });
  await reply(pending('/api/people/self'), {
    profile: { handle: 'erin', displayName: 'Erin', bio: '', hasAvatar: 0 },
  });
  expect(location.hash).toBe('#photo');
});

it('shows your invite link with a copy button from the mail icon on your profile', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { standalone: false, clipboard: { writeText } });
  location.hash = '#profile/alice';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/people/alice'), {
    profile: { ...ownProfile, relationship: 'self' },
  });
  expect(requests.some((item) => item.path === '/api/invite-link')).toBe(false);
  await click('Share invite link');
  const first = pending('/api/invite-link');
  expect(first.options?.method).toBe('POST');
  await reply(
    first,
    { error: 'Could not get your invite link. Try again.' },
    409,
  );
  expect(visibleText()).toContain('Could not get your invite link.');
  await click('Try again');
  const url = `https://slowmass.com/#invite/${inviteToken}`;
  await reply(pending('/api/invite-link'), {
    url,
    expiresAt: Date.UTC(2030, 0, 8, 12),
  });
  expect(visibleText()).toContain(
    'Send the link to your friends to invite them to slowmass.',
  );
  expect(
    renderer.root.findByProps({ 'aria-label': 'Invite link' }).props.value,
  ).toBe(url);
  await click('Copy');
  expect(writeText).toHaveBeenCalledWith(url);
  expect(visibleText()).toContain('Link copied.');
});

it('offers the invite link only on your own profile', async () => {
  location.hash = '#profile/bob';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/people/bob'), {
    profile: {
      handle: 'bob',
      displayName: 'Bob',
      bio: null,
      relationship: 'none',
    },
  });
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Share invite link' }),
  ).toHaveLength(0);
});

it.each([403, 429, 500])(
  'does not describe other sign-in errors (%s) as missing invitations',
  async (status) => {
    await mount(createElement(Welcome));
    await reply(pending('/api/bootstrap'), {
      signInAvailable: true,
      user: null,
      profile: null,
    });
    authMocks.magicLink.mockResolvedValueOnce({
      error: { code: 'OTHER_ERROR', status },
    });
    await act(async () => {
      await renderer.root.findByType('form').props.onSubmit({
        preventDefault: vi.fn(),
      });
    });
    expect(visibleText()).toContain('Wait a minute and try again');
    expect(visibleText()).not.toContain('no slowmass account');
    expect(visibleText()).not.toContain('Open the sign-in link in your email.');
  },
);

it('does not mistake bootstrap failures for signed-out state or incomplete onboarding', async () => {
  vi.useFakeTimers();
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), { error: 'Unavailable' }, 503);
  await act(async () => vi.advanceTimersByTimeAsync(500));
  await reply(pending('/api/bootstrap'), { error: 'Unavailable' }, 503);
  noLogin();
  expect(visibleText()).toContain('We couldn’t load slowmass.');
  await click('Try again');
  expect(visibleText()).toContain('Loading slowmass…');
  expect(visibleText()).not.toContain('We couldn’t load slowmass.');
  await reply(pending('/api/bootstrap'), signedIn);
  noLogin();
  expect(visibleText()).toContain('Loading posts…');
});

it('times out stalled bootstrap, ignores late data, and retries without signing out', async () => {
  vi.useFakeTimers();
  await mount(createElement(Welcome));
  const first = pending('/api/bootstrap');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(19_999);
  });
  expect(visibleText()).toContain('Loading slowmass…');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(first.options?.signal?.aborted).toBe(true);
  noLogin();
  expect(visibleText()).toContain('We couldn’t load slowmass.');
  const second = requests.filter((item) => item.path === '/api/bootstrap')[1];
  second.settled = true;
  await click('Try again');
  await reply(first, { signInAvailable: true, user: null, profile: null });
  noLogin();
  expect(visibleText()).toContain('Loading slowmass…');
  await reply(pending('/api/bootstrap'), signedIn);
  await reply(pending('/api/posts?'), { items: [], next: null });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(visibleText()).toContain('No posts yet.');
  expect(visibleText()).not.toContain('We couldn’t load slowmass.');
  noLogin();
});

it('clears the startup deadline and aborts the request on unmount', async () => {
  vi.useFakeTimers();
  await mount(createElement(Welcome));
  const request = pending('/api/bootstrap');
  await act(async () => renderer.unmount());
  expect(request.options?.signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds page reads and ignores a late result after retry without signing out', async () => {
  vi.useFakeTimers();
  await mount(createElement(PostList));
  const first = pending('/api/posts?');
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(first.options?.signal?.aborted).toBe(true);
  expect(visibleText()).toContain('This page took too long to load.');
  await click('Retry');
  await reply(first, { items: [post('late')], next: null });
  expect(visibleText()).toContain('Loading posts…');
  await reply(pending('/api/posts?'), { items: [], next: null });
  expect(visibleText()).toContain('No posts yet.');
  noLogin();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps unavailable and offline startup separate from login', async () => {
  vi.useFakeTimers();
  await mount(createElement(Welcome));
  const first = pending('/api/bootstrap');
  first.settled = true;
  await act(async () => {
    first.reject(new TypeError('Failed to fetch'));
  });
  noLogin();
  await act(async () => vi.advanceTimersByTimeAsync(500));
  await reply(pending('/api/bootstrap'), {
    signInAvailable: false,
    user: null,
    profile: null,
  });
  expect(visibleText()).toContain('temporarily unavailable');
  noLogin();
  expect(
    requests.filter((item) => item.path === '/api/bootstrap'),
  ).toHaveLength(2);
  expect(pending('/api/startup-diagnostics').options?.credentials).toBe('omit');
});

it('asks for a name only when bootstrap has confirmed the missing profile', async () => {
  await mount(createElement(Welcome));
  expect(visibleText()).not.toContain('What’s your name?');
  await reply(pending('/api/bootstrap'), { ...signedIn, profile: null });
  expect(visibleText()).toContain('What’s your name?');
  expect(renderer.root.findAllByProps({ id: 'handle' })).toHaveLength(0);
});

it.each([
  { step: 'name', route: '#feed', profile: null },
  { step: 'event name', route: '#event/opened-event', profile: null },
  {
    step: 'setup prompt',
    route: '#feed',
    profile: { ...ownProfile, hasAvatar: 0 },
  },
  {
    step: 'username and photo',
    route: '#photo',
    profile: { ...ownProfile, hasAvatar: 0 },
  },
])(
  'lets members sign out from $step without completing the form',
  async ({ route, profile }) => {
    location.hash = route;
    authMocks.signOut.mockResolvedValue({ error: null });
    await mount(createElement(Welcome));
    await reply(pending('/api/bootstrap'), { ...signedIn, profile });
    const signOut = renderer.root
      .findAllByType('button')
      .find((button) => button.children.join('') === 'Sign out');
    expect(signOut?.props.type).toBe('button');
    await click('Sign out');
    expect(authMocks.signOut).toHaveBeenCalledOnce();
    expect(renderer.root.findAllByType(MemberApp)).toHaveLength(0);
    expect(renderer.root.findByProps({ type: 'email' })).toBeDefined();
    expect(requests.some((request) => request.options?.method === 'PUT')).toBe(
      false,
    );
  },
);

it.each(['name', 'username', 'photo'])(
  'lets members exit a pending %s save, ignores its late success, and recovers a failed sign-out',
  async (stage) => {
    const naming = stage === 'name';
    location.hash = naming ? '#feed' : '#photo';
    let finishSignOut!: (result: { error: { message: string } }) => void;
    authMocks.signOut
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignOut = resolve;
          }),
      )
      .mockResolvedValue({ error: null });
    await mount(createElement(Welcome));
    await reply(pending('/api/bootstrap'), {
      ...signedIn,
      profile: naming ? null : { ...ownProfile, hasAvatar: 0 },
    });
    const field = naming ? 'display-name' : 'handle';
    await act(async () => {
      renderer.root.findByProps({ id: field }).props.onChange({
        target: { value: naming ? 'Alice C' : 'alice_new' },
      });
      if (!naming)
        renderer.root.findByType(AvatarForm).props.onSelect({
          id: crypto.randomUUID(),
          blob: new Blob(['synthetic'], { type: 'image/webp' }),
        });
    });
    const submit = () =>
      renderer.root
        .findByType('form')
        .props.onSubmit({ preventDefault: vi.fn() });
    await act(async () => submit());
    if (stage === 'photo')
      await reply(pending('/api/people/self'), {
        profile: { ...ownProfile, hasAvatar: 0 },
      });
    const save = pending(
      stage === 'photo' ? '/api/avatar' : '/api/people/self',
    );
    const route = location.hash;
    await click('Sign out');
    expect(save.options?.signal?.aborted).toBe(true);
    expect(renderer.root.findByProps({ id: field }).props.disabled).toBe(true);
    expect(
      renderer.root
        .findAllByType('button')
        .find((button) => button.children.join('') === 'Signing out…')?.props
        .disabled,
    ).toBe(true);
    const writes = requests.filter(
      (request) => request.options?.method === 'PUT',
    ).length;
    await act(async () => submit());
    await reply(
      save,
      stage === 'photo'
        ? { ok: true }
        : { profile: { ...ownProfile, hasAvatar: 0 } },
    );
    expect(location.hash).toBe(route);
    expect(
      requests.filter((request) => request.options?.method === 'PUT'),
    ).toHaveLength(writes);
    await act(async () => finishSignOut({ error: { message: 'Unavailable' } }));
    expect(visibleText()).toContain(
      'Sign-out could not be completed. Please try again.',
    );
    expect(renderer.root.findByProps({ id: field }).props.disabled).toBe(false);
    expect(renderer.root.findByProps({ id: field }).props.value).toBe(
      naming ? 'Alice C' : 'alice_new',
    );
    if (!naming)
      expect(renderer.root.findByType(AvatarForm).props.draft).not.toBeNull();
    await click('Sign out');
    expect(authMocks.signOut).toHaveBeenCalledTimes(2);
    expect(renderer.root.findAllByType(MemberApp)).toHaveLength(0);
    expect(visibleText()).not.toContain('Sign-out could not be completed.');
  },
);

it.each([null, { ...ownProfile, hasAvatar: 0 }])(
  'keeps members without a photo out of the photo app, even on a photo deep link (%j)',
  async (profile) => {
    location.hash = '#post/saved-post';
    await mount(createElement(Welcome));
    await reply(pending('/api/bootstrap'), { ...signedIn, profile });
    expect(visibleText()).toContain(
      profile ? 'Set up your account' : 'What’s your name?',
    );
    expect(
      renderer.root.findAllByProps({ 'aria-label': 'Main navigation' }),
    ).toHaveLength(profile ? 1 : 0);
    expect(
      requests.some((request) => request.path.startsWith('/api/posts')),
    ).toBe(false);
  },
);

it('prioritizes the first feed photo and uses smaller files for profile grids', async () => {
  const items = ['one', 'two', 'three', 'four'].map(post);
  await mount(createElement(PostList));
  await reply(pending('/api/posts?'), { items, next: null });
  const images = renderer.root
    .findAllByType('img')
    .filter((image) => image.props.src.startsWith('/media/post/'));
  expect(images.map((image) => image.props.loading)).toEqual([
    'eager',
    'lazy',
    'lazy',
    'lazy',
  ]);
  expect(images.map((image) => image.props.fetchPriority)).toEqual([
    'high',
    'auto',
    'auto',
    'auto',
  ]);
  await act(async () => renderer.unmount());
  await mount(createElement(PostList, { handle: 'alice', grid: true }));
  await reply(pending('/api/posts?handle=alice'), { items, next: null });
  const thumbs = renderer.root.findAllByType('img');
  expect(thumbs.map((image) => image.props.src)).toEqual(
    items.map((item) => item.thumbnailUrl),
  );
  expect(thumbs.map((image) => image.props.loading)).toEqual([
    'eager',
    'eager',
    'eager',
    'lazy',
  ]);
});

it.each([false, true])(
  'names new members, then unlocks the photo app after an optional photo (named already: %s)',
  async (existing) => {
    const onSignOut = vi.fn();
    location.hash = '#event/opened-event';
    await mount(
      createElement(MemberApp, {
        initialProfile: existing ? { ...ownProfile, hasAvatar: 0 } : null,
        onSignOut,
        signingOut: false,
      }),
    );
    if (!existing) {
      expect(renderer.root.findAllByProps({ id: 'handle' })).toHaveLength(0);
      expect(visibleText()).not.toContain('Use a different account');
      expect(visibleText()).not.toContain('It doesn’t need to be unique.');
      expect(visibleText()).not.toContain('Other members see this name.');
      await act(async () => {
        renderer.root
          .findByProps({ id: 'display-name' })
          .props.onChange({ target: { value: 'Alice C' } });
      });
      await act(async () =>
        renderer.root
          .findByType('form')
          .props.onSubmit({ preventDefault: vi.fn() }),
      );
      const save = pending('/api/people/self');
      expect(JSON.parse(String(save.options?.body))).toEqual({
        displayName: 'Alice C',
        bio: '',
      });
      await reply(save, { profile: { ...ownProfile, hasAvatar: 0 } });
      // Naming yourself keeps you on the event that brought you here.
      expect(location.hash).toBe('#event/opened-event');
    }
    expect(
      renderer.root.findAllByProps({ 'aria-label': 'Main navigation' }),
    ).toHaveLength(1);
    expect(requests.some((item) => item.path.startsWith('/api/posts'))).toBe(
      false,
    );
    await go('#photo');
    expect(visibleText()).toContain('Set up your account');
    await act(async () =>
      renderer.root.findByType(AvatarForm).props.onSelect({
        id: crypto.randomUUID(),
        blob: new Blob(['synthetic'], { type: 'image/webp' }),
      }),
    );
    await act(async () =>
      renderer.root
        .findByType('form')
        .props.onSubmit({ preventDefault: vi.fn() }),
    );
    await reply(pending('/api/people/self'), {
      profile: { ...ownProfile, hasAvatar: 0 },
    });
    await reply(pending('/api/avatar'), { ok: true });
    expect(location.hash).toBe('#feed');
    await go('#feed');
    expect(
      renderer.root.findAllByProps({ 'aria-label': 'Main navigation' }),
    ).toHaveLength(1);
    expect(pending('/api/posts?')).toBeDefined();
  },
);

const lists = [
  {
    name: 'posts',
    element: () => createElement(PostList),
    path: '/api/posts?',
    loading: 'Loading posts…',
    empty: 'No posts yet.',
    retry: 'Retry',
  },
  {
    name: 'people',
    element: () => createElement(Discover),
    path: '/api/people/discover?',
    loading: 'Finding people…',
    empty: 'No people found.',
    retry: 'Retry',
  },
  {
    name: 'connections',
    element: () => createElement(Connections, { kind: 'followers' }),
    path: '/api/people/connections?',
    loading: 'Loading…',
    empty: 'No accounts.',
    retry: 'Retry',
  },
  {
    name: 'activity',
    element: () => createElement(Notifications),
    path: '/api/notifications?',
    loading: 'Loading notifications…',
    empty: 'No activity yet.',
    retry: 'Retry',
  },
];
it.each(lists)(
  '$name distinguish loading, failure, retry, and a confirmed empty page',
  async ({ element, path, loading, empty, retry }) => {
    await mount(element());
    expect(visibleText()).toContain(loading);
    expect(visibleText()).not.toContain(empty);
    await reply(pending(path), { error: 'Read failed' }, 503);
    expect(visibleText()).not.toContain(loading);
    expect(visibleText()).not.toContain(empty);
    await click(retry);
    expect(visibleText()).toContain(loading);
    expect(visibleText()).not.toContain('Read failed');
    await reply(pending(path), { items: [], next: null });
    expect(visibleText()).toContain(empty);
    expect(visibleText()).not.toContain(loading);
  },
);

it.each([
  {
    panel: 'comments',
    open: 'Show comments',
    retry: 'Retry',
    empty: () =>
      renderer.root.findAllByProps({ placeholder: 'Add the first comment…' })
        .length > 0,
  },
  {
    panel: 'likes',
    open: 'See 1 likes',
    retry: 'Retry',
    empty: () => visibleText().includes('No likes to show.'),
  },
])(
  '$panel retry without retaining old errors or premature empty messages',
  async ({ panel, open, retry, empty }) => {
    await mount(
      createElement(Interactions, {
        postId: 'one',
        initial: { likeCount: 1, commentCount: 0, liked: 0 },
      }),
    );
    await click(open);
    expect(visibleText()).toContain(`Loading ${panel}…`);
    expect(empty()).toBe(false);
    await reply(
      pending(`/api/interactions/one/${panel}?`),
      { error: 'Read failed' },
      503,
    );
    await click(retry);
    expect(visibleText()).toContain(`Loading ${panel}…`);
    expect(visibleText()).not.toContain('Read failed');
    await reply(pending(`/api/interactions/one/${panel}?`), {
      items: [],
      next: null,
    });
    expect(empty()).toBe(true);
  },
);

it.each(['self', 'none'])(
  'enlarges a profile photo on demand, supports retry, and discards it on navigation (%s)',
  async (relationship) => {
    Object.assign(window, { innerWidth: 400, innerHeight: 800 });
    await mount(createElement(ProfilePage, { handle: 'alice' }));
    await reply(pending('/api/people/alice'), {
      profile: { ...ownProfile, relationship, bio: null },
    });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(renderer.root.findByProps({ className: 'avatar' }).props.src).toBe(
      '/media/avatar/alice',
    );
    await click("Enlarge alice's profile photo");
    let dialog = renderer.root.findByType('dialog');
    let image = dialog.findByType('img');
    expect(image.props.src).toBe('/media/avatar/alice?size=large');
    expect(dialog.props.className).toContain('app-dialog-image');
    expect(dialog.findByType('h2').props.className).toBe('visually-hidden');
    expect(image.props.alt).toBe("alice's profile photo");
    expect(visibleText()).toContain('Loading profile photo…');
    expect(image.props.style.visibility).toBe('hidden');
    await act(async () => image.props.onError());
    expect(visibleText()).toContain('Could not load this profile photo.');
    await click('Retry');
    expect(visibleText()).not.toContain('Could not load this profile photo.');
    expect(visibleText()).toContain('Loading profile photo…');
    image = dialog.findByType('img');
    await act(async () => image.props.onLoad());
    expect(image.props.style.visibility).toBe('visible');
    expect(visibleText()).not.toContain('Loading profile photo…');
    const stage = renderer.root.findByProps({ className: 'photo-zoom-stage' });
    const touches = (xs: number[]) =>
      xs.map((clientX) => ({ clientX, clientY: 400 }));
    expect(image.props.style.transform).toBe(
      'translate3d(0px,200px,0) scale(0.25)',
    );
    await act(async () =>
      stage.props.onTouchStart({ touches: touches([150, 250]) }),
    );
    await act(async () =>
      stage.props.onTouchMove({ touches: touches([100, 300]) }),
    );
    await act(async () => stage.props.onTouchEnd({ touches: [] }));
    expect(image.props.style.transform).toContain('scale(0.5)');
    await doubleTapPhoto();
    expect(image.props.style.transform).toBe(
      'translate3d(0px,200px,0) scale(0.25)',
    );
    await doubleTapPhoto();
    expect(image.props.style.transform).toBe(
      'translate3d(-180px,10px,0) scale(0.5)',
    );
    expect(stage.props['data-animate-zoom']).toBe(true);
    await click('Close profile photo');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await click("Enlarge alice's profile photo");
    dialog = renderer.root.findByType('dialog');
    expect(dialog.findByType('img').props.style.visibility).toBe('hidden');
    await act(async () => {
      renderer.update(createElement(ProfilePage, { handle: 'bob' }));
    });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await reply(pending('/api/people/bob'), {
      profile: {
        handle: 'bob',
        displayName: 'Bob',
        relationship: 'none',
        bio: null,
      },
    });
    await click("Enlarge bob's profile photo");
    expect(renderer.root.findByType('dialog').findByType('img').props.src).toBe(
      '/media/avatar/bob?size=large',
    );
  },
);

async function doubleTapPhoto() {
  const stage = renderer.root.findByProps({ className: 'photo-zoom-stage' });
  class TestImage {}
  vi.stubGlobal('HTMLImageElement', TestImage);
  const target = new TestImage();
  for (const timeStamp of [100, 250]) {
    await act(async () =>
      stage.props.onTouchStart({
        target,
        timeStamp,
        touches: [{ clientX: 180, clientY: 390 }],
      }),
    );
    await act(async () =>
      stage.props.onTouchEnd({
        target,
        timeStamp: timeStamp + 40,
        touches: [],
      }),
    );
  }
}

it('opens and dismisses the zoomable post photo at phone width', async () => {
  Object.assign(window, { innerWidth: 400, innerHeight: 800 });
  await mount(createElement(PostDetail, { id: 'large' }));
  const large = {
    ...post('large'),
    width: 1600,
    height: 1000,
    altText: 'A mountain',
  };
  await reply(pending('/api/posts/large'), { post: large });
  const trigger = renderer.root.findByProps({
    'aria-label': 'Enlarge post photo',
  });
  expect(trigger.children).toHaveLength(1);
  expect(trigger.findByType('img').props.alt).toBe('A mountain');
  expect(trigger.props['aria-haspopup']).toBe('dialog');
  await click('Enlarge post photo');
  const dialog = renderer.root.findByType('dialog');
  expect(dialog.props.className).toContain('app-dialog-image');
  let image = dialog.findByType('img');
  expect(image.props).toMatchObject({
    src: large.mediaUrl,
    alt: 'A mountain',
    width: 1600,
    height: 1000,
  });
  expect(visibleText()).toContain('Loading post photo…');
  await act(async () => image.props.onError());
  expect(visibleText()).toContain('Could not load this post photo.');
  await click('Retry');
  image = dialog.findByType('img');
  await act(async () => image.props.onLoad());
  expect(image.props.style.visibility).toBe('visible');
  await act(async () => dialog.props.onCancel({ preventDefault: vi.fn() }));
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  await click('Enlarge post photo');
  expect(
    renderer.root.findByType('dialog').findByType('img').props.style.transform,
  ).toContain('scale(0.4375)');
  const stage = renderer.root.findByProps({ className: 'photo-zoom-stage' });
  await act(async () =>
    stage.props.onWheel({
      clientX: 200,
      clientY: 400,
      deltaY: -Math.log(2) / 0.002,
      deltaMode: 0,
    }),
  );
  expect(
    renderer.root.findByType('dialog').findByType('img').props.style.transform,
  ).toContain('scale(0.875)');
  await doubleTapPhoto();
  expect(
    renderer.root.findByType('dialog').findByType('img').props.style.transform,
  ).toBe('translate3d(0px,275px,0) scale(0.25)');
  expect(stage.props['data-animate-zoom']).toBe(true);
  await doubleTapPhoto();
  expect(
    renderer.root.findByType('dialog').findByType('img').props.style.transform,
  ).toBe('translate3d(-180px,160px,0) scale(0.5)');
  const background = {};
  const tap = {
    target: background,
    currentTarget: background,
    clientX: 10,
    clientY: 10,
    button: 0,
    isPrimary: true,
  };
  await act(async () => stage.props.onPointerDown(tap));
  await act(async () => stage.props.onClick(tap));
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  await click('Enlarge post photo');
  await act(async () =>
    renderer.update(createElement(PostDetail, { id: 'other' })),
  );
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
});

it('tracks a feed pinch and springs back when either finger lifts', async () => {
  Object.assign(window, { innerWidth: 400, innerHeight: 800 });
  await act(async () => {
    renderer = create(createElement(PostList), {
      createNodeMock: (element) =>
        element.type === 'button'
          ? {
              querySelector: () => ({
                clientWidth: 300,
                clientHeight: 300,
                getBoundingClientRect: () => ({
                  left: 40,
                  top: 100,
                  width: 300,
                  height: 300,
                }),
              }),
            }
          : null,
    });
  });
  await reply(pending('/api/posts?'), {
    items: [{ ...post('feed'), width: 400, height: 400 }],
    next: null,
  });
  const trigger = renderer.root.findByProps({
    'aria-label': 'Enlarge post photo',
  });
  const touches = (a: number, b: number) => ({
    touches: [
      { clientX: a, clientY: 300 },
      { clientX: b, clientY: 300 },
    ],
  });
  vi.useFakeTimers();
  const single = { touches: [{ clientX: 100, clientY: 300 }] };
  await act(async () => trigger.props.onTouchStart(single));
  await act(async () => trigger.props.onTouchEnd({ touches: [] }));
  await act(async () => trigger.props.onClick({ detail: 1 }));
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  const previews = () =>
    renderer.root.findAllByProps({ className: 'photo-zoom-stage photo-pinch' });
  expect(previews()).toHaveLength(0);
  const zoom = async () => {
    await act(async () => trigger.props.onTouchStart(touches(100, 200)));
    await act(async () => trigger.props.onTouchMove(touches(75, 225)));
  };
  await zoom();
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  const image = previews()[0]!.findByType('img');
  expect(image.props.style.transform).toBe(
    'translate3d(-15px,0px,0) scale(1.125)',
  );
  await act(async () => trigger.props.onTouchEnd(single));
  await act(async () => trigger.props.onTouchMove(single));
  expect(image.props.style.transform).toBe(
    'translate3d(40px,100px,0) scale(0.75)',
  );
  expect(previews()[0]!.props['data-returning']).toBe(true);
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(previews()).toHaveLength(0);
  await zoom();
  await act(async () => trigger.props.onTouchCancel());
  await zoom();
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(previews()).toHaveLength(1);
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    ...window.matchMedia(''),
    matches: true,
  });
  await act(async () => trigger.props.onTouchCancel());
  expect(previews()).toHaveLength(0);
  await act(async () => trigger.props.onPointerDown({ pointerType: 'mouse' }));
  await act(async () => trigger.props.onClick({ detail: 1 }));
  expect(renderer.root.findAllByType('dialog')).toHaveLength(1);
});

it('clears previous photo details during navigation, ignores a late, aborted response, and shows a remembered photo only until its reread fails', async () => {
  await mount(createElement(PostDetail, { id: 'old' }));
  const old = pending('/api/posts/old');
  await act(async () => {
    renderer.update(createElement(PostDetail, { id: 'new' }));
  });
  expect(old.options?.signal?.aborted).toBe(true);
  await reply(pending('/api/posts/new'), { post: post('new') });
  await reply(old, { post: post('old') });
  expect(visibleText()).toContain('Photo new');
  expect(visibleText()).not.toContain('Photo old');
  await act(async () => {
    renderer.update(createElement(PostDetail, { id: 'old' }));
  });
  expect(visibleText()).toContain('Loading post…');
  expect(visibleText()).not.toContain('Photo new');
  // The aborted late response was never remembered; the confirmed one was,
  // and shows while it is reread.
  await act(async () => {
    renderer.update(createElement(PostDetail, { id: 'new' }));
  });
  expect(visibleText()).toContain('Photo new');
  await reply(pending('/api/posts/new'), { error: 'Photo unavailable' }, 503);
  expect(visibleText()).not.toContain('Photo new');
  await click('Retry');
  expect(visibleText()).toContain('Loading post…');
  expect(visibleText()).not.toContain('Photo unavailable');
});

it('appends older feed pages below the loaded posts and ends with a marker', async () => {
  const end = () =>
    renderer.root.findAllByProps({ 'aria-label': 'End of posts' });
  await mount(createElement(PostList));
  await reply(pending('/api/posts?'), { items: [post('first')], next: 'b' });
  expect(end()).toHaveLength(0);
  expect(visibleText()).not.toContain('Newer');
  expect(visibleText()).not.toContain('Page 1');
  await click('Show more posts');
  // Loaded posts stay while the next page loads below them.
  expect(visibleText()).toContain('Photo first');
  expect(visibleText()).toContain('Loading more posts…');
  expect(visibleText()).not.toContain('Show more posts');
  await reply(pending('/api/posts?cursor=b'), { error: 'Read failed' }, 503);
  expect(visibleText()).toContain('Photo first');
  expect(visibleText()).toContain('Read failed');
  expect(end()).toHaveLength(0);
  await click('Retry');
  // A post that moved onto a later page is shown once.
  await reply(pending('/api/posts?cursor=b'), {
    items: [post('first'), post('second')],
    next: null,
  });
  expect(renderer.root.findAllByType('article')).toHaveLength(2);
  expect(visibleText()).not.toContain('Show more posts');
  expect(end()).toHaveLength(1);
  expect(visibleText()).not.toContain('End of posts');
});

it('loads the next feed page when the end of the list nears the viewport', async () => {
  const observers: {
    callback: IntersectionObserverCallback;
    margin?: string;
    disconnected: boolean;
  }[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      entry: (typeof observers)[number];
      constructor(
        callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
      ) {
        this.entry = {
          callback,
          margin: options?.rootMargin,
          disconnected: false,
        };
        observers.push(this.entry);
      }
      observe() {}
      disconnect() {
        this.entry.disconnected = true;
      }
    },
  );
  // The paging sentinel, not the photos' read-receipt observers.
  const paging = () =>
    observers.filter((item) => item.margin === '0px 0px 600px 0px');
  const intersect = async () => {
    const observer = paging().find((item) => !item.disconnected);
    await act(async () =>
      observer?.callback(
        [{ isIntersecting: true }] as IntersectionObserverEntry[],
        {} as IntersectionObserver,
      ),
    );
  };
  await act(async () => {
    renderer = create(createElement(PostList), {
      createNodeMock: () => ({ closest: () => null }),
    });
  });
  await reply(pending('/api/posts?'), { items: [post('first')], next: 'b' });
  expect(visibleText()).not.toContain('Show more posts');
  await intersect();
  await reply(pending('/api/posts?cursor=b'), {
    items: [post('second')],
    next: null,
  });
  expect(renderer.root.findAllByType('article')).toHaveLength(2);
  expect(paging()).toHaveLength(1);
  expect(paging()[0].disconnected).toBe(true);
});

it('removes a deleted feed post and rereads every loaded page', async () => {
  await mount(createElement(PostList));
  await reply(pending('/api/posts?'), {
    items: [{ ...post('mine'), isOwner: true }],
    next: 'b',
  });
  await click('Show more posts');
  await reply(pending('/api/posts?cursor=b'), {
    items: [post('second')],
    next: null,
  });
  await click('Post options');
  await click('Delete post');
  await act(async () => {
    renderer.root
      .findByType('dialog')
      .findByType('form')
      .props.onSubmit({ preventDefault: vi.fn() });
  });
  await reply(pending('/api/posts/mine'), { ok: true });
  expect(visibleText()).not.toContain('Photo mine');
  expect(visibleText()).toContain('Photo second');
  // Both loaded pages are reread as one chained request.
  const reread = pending('/api/posts?');
  expect(reread.path).toBe('/api/posts?pages=2');
  await reply(reread, {
    pages: [
      { items: [], next: 'b' },
      { items: [post('second')], next: null },
    ],
  });
  expect(renderer.root.findAllByType('article')).toHaveLength(1);
});

it('waits for profile authorization before showing private or empty states', async () => {
  await mount(createElement(ProfilePage, { handle: 'alice' }));
  expect(visibleText()).toContain('Loading profile…');
  expect(visibleText()).not.toContain('This account is private');
  await reply(pending('/api/people/alice'), { error: 'Read failed' }, 503);
  await click('Retry');
  expect(visibleText()).toContain('Loading profile…');
  expect(visibleText()).not.toContain('Read failed');
  await reply(pending('/api/people/alice'), {
    profile: { ...ownProfile, bio: null, relationship: 'pending' },
  });
  expect(visibleText()).toContain('This account is private');
  const reads = requests.filter((item) => item.path.startsWith('/api/posts'));
  expect(reads).toHaveLength(2);
  expect(reads.every((item) => item.options?.signal?.aborted)).toBe(true);
  expect(renderer.root.findAllByProps({ className: 'post-grid' })).toHaveLength(
    0,
  );
});

it.each(['connections', 'activity'])(
  '%s stop showing resolved relationship actions while refreshing',
  async (kind) => {
    await mount(
      kind === 'connections'
        ? createElement(Connections, { kind: 'followers' })
        : createElement(Notifications),
    );
    const path =
      kind === 'connections'
        ? '/api/people/connections?'
        : '/api/notifications?';
    await reply(pending(path), {
      items: [
        {
          key: 'request:alice',
          kind: 'request',
          handle: 'alice',
          displayName: 'Alice',
          createdAt: 1,
        },
        {
          key: 'joined:bob',
          kind: 'joined',
          handle: 'bob',
          displayName: 'Bob',
          createdAt: 1,
        },
      ],
      next: null,
    });
    const action = kind === 'connections' ? 'remove' : 'accept';
    const remainingAvatar = renderer.root.findByProps({
      src: '/media/avatar/bob',
    });
    if (kind === 'connections') {
      await click('Remove alice as a follower');
      expect(
        requests.some((request) => request.options?.method === 'POST'),
      ).toBe(false);
    }
    await click(kind === 'connections' ? 'Remove follower' : 'Accept');
    await reply(pending(`/api/people/alice/${action}`), { ok: true });
    expect(visibleText()).not.toContain('Loading');
    expect(renderer.root.findByProps({ src: '/media/avatar/bob' })).toBe(
      remainingAvatar,
    );
    expect(visibleText()).not.toContain('alice');
    expect(
      renderer.root
        .findAllByType('button')
        .some((item) => item.children.join('') === 'Accept'),
    ).toBe(false);
    await reply(pending(path), {
      items: [
        {
          key: 'joined:bob',
          kind: 'joined',
          handle: 'bob',
          displayName: 'Bob',
          createdAt: 1,
        },
      ],
      next: null,
    });
    expect(renderer.root.findByProps({ src: '/media/avatar/bob' })).toBe(
      remainingAvatar,
    );
  },
);

it.each(['followers', 'following'] as const)(
  'shows avatars and requires confirmation before changing %s, with failure recovery',
  async (kind) => {
    await mount(createElement(Connections, { kind }));
    await reply(pending('/api/people/connections?'), {
      items: [{ handle: 'bob', displayName: 'Bob' }],
      next: null,
    });
    expect(renderer.root.findByType('img').props.src).toBe('/media/avatar/bob');
    expect(renderer.root.findByProps({ href: '#profile/bob' })).toBeDefined();
    const label =
      kind === 'followers' ? 'Remove bob as a follower' : 'Unfollow bob';
    const confirm = kind === 'followers' ? 'Remove follower' : 'Unfollow';
    const path = `/api/people/bob/${kind === 'followers' ? 'remove' : 'unfollow'}`;
    await click(label);
    expect(requests.some((item) => item.options?.method === 'POST')).toBe(
      false,
    );
    await click('Cancel');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(requests.some((item) => item.options?.method === 'POST')).toBe(
      false,
    );
    await click(label);
    await click(confirm);
    expect(renderer.root.findByType('dialog').props['aria-busy']).toBe(true);
    await reply(pending(path), { error: 'Please retry' }, 503);
    expect(
      renderer.root.findByType('dialog').findByProps({ role: 'alert' })
        .children,
    ).toEqual(['Please retry']);
    await click(confirm);
    await reply(pending(path), { ok: true });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await reply(pending('/api/people/connections?'), { items: [], next: null });
    expect(renderer.root.findAllByType('img')).toHaveLength(0);
  },
);

it.each(['unfollow', 'block'] as const)(
  'requires profile %s confirmation and keeps failures open for retry',
  async (action) => {
    await mount(createElement(ProfilePage, { handle: 'bob' }));
    await reply(pending('/api/people/bob'), {
      profile: {
        handle: 'bob',
        displayName: 'Bob',
        bio: '',
        relationship: 'accepted',
      },
    });
    await reply(pending('/api/posts?handle=bob'), { items: [], next: null });
    const label = action === 'block' ? 'Block account' : 'Unfollow';
    async function open() {
      expect(
        renderer.root.findAllByProps({ className: 'profile-follow-actions' }),
      ).toHaveLength(0);
      await click('Profile options');
      expect(
        renderer.root
          .findAllByProps({ role: 'menuitem' })
          .map((item) => item.children.join('')),
      ).toEqual(['Unfollow', 'Block account']);
      await click(label);
    }
    await open();
    expect(requests.some((item) => item.options?.method === 'POST')).toBe(
      false,
    );
    await click('Cancel');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await open();
    await act(async () =>
      renderer.root
        .findByType('dialog')
        .props.onCancel({ preventDefault: vi.fn() }),
    );
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(requests.some((item) => item.options?.method === 'POST')).toBe(
      false,
    );
    await open();
    await confirmAction(label);
    expect(renderer.root.findByType('dialog').props['aria-busy']).toBe(true);
    expect(
      renderer.root
        .findByType('dialog')
        .findAllByType('button')
        .every((button) => button.props.disabled),
    ).toBe(true);
    // Escape and repeated submission cannot interrupt or duplicate the mutation.
    await act(async () => {
      renderer.root
        .findByType('dialog')
        .props.onCancel({ preventDefault: vi.fn() });
      renderer.root
        .findByType('dialog')
        .findAllByType('button')
        .at(-1)!
        .props.onClick();
    });
    expect(
      requests.filter((item) => item.options?.method === 'POST'),
    ).toHaveLength(1);
    await reply(
      pending(`/api/people/bob/${action}`),
      { error: 'Please retry' },
      503,
    );
    expect(
      renderer.root.findByType('dialog').findByProps({ role: 'alert' })
        .children,
    ).toEqual(['Please retry']);
    await confirmAction(label);
    await reply(pending(`/api/people/bob/${action}`), { ok: true });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    if (action === 'block') expect(location.hash).toBe('people');
    else {
      await reply(pending('/api/people/bob'), {
        profile: {
          handle: 'bob',
          displayName: 'Bob',
          bio: null,
          relationship: 'none',
        },
      });
      expect(visibleText()).toContain('This account is private');
      expect(visibleText()).toContain('Request to follow');
      await click('Profile options');
      expect(
        renderer.root
          .findAllByProps({ role: 'menuitem' })
          .map((item) => item.children.join('')),
      ).toEqual(['Block account']);
    }
  },
);

it('saves an edited username and updates own-profile navigation after a conflict retry', async () => {
  location.hash = '#edit';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const field = renderer.root.findByProps({ id: 'handle' });
  expect(field.props.disabled).toBe(false);
  await act(async () =>
    field.props.onChange({ target: { value: 'alice_new' } }),
  );
  async function save() {
    await act(async () =>
      renderer.root
        .findByType('form')
        .props.onSubmit({ preventDefault: vi.fn() }),
    );
  }
  await save();
  await reply(
    pending('/api/people/self'),
    { error: 'That username is unavailable.' },
    409,
  );
  expect(field.props.value).toBe('alice_new');
  await save();
  await reply(pending('/api/people/self'), {
    profile: { ...ownProfile, handle: 'alice_new' },
  });
  await go(location.hash);
  expect(location.hash).toBe('#profile/alice_new');
  expect(
    renderer.root.findByProps({ 'aria-label': 'Profile' }).props.href,
  ).toBe('#profile/alice_new');
});

// Ordinary navigation stays a plain link. Only reselecting Feed overrides it.
async function selectTab(label: string) {
  const link = renderer.root
    .findAllByType('a')
    .find((item) => item.props['aria-label'] === label)!;
  expect(link.props.onClick).toBeUndefined();
  await act(async () => {
    if (location.hash !== link.props.href) {
      location.hash = link.props.href;
      window.dispatchEvent(new Event('hashchange'));
    }
  });
}

it('reselecting New post preserves its draft and switching to Feed navigates normally', async () => {
  location.hash = '#compose';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await act(async () => {
    renderer.root
      .findByProps({ id: 'caption' })
      .props.onChange({ target: { value: 'Keep this draft' } });
  });
  await selectTab('New post');
  expect(renderer.root.findByProps({ id: 'caption' }).props.value).toBe(
    'Keep this draft',
  );
  await selectTab('Feed');
  await reply(pending('/api/posts?'), { items: [], next: null });
  expect(location.reload).not.toHaveBeenCalled();
});

it.each([false, true])(
  'reselecting Feed scrolls to the top and uses the pull reload sequence (navigate away: %s)',
  async (leave) => {
    const toggleAttribute = vi.fn();
    Object.assign(document, { documentElement: { toggleAttribute } });
    Object.assign(location, { href: 'https://slowmass.com/#feed' });
    await mount(
      createElement(
        'div',
        null,
        createElement(MemberApp, {
          initialProfile: ownProfile,
          onSignOut: vi.fn(),
          signingOut: false,
        }),
        createElement(PullToReload),
      ),
    );
    await reply(pending('/api/posts?'), { items: [], next: null });
    const feed = renderer.root.findByProps({ 'aria-label': 'Feed' });
    const click = { button: 0, preventDefault: vi.fn() };
    await act(async () => feed.props.onClick({ ...click, metaKey: true }));
    expect(click.preventDefault).not.toHaveBeenCalled();
    vi.useFakeTimers();
    const frame = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    Object.assign(window, { scrollY: 800 });
    await act(async () => {
      feed.props.onClick(click);
      feed.props.onClick(click);
    });
    expect(click.preventDefault).toHaveBeenCalledTimes(2);
    expect(frame).toHaveBeenCalledTimes(1);
    await act(async () => frame.mock.calls[0]![0](performance.now() + 300));
    expect(window.scrollTo).toHaveBeenLastCalledWith({
      top: 0,
      behavior: 'instant',
    });
    expect(toggleAttribute).toHaveBeenLastCalledWith(
      'data-pull-refreshing',
      true,
    );
    expect(visibleText()).toContain('Reloading…');
    if (leave) location.href = 'https://slowmass.com/#compose';
    await act(async () => {
      vi.advanceTimersByTime(399);
    });
    expect(location.reload).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(location.reload).toHaveBeenCalledTimes(leave ? 0 : 1);
  },
);

it('Profile navigates home from another member and Settings hides empty blocked accounts', async () => {
  location.hash = '#profile/bob';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await selectTab('Profile');
  expect(location.hash).toBe('#profile/alice');
  expect(pending('/api/people/alice')).toBeDefined();
  expect(visibleText()).not.toContain('Reload app');
  await act(async () => {
    location.hash = '#settings';
    window.dispatchEvent(new Event('hashchange'));
  });
  await reply(pending('/api/people/connections?kind=blocked'), {
    items: [],
    next: null,
  });
  // Every row leads with a decorative icon, in this order.
  const rows = renderer.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      String(node.props.className).split(' ').includes('settings-row'),
  );
  expect(
    rows.map((row) =>
      row.children.filter((child) => typeof child === 'string').join(''),
    ),
  ).toEqual([
    'Edit profile',
    'Invite to slowmass',
    'Notifications',
    'Report a bug',
    'Sign out',
    'Delete account',
  ]);
  for (const row of rows)
    expect(
      row.findByProps({ className: 'settings-icon' }).props['aria-hidden'],
    ).toBe('true');
  expect(visibleText()).not.toContain('Reload app');
  expect(visibleText()).not.toContain('Blocked accounts');
});

it.each([
  { data: { items: [{ handle: 'bob' }], next: null }, status: 200 },
  { data: { error: 'Unavailable' }, status: 503 },
])(
  'keeps blocked-account management accessible for $status responses',
  async ({ data, status }) => {
    location.hash = '#settings';
    await mount(
      createElement(MemberApp, {
        initialProfile: ownProfile,
        onSignOut: vi.fn(),
        signingOut: false,
      }),
    );
    await reply(pending('/api/people/connections?kind=blocked'), data, status);
    expect(renderer.root.findByProps({ href: '#blocked' })).toBeDefined();
    await act(async () => {
      location.hash = '#blocked';
      window.dispatchEvent(new Event('hashchange'));
    });
    await reply(pending('/api/people/connections?kind=blocked'), {
      items: [],
      next: null,
    });
    await act(async () => {
      location.hash = '#settings';
      window.dispatchEvent(new Event('hashchange'));
    });
    await reply(pending('/api/people/connections?kind=blocked'), {
      items: [],
      next: null,
    });
    expect(visibleText()).not.toContain('Blocked accounts');
  },
);

it('paginates one activity timeline and resolves inline requests without leaving the page', async () => {
  location.hash = '#notifications';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/notifications?'), {
    items: [
      {
        key: 'likes:one-0123456789ab',
        kind: 'likes',
        postId: 'one',
        count: 1,
        more: true,
        createdAt: 4,
      },
      {
        key: 'request:bob',
        kind: 'request',
        handle: 'bob',
        createdAt: 3,
      },
      {
        key: 'likes:one',
        kind: 'likes',
        postId: 'one',
        count: 2,
        more: false,
        createdAt: 2,
      },
      {
        key: 'comment:one',
        kind: 'comment',
        postId: 'two',
        handle: 'carol',
        body: 'Hello',
        createdAt: 1,
      },
    ],
    next: 'older',
  });
  expect(visibleText()).toMatch(/1\s+more\s+person likes/);
  expect(visibleText()).toMatch(/2\s+people like/);
  expect(visibleText()).not.toMatch(/2\s+more/);
  expect(visibleText()).toContain('requested to follow you');
  expect(visibleText()).toContain('Hello');
  expect(visibleText()).not.toMatch(/Unread|Mark this page/);
  expect(
    requests.every(
      (item) => !item.options?.method || item.options.method === 'GET',
    ),
  ).toBe(true);
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Activity filters' }),
  ).toHaveLength(0);
  expect(renderer.root.findByProps({ href: '#profile/bob' })).toBeDefined();
  expect(visibleText()).not.toContain('View post');
  const activityRows = renderer.root
    .findByProps({ className: 'notification-list' })
    .findAllByType('li');
  for (const [index, id] of [
    [0, 'one'],
    [2, 'one'],
    [3, 'two'],
  ] as const) {
    const row = activityRows[index];
    const link = row.findByType('a');
    expect(row.children).toEqual([link]);
    expect(link.props.href).toBe(`#post/${id}`);
    expect(link.findByType('img').props).toMatchObject({
      src: `/media/posts/${id}?size=grid`,
      alt: '',
      width: 64,
      height: 64,
      loading: 'lazy',
    });
    expect(link.findAllByType('button')).toHaveLength(0);
    expect(link.findByType('time')).toBeDefined();
  }
  expect(activityRows[1].findAllByType('button')).toHaveLength(2);
  await click('Accept');
  await reply(pending('/api/people/bob/accept'), { ok: true });
  expect(location.hash).toBe('#notifications');
  expect(pending('/api/notifications?').path).toBe(
    '/api/notifications?cursor=&includeJoined=1&includeEvents=1&includeHosting=1&includeComments=1&includeEventLikes=1',
  );
  await reply(pending('/api/notifications?'), { items: [], next: 'older' });
  await click('Show older activity');
  await reply(pending('/api/notifications?cursor=older'), {
    items: [],
    next: null,
  });
  expect(visibleText()).toContain('No activity yet.');
  expect(visibleText()).not.toContain('Show older activity');
  expect(
    requests.some(
      (item) =>
        item.path.includes('filter=') ||
        item.path.includes('/connections') ||
        item.path.includes('/notifications/read'),
    ),
  ).toBe(false);
});

it('answers co-host invitations in Activity and shows accepted ones', async () => {
  location.hash = '#notifications';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const invite = (eventId: string, eventTitle: string, createdAt: number) => ({
    key: `host_invite:${eventId}`,
    kind: 'host_invite',
    eventId,
    eventTitle,
    displayName: 'Alice',
    hosting: false,
    createdAt,
  });
  await reply(pending('/api/notifications?'), {
    items: [
      invite('e1', 'Dinner', 3),
      invite('e2', 'Picnic', 2),
      {
        key: 'host_accepted:e3.bob',
        kind: 'host_accepted',
        eventId: 'e3',
        eventTitle: 'Brunch',
        displayName: 'Bob',
        createdAt: 1,
      },
    ],
    next: null,
  });
  expect(visibleText()).toContain('Alice asked you to co-host Dinner.');
  expect(visibleText()).toContain('Bob is now co-hosting Brunch.');
  const rows = () =>
    renderer.root
      .findByProps({ className: 'notification-list' })
      .findAllByType('li');
  expect(rows()[0].findByType('a').props.href).toBe('#event/e1');
  expect(rows()[0].findAllByType('button')).toHaveLength(2);
  expect(rows()[2].findAllByType('button')).toHaveLength(0);
  // A failed answer keeps the actions for retry.
  await click('Accept');
  const failed = pending('/api/events/e1/hosting');
  expect(failed.options?.method).toBe('POST');
  await reply(
    failed,
    { error: 'This host invitation is no longer available.' },
    409,
  );
  expect(visibleText()).toContain(
    'This host invitation is no longer available.',
  );
  await click('Accept');
  await reply(pending('/api/events/e1/hosting'), { ok: true });
  expect(visibleText()).toContain('You’re co-hosting Dinner with Alice.');
  expect(rows()[0].findAllByType('button')).toHaveLength(0);
  // The accepted row stays while Activity revalidates.
  await reply(pending('/api/notifications?'), {
    items: [
      { ...invite('e1', 'Dinner', 3), hosting: true },
      invite('e2', 'Picnic', 2),
    ],
    next: null,
  });
  expect(visibleText()).toContain('You’re co-hosting Dinner with Alice.');
  // Declining asks first, then removes the invitation.
  await click('Decline');
  expect(requests.some((item) => item.path === '/api/events/e2/hosting')).toBe(
    false,
  );
  await confirmAction('Decline');
  const declined = pending('/api/events/e2/hosting');
  expect(declined.options?.method).toBe('DELETE');
  await reply(declined, { ok: true });
  expect(visibleText()).not.toContain('Picnic');
  await reply(pending('/api/notifications?'), {
    items: [{ ...invite('e1', 'Dinner', 3), hosting: true }],
    next: null,
  });
  expect(visibleText()).not.toContain('Picnic');
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
});

it('opens older follow-request links in Activity', async () => {
  location.hash = '#requests';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  expect(renderer.root.findByType('h1').children).toEqual(['Activity']);
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Activity filters' }),
  ).toHaveLength(0);
  expect(pending('/api/notifications?')).toBeDefined();
  await selectTab('Activity');
  expect(requests.some((item) => item.path.includes('/connections'))).toBe(
    false,
  );
});

async function go(hash: string) {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  });
  if (!vi.isFakeTimers()) await act(async () => vi.dynamicImportSettled());
}

it.each([
  {
    route: '#profile/alice',
    label: 'Profile',
    path: '/api/posts?handle=alice',
  },
])(
  'opens a separate post page from $label and rereads its loaded pages on return',
  async ({ route, label, path }) => {
    location.hash = route;
    await mount(
      createElement(MemberApp, {
        initialProfile: ownProfile,
        onSignOut: vi.fn(),
        signingOut: false,
      }),
    );
    async function loadProfile() {
      if (label === 'Profile')
        await reply(pending('/api/people/alice'), {
          profile: { ...ownProfile, relationship: 'self' },
        });
    }
    const item = post;
    await loadProfile();
    const cursor = (request: { path: string }) =>
      new URL(request.path, location.origin).searchParams.get('cursor') || '';
    await reply(pending(path), { items: [item('first')], next: 'older' });
    await click('Show more posts');
    expect(cursor(pending(path))).toBe('older');
    await reply(pending(path), { items: [item('second')], next: null });
    await go(renderer.root.findByProps({ href: '#post/second' }).props.href);
    expect(renderer.root.findByType('h1').children).toEqual(['Post']);
    expect(renderer.root.findAllByType(PostList)).toHaveLength(0);
    expect(renderer.root.findAllByType(ProfilePage)).toHaveLength(0);
    expect(visibleText()).toContain('Loading post…');
    await reply(pending('/api/posts/second'), { post: post('second') });
    await reply(pending('/api/interactions/second/comments?'), {
      items: [],
      next: null,
    });
    expect(renderer.root.findAllByType('article')).toHaveLength(1);
    expect(renderer.root.findByType('textarea').props.rows).toBe(1);
    expect(renderer.root.findAllByProps({ href: '#post/second' })).toHaveLength(
      0,
    );
    const back = renderer.root.findByProps({ className: 'back-control' });
    expect(back.props.href).toBe(route);
    expect(back.children.join(' ')).toContain(`Back to ${label.toLowerCase()}`);
    await go(back.props.href);
    // Returning shows the remembered pages at once while it rereads both as
    // one fresh cursor chain in a single request.
    expect(renderer.root.findAllByProps({ href: '#post/second' })).toHaveLength(
      1,
    );
    expect(visibleText()).not.toContain('Loading posts…');
    await loadProfile();
    const reread = pending(path);
    expect(cursor(reread)).toBe('');
    expect(
      new URL(reread.path, location.origin).searchParams.get('pages'),
    ).toBe('2');
    await reply(reread, {
      pages: [
        { items: [item('first')], next: 'older' },
        { items: [item('third')], next: null },
      ],
    });
    expect(renderer.root.findAllByProps({ href: '#post/third' })).toHaveLength(
      1,
    );
    expect(renderer.root.findAllByProps({ href: '#post/second' })).toHaveLength(
      0,
    );
  },
);

it('appends older Activity as it scrolls and reloads the loaded pages after a post visit', async () => {
  location.hash = '#notifications';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  const item = (id: string, createdAt: number) => ({
    key: `likes:${id}`,
    kind: 'likes',
    postId: id,
    count: 1,
    createdAt,
  });
  const cursor = (request: { path: string }) =>
    new URL(request.path, location.origin).searchParams.get('cursor');
  await reply(pending('/api/notifications?'), {
    items: [item('first', 2)],
    next: 'older',
  });
  await click('Show older activity');
  expect(cursor(pending('/api/notifications?'))).toBe('older');
  // The first page stays while the next one loads below it.
  expect(renderer.root.findAllByProps({ href: '#post/first' })).toHaveLength(1);
  await reply(pending('/api/notifications?'), {
    items: [item('second', 1)],
    next: null,
  });
  expect(renderer.root.findAllByProps({ href: '#post/first' })).toHaveLength(1);
  await go('#post/second');
  await reply(pending('/api/posts/second'), { post: post('second') });
  await reply(pending('/api/interactions/second/comments?'), {
    items: [],
    next: null,
  });
  await go('#notifications');
  // Returning shows the remembered pages while it rereads both as one fresh
  // cursor chain in a single request.
  expect(renderer.root.findAllByProps({ href: '#post/second' })).toHaveLength(
    1,
  );
  const reread = pending('/api/notifications?');
  expect(cursor(reread)).toBe('');
  expect(new URL(reread.path, location.origin).searchParams.get('pages')).toBe(
    '2',
  );
  expect(visibleText()).not.toContain('Loading older activity');
  // A row that moved onto an earlier page is shown once.
  await reply(reread, {
    pages: [
      { items: [item('first', 2)], next: 'older' },
      { items: [item('first', 2), item('second', 1)], next: null },
    ],
  });
  expect(renderer.root.findAllByProps({ href: '#post/first' })).toHaveLength(1);
  expect(renderer.root.findAllByProps({ href: '#post/second' })).toHaveLength(
    1,
  );
});

it('supports direct post links, safe back navigation, unavailable posts, and retry', async () => {
  location.hash = '#post/direct';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  expect(renderer.root.findByType('h1').children).toEqual(['Post']);
  expect(
    renderer.root.findByProps({ className: 'back-control' }).props.href,
  ).toBe('#feed');
  await reply(pending('/api/posts/direct'), { error: 'Post not found.' }, 404);
  expect(visibleText()).toContain('Post not found.');
  expect(renderer.root.findAllByType('article')).toHaveLength(0);
  expect(requests.some((request) => request.path.includes('/comments'))).toBe(
    false,
  );
  await click('Retry');
  await reply(pending('/api/posts/direct'), {
    post: { ...post('direct'), handle: 'bob' },
  });
  await go(
    renderer.root.findByProps({
      className: 'person-link',
      href: '#profile/bob',
    }).props.href,
  );
  expect(renderer.root.findAllByType(PostDetail)).toHaveLength(0);
  expect(
    pending('/api/interactions/direct/comments?').options?.signal?.aborted,
  ).toBe(true);
  const back = renderer.root.findByProps({ className: 'back-control' });
  expect(back.props.href).toBe('#post/direct');
  expect(back.children.join(' ')).toContain('Back to post');
  await go(back.props.href);
  // The remembered post shows while it is reread.
  expect(visibleText()).toContain('Photo direct');
  expect(pending('/api/posts/direct')).toBeDefined();
});

it('deletes a focused post and refetches the originating feed when returning', async () => {
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/posts?'), { items: [post('mine')], next: null });
  await go('#post/mine');
  await reply(pending('/api/posts/mine'), {
    post: { ...post('mine'), isOwner: true },
  });
  await click('Post options');
  await click('Delete post');
  await act(async () => {
    renderer.root
      .findByType('dialog')
      .findByType('form')
      .props.onSubmit({ preventDefault: vi.fn() });
  });
  const deletion = pending('/api/posts/mine');
  expect(deletion.options?.method).toBe('DELETE');
  await reply(deletion, { ok: true });
  expect(visibleText()).toContain('Post deleted.');
  expect(renderer.root.findAllByType('article')).toHaveLength(0);
  await go(renderer.root.findByProps({ className: 'back-control' }).props.href);
  await reply(pending('/api/posts?'), { items: [], next: null });
  expect(visibleText()).not.toContain('Photo mine');
  expect(visibleText()).toContain('No posts yet.');
});

it('submits compact comments once, preserves failed drafts, and reuses the operation ID on retry', async () => {
  await mount(
    createElement(Interactions, {
      postId: 'one',
      initial: { likeCount: 0, commentCount: 0, liked: 0 },
    }),
  );
  await click('Show comments');
  await reply(pending('/api/interactions/one/comments?'), {
    items: [],
    next: null,
  });
  const field = renderer.root.findByType('textarea');
  expect(
    renderer.root.findByProps({ htmlFor: field.props.id }).children,
  ).toEqual(['Add a comment']);
  expect(
    renderer.root.findByProps({ 'aria-label': 'Post comment' }).props.disabled,
  ).toBe(true);
  await act(async () => {
    field.props.onChange({ target: { value: 'Hello\nfriend' } });
  });
  async function submit() {
    await act(async () => {
      renderer.root
        .findByType('form')
        .props.onSubmit({ preventDefault: vi.fn() });
    });
  }
  await submit();
  const first = pending('/api/interactions/one/comments');
  const payload = JSON.parse(String(first.options?.body));
  expect(payload.body).toBe('Hello\nfriend');
  expect(
    renderer.root.findByProps({ 'aria-label': 'Posting comment' }).props
      .disabled,
  ).toBe(true);
  await submit();
  expect(
    requests.filter((request) => request.options?.method === 'POST'),
  ).toHaveLength(1);
  await reply(first, { error: 'Try again' }, 503);
  expect(field.props.value).toBe('Hello\nfriend');
  expect(visibleText()).toContain('Try again');
  await submit();
  const retried = pending('/api/interactions/one/comments');
  expect(JSON.parse(String(retried.options?.body))).toEqual(payload);
  await reply(retried, { ok: true });
  await reply(pending('/api/posts/one'), {
    post: { likeCount: 0, commentCount: 1, liked: 0 },
  });
  expect(field.props.value).toBe('');
  await reply(pending('/api/interactions/one/comments?'), {
    items: [],
    next: null,
  });
  await act(async () => {
    field.props.onChange({ target: { value: 'Another comment' } });
  });
  await submit();
  const next = JSON.parse(
    String(pending('/api/interactions/one/comments').options?.body),
  );
  expect(next.id).not.toBe(payload.id);
});

it('keeps profile information mounted across tabs and returns to the selected tab after a person visit', async () => {
  location.hash = '#people';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await go('#profile/alice');
  await reply(pending('/api/people/alice'), {
    profile: { ...ownProfile, relationship: 'self' },
  });
  expect(
    renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
  ).toBe('posts');
  const header = renderer.root.findByProps({ className: 'profile-header-row' });
  expect(header.findByProps({ className: 'profile-identity' }).parent).toBe(
    header,
  );
  expect(header.findByProps({ className: 'profile-shortcuts' }).parent).toBe(
    header,
  );
  expect(
    renderer.root
      .findByProps({ className: 'profile-shortcuts' })
      .findByProps({ 'aria-label': 'Settings' }).props.href,
  ).toBe('#settings');
  expect(
    renderer.root.findByProps({ className: 'sidebar-footer' }).findByType('a')
      .props.href,
  ).toBe('#settings');
  expect(
    renderer.root.findAllByProps({ className: 'back-control' }),
  ).toHaveLength(0);
  for (const label of ['Following', 'Followers']) {
    await click(label);
    await go(location.hash);
    const kind = label.toLowerCase();
    expect(location.hash).toBe(`#profile/alice/${kind}`);
    expect(renderer.root.findByType('h2').children.join('')).toBe('alice');
    expect(
      renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
    ).toBe(kind);
    await reply(pending(`/api/people/connections?kind=${kind}`), {
      items: [{ handle: 'bob', displayName: 'Bob' }],
      next: null,
    });
    expect(renderer.root.findAllByType(PostList)).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({ className: 'back-control' }),
    ).toHaveLength(0);
  }
  expect(
    requests.filter((item) => item.path === '/api/people/alice'),
  ).toHaveLength(1);
  await go(renderer.root.findByProps({ href: '#profile/bob' }).props.href);
  await reply(pending('/api/people/bob'), {
    profile: {
      ...ownProfile,
      handle: 'bob',
      relationship: 'pending',
      bio: null,
    },
  });
  expect(renderer.root.findAllByProps({ role: 'tablist' })).toHaveLength(0);
  expect(
    renderer.root.findAllByProps({ className: 'profile-shortcuts' }),
  ).toHaveLength(0);
  expect(visibleText()).toContain('This account is private');
  const back = renderer.root.findByProps({ className: 'back-control' });
  expect(back.props.href).toBe('#profile/alice/followers');
  await go(back.props.href);
  await reply(pending('/api/people/alice'), {
    profile: { ...ownProfile, relationship: 'self' },
  });
  expect(
    renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
  ).toBe('followers');
  expect(
    renderer.root.findAllByProps({ className: 'back-control' }),
  ).toHaveLength(0);
});

it.each(['following', 'followers'] as const)(
  'opens another member’s %s tab, appends read-only rows, and returns from a person visit',
  async (kind) => {
    location.hash = '#people';
    await mount(
      createElement(MemberApp, {
        initialProfile: ownProfile,
        onSignOut: vi.fn(),
        signingOut: false,
      }),
    );
    await go('#profile/bob');
    const profile = { ...ownProfile, handle: 'bob', relationship: 'accepted' };
    await reply(pending('/api/people/bob'), { profile });
    const header = renderer.root.findByProps({
      className: 'profile-header-row',
    });
    expect(
      renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
    ).toBe('posts');
    await click(kind === 'following' ? 'Following' : 'Followers');
    await go(location.hash);
    expect(location.hash).toBe(`#profile/bob/${kind}`);
    expect(renderer.root.findByProps({ className: 'profile-header-row' })).toBe(
      header,
    );
    const path = `/api/people/bob/connections?kind=${kind}&after=`;
    await reply(pending(path), { error: 'Please retry' }, 503);
    expect(visibleText()).not.toContain('No accounts.');
    await click('Retry');
    expect(visibleText()).not.toContain('Please retry');
    await reply(pending(path), {
      items: [{ handle: 'carol', displayName: 'Carol' }],
      next: 'carol',
    });
    const row = renderer.root.findByProps({ className: 'connection-row' });
    expect(row.findAllByType('button')).toHaveLength(0);
    expect(row.findByType('img').props.src).toBe('/media/avatar/carol');
    await click('Show more accounts');
    expect(visibleText()).toContain('carol');
    await reply(pending(`${path}carol`), {
      items: [{ handle: 'dave', displayName: 'Dave' }],
      next: null,
    });
    expect(visibleText()).toContain('carol');
    expect(visibleText()).toContain('dave');
    expect(visibleText()).not.toContain('Show more accounts');
    expect(
      requests.filter((item) => item.path === '/api/people/bob'),
    ).toHaveLength(1);
    expect(
      requests.some((item) => item.path.startsWith('/api/people/connections')),
    ).toBe(false);
    await go(renderer.root.findByProps({ href: '#profile/carol' }).props.href);
    await reply(pending('/api/people/carol'), {
      profile: {
        ...ownProfile,
        handle: 'carol',
        relationship: 'none',
        bio: null,
      },
    });
    const back = renderer.root.findByProps({ className: 'back-control' });
    expect(back.props.href).toBe(`#profile/bob/${kind}`);
    await go(back.props.href);
    // The remembered profile and rows show while both are reread; the list
    // asks before the profile, so match the profile read exactly.
    expect(visibleText()).toContain('dave');
    await reply(
      requests.find(
        (item) => item.path === '/api/people/bob' && !item.settled,
      )!,
      { profile },
    );
    expect(
      renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
    ).toBe(kind);
    // Returning rereads both loaded pages as one chained request; a list
    // that is no longer visible clears its remembered rows.
    const reread = pending(path);
    expect(reread.path).toBe(`${path}&pages=2`);
    await reply(
      reread,
      { error: 'Follow this account to view its connections.' },
      404,
    );
    expect(visibleText()).not.toContain('carol');
    expect(visibleText()).toContain(
      'Follow this account to view its connections.',
    );
  },
);

it.each(['none', 'pending'])(
  'hides other-profile tabs and connection reads when the relationship is %s',
  async (relationship) => {
    await mount(
      createElement(ProfilePage, { handle: 'bob', tab: 'followers' }),
    );
    await reply(pending('/api/people/bob'), {
      profile: { ...ownProfile, handle: 'bob', bio: null, relationship },
    });
    expect(renderer.root.findAllByProps({ role: 'tablist' })).toHaveLength(0);
    expect(visibleText()).toContain('This account is private');
    expect(requests.some((item) => item.path.includes('/connections'))).toBe(
      false,
    );
  },
);

it('supports profile tab keyboard navigation without a back link on your own profile', async () => {
  location.hash = '#profile/alice';
  await mount(
    createElement(MemberApp, {
      initialProfile: ownProfile,
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  await reply(pending('/api/people/alice'), {
    profile: { ...ownProfile, relationship: 'self' },
  });
  const shortcuts = renderer.root.findByProps({
    className: 'profile-shortcuts',
  });
  expect(
    shortcuts.findAllByType('a').map((a) => a.props['aria-label']),
  ).toEqual(['Settings']);
  expect(
    renderer.root.findAllByProps({ className: 'back-control' }),
  ).toHaveLength(0);
  for (const [key, expected] of [
    ['ArrowRight', 'following'],
    ['End', 'followers'],
    ['ArrowRight', 'posts'],
    ['ArrowLeft', 'followers'],
    ['Home', 'posts'],
  ]) {
    const event = { key, preventDefault: vi.fn() };
    await act(async () => {
      renderer.root
        .findByProps({ role: 'tab', 'aria-selected': true })
        .props.onKeyDown(event);
    });
    await go(location.hash);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(
      renderer.root.findByProps({ role: 'tabpanel' }).props['data-tab'],
    ).toBe(expected);
    expect(
      renderer.root.findAllByProps({ role: 'tab', tabIndex: 0 }),
    ).toHaveLength(1);
  }
});

it.each([false, true])(
  'keeps caption editing in the owner menu and saves in place (focused: %s)',
  async (focused) => {
    await mount(
      focused
        ? createElement(PostDetail, { id: 'mine' })
        : createElement(PostList),
    );
    const mine = { ...post('mine'), isOwner: true };
    await reply(
      pending(focused ? '/api/posts/mine' : '/api/posts?'),
      focused ? { post: mine } : { items: [mine], next: null },
    );
    expect(renderer.root.findAllByProps({ role: 'menuitem' })).toHaveLength(0);
    await click('Post options');
    expect(
      renderer.root
        .findByProps({ role: 'menu' })
        .findAllByProps({ role: 'menuitem' }),
    ).toHaveLength(2);
    await click('Edit caption');
    expect(renderer.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    const dialog = renderer.root.findByType('dialog');
    expect(dialog.findAllByProps({ type: 'file' })).toHaveLength(0);
    await act(async () => {
      dialog
        .findByType('textarea')
        .props.onChange({ target: { value: 'Updated caption' } });
    });
    async function save() {
      await act(async () => {
        dialog.findByType('form').props.onSubmit({ preventDefault: vi.fn() });
      });
    }
    await save();
    let request = pending('/api/posts/mine');
    expect(request.options?.method).toBe('PATCH');
    expect(JSON.parse(String(request.options?.body))).toEqual({
      caption: 'Updated caption',
    });
    await reply(request, { error: 'Please retry' }, 503);
    expect(dialog.findByType('textarea').props.value).toBe('Updated caption');
    await save();
    request = pending('/api/posts/mine');
    await reply(request, { caption: 'Updated caption' });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(visibleText()).toContain('Updated caption');
    expect(visibleText()).not.toContain('Photo mine');
    await click('Post options');
    await click('Edit caption');
    expect(
      renderer.root.findByType('dialog').findByType('textarea').props.value,
    ).toBe('Updated caption');
    await click('Cancel');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  },
);

it('shows flat comments with avatars, relative times, likes, and a modal likers list', async () => {
  await mount(
    createElement(Interactions, {
      postId: 'one',
      initial: { likeCount: 2, liked: 0, commentCount: 1 },
      commentsInitiallyOpen: true,
    }),
  );
  await reply(pending('/api/interactions/one/comments?'), {
    items: [
      {
        id: 'comment',
        handle: 'bob',
        body: 'Hello',
        createdAt: Date.now() - 8 * 60000,
        canDelete: 0,
        likeCount: 0,
        liked: 0,
      },
    ],
    next: null,
  });
  expect(
    renderer.root.findByProps({ className: 'comment-avatar' }).props.href,
  ).toBe('#profile/bob');
  expect(visibleText()).toContain('8m');
  expect(visibleText()).not.toContain('Reply');
  await click('Like comment');
  const like = pending('/api/interactions/comments/comment/like');
  expect(like.options?.method).toBe('PUT');
  await reply(like, { likeCount: 1, liked: 1 });
  expect(
    renderer.root.findByProps({ 'aria-label': 'Unlike comment' }).props[
      'aria-pressed'
    ],
  ).toBe(true);
  await click('See 1 comment likes');
  await reply(pending('/api/interactions/comments/comment/likes?'), {
    items: [{ handle: 'alice' }],
    next: 'alice',
  });
  expect(
    renderer.root.findByType('dialog').findByProps({ href: '#profile/alice' }),
  ).toBeDefined();
  await click('Show more');
  expect(
    pending('/api/interactions/comments/comment/likes?after=alice'),
  ).toBeDefined();
  // Earlier likers stay listed while the next page loads below them.
  expect(
    renderer.root.findByType('dialog').findByProps({ href: '#profile/alice' }),
  ).toBeDefined();
  await click('Close liked by');
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  expect(
    pending('/api/interactions/comments/comment/likes?after=alice').options
      ?.signal?.aborted,
  ).toBe(true);
  await click('See 2 likes');
  await reply(pending('/api/interactions/one/likes?'), {
    items: [{ handle: 'bob' }],
    next: null,
  });
  expect(
    renderer.root.findByType('dialog').findByProps({ href: '#profile/bob' }),
  ).toBeDefined();
  await act(async () => {
    renderer.root
      .findByType('dialog')
      .props.onCancel({ preventDefault: vi.fn() });
  });
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
});

it('resizes an original over 8 MB before posting and reuses the encoded photo on retry', async () => {
  const onPublished = vi.fn();
  const original = new File([new Uint8Array(12 * 1024 * 1024)], 'test.jpg', {
    type: 'image/jpeg',
  });
  const encoded = new Blob(['cropped'], { type: 'image/webp' });
  const drawImage = vi.fn();
  const toBlob = vi.fn((callback: BlobCallback) => callback(encoded));
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob,
  };
  Object.assign(document, { createElement: () => canvas });
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ width: 6000, height: 4000, close: vi.fn() }),
  );
  await mount(
    createElement(Compose, { handle: 'alice', onPublished, onCancel: vi.fn() }),
  );
  expect(renderer.root.findAllByProps({ id: 'alt-text' })).toHaveLength(0);
  await act(async () => {
    renderer.root
      .findByProps({ id: 'caption' })
      .props.onChange({ target: { value: 'Test caption' } });
    renderer.root.findByProps({ id: 'post-file' }).props.onChange({
      target: {
        files: [original],
      },
    });
  });
  await click('Use photo');
  expect([canvas.width, canvas.height]).toEqual([1600, 1067]);
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.92);
  await click('Adjust crop');
  expect(renderer.root.findByType(PostCropEditor).props.file).toBe(original);
  expect(renderer.root.findByType(PostCropEditor).props.initial).toEqual(
    fullPhoto,
  );
  await act(async () =>
    renderer.root.findByType(PostCropEditor).props.onClose(),
  );
  expect(renderer.root.findByProps({ id: 'caption' }).props.value).toBe(
    'Test caption',
  );
  await act(async () => {
    renderer.root
      .findByType('form')
      .props.onSubmit({ preventDefault: vi.fn() });
  });
  const draft = pending('/api/posts');
  const body = JSON.parse(draft.options!.body as string);
  expect(body).toMatchObject({ caption: 'Test caption', altText: '' });
  await reply(draft, { state: 'pending' });
  const upload = pending(`/api/posts/${body.id}/photo`);
  const cropped = upload.options?.body;
  expect(cropped).toBeInstanceOf(File);
  expect(await (cropped as File).text()).toBe('cropped');
  expect(new Headers(upload.options?.headers).get('Content-Type')).toBe(
    'image/webp',
  );
  expect(upload.options?.method).toBe('PUT');
  await reply(upload, { error: 'Please retry' }, 503);
  await act(async () => {
    const submit = renderer.root.findByType('form').props.onSubmit;
    submit({ preventDefault: vi.fn() });
    submit({ preventDefault: vi.fn() });
  });
  const retry = pending('/api/posts');
  expect(JSON.parse(String(retry.options?.body)).id).toBe(body.id);
  expect(requests.filter((request) => !request.settled)).toHaveLength(1);
  await reply(retry, { state: 'pending' });
  const retriedUpload = pending(`/api/posts/${body.id}/photo`);
  expect(retriedUpload.options?.body).toBe(cropped);
  await reply(retriedUpload, { ok: true });
  expect(onPublished).toHaveBeenCalledOnce();
});

it('returns to sign-in when the mounted session expires instead of offering an endless retry', async () => {
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), signedIn);
  await reply(pending('/api/posts'), { error: 'Sign in to continue.' }, 401);
  expect(visibleText()).toContain(
    'Your session has expired. Sign in again to continue.',
  );
  expect(
    renderer.root
      .findAllByType('input')
      .some((input) => input.props.type === 'email'),
  ).toBe(true);
  expect(visibleText()).not.toContain('Retry');
  expect(
    requests.filter((item) => item.path === '/api/bootstrap'),
  ).toHaveLength(1);
});
it('keeps the signed-in session on temporary server failures', async () => {
  await mount(createElement(Welcome));
  await reply(pending('/api/bootstrap'), signedIn);
  await reply(pending('/api/posts'), { error: 'Unavailable' }, 503);
  noLogin();
  expect(visibleText()).toContain('Unavailable');
  await click('Retry');
  await reply(pending('/api/posts'), { items: [], next: null });
  noLogin();
});

it.each([false, true])(
  'confirms comment deletion in expanded=%s views with an accessible trash icon and failure recovery',
  async (commentsInitiallyOpen) => {
    await mount(
      createElement(Interactions, {
        postId: 'one',
        initial: { likeCount: 0, liked: 0, commentCount: 2 },
        commentsInitiallyOpen,
      }),
    );
    if (!commentsInitiallyOpen) await click('Show comments');
    const comment = {
      id: 'target',
      handle: 'bob',
      displayName: 'Bob',
      body: 'Hello',
      createdAt: 1,
      canDelete: 1,
      likeCount: 0,
      liked: 0,
    };
    const other = { ...comment, id: 'other', canDelete: 0 };
    await reply(pending('/api/interactions/one/comments?'), {
      items: [other, comment],
      next: null,
    });
    const remainingAvatar = renderer.root.findAllByType('img')[0];
    const buttons = renderer.root.findAllByProps({
      'aria-label': 'Delete comment',
    });
    expect(buttons).toHaveLength(1);
    expect(buttons[0].findByType('svg').props['aria-hidden']).toBe('true');
    expect(visibleText()).not.toContain('Delete comment');
    await click('Delete comment');
    expect(requests.some((item) => item.options?.method === 'DELETE')).toBe(
      false,
    );
    await click('Cancel');
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    await click('Delete comment');
    await confirmAction('Delete comment');
    const deletion = pending('/api/interactions/comments/target');
    expect(deletion.options?.method).toBe('DELETE');
    expect(
      renderer.root
        .findByType('dialog')
        .findAllByType('button')
        .every((button) => button.props.disabled),
    ).toBe(true);
    await act(async () => {
      renderer.root
        .findByType('dialog')
        .props.onCancel({ preventDefault: vi.fn() });
      renderer.root
        .findByType('dialog')
        .findAllByType('button')
        .at(-1)!
        .props.onClick();
    });
    expect(
      requests.filter((item) => item.options?.method === 'DELETE'),
    ).toHaveLength(1);
    await reply(deletion, { error: 'Please retry' }, 503);
    expect(
      renderer.root.findByType('dialog').findByProps({ role: 'alert' })
        .children,
    ).toEqual(['Please retry']);
    await confirmAction('Delete comment');
    await reply(pending('/api/interactions/comments/target'), { ok: true });
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
    expect(renderer.root.findAllByType('img')).toEqual([remainingAvatar]);
    await reply(pending('/api/interactions/one/comments?'), {
      items: [{ ...other, likeCount: 2, liked: 1 }],
      next: null,
    });
    expect(renderer.root.findByType('img')).toBe(remainingAvatar);
    expect(
      renderer.root.findByProps({ 'aria-label': 'See 2 comment likes' }),
    ).toBeDefined();
    await reply(pending('/api/posts/one'), {
      post: { likeCount: 0, liked: 0, commentCount: 1 },
    });
    expect(
      renderer.root.findAllByProps({ 'aria-label': 'Delete comment' }),
    ).toHaveLength(0);
    expect(
      requests
        .filter((item) => item.options?.method === 'DELETE')
        .every((item) => item.path === '/api/interactions/comments/target'),
    ).toBe(true);
  },
);

it('shows joined activity as a whole profile link with the private avatar', async () => {
  await mount(createElement(Notifications));
  await reply(pending('/api/notifications?'), {
    items: [
      {
        key: 'joined:bob',
        kind: 'joined',
        handle: 'bob',
        createdAt: 1,
        version: 1,
        unread: true,
      },
    ],
    next: null,
  });
  const row = renderer.root.findByProps({
    className: 'notification-post notification-joined',
  });
  expect(row.props.href).toBe('#profile/bob');
  expect(row.findByType('img').props.src).toBe('/media/avatar/bob');
  expect(
    row.findByProps({ 'data-notification-key': 'joined:bob' }),
  ).toBeDefined();
  expect(visibleText()).toContain('joined slowmass through your invitation');
  expect(
    renderer.root
      .findAllByType('button')
      .some((button) => button.children.includes('Accept')),
  ).toBe(false);
});

it('starts profile posts in parallel, reveals them after authorization, and does not refetch', async () => {
  await mount(createElement(ProfilePage, { handle: 'alice' }));
  const profileRequest = pending('/api/people/alice');
  const postsRequest = pending('/api/posts?handle=alice');
  await reply(postsRequest, { items: [post('parallel')], next: null });
  expect(
    renderer.root.findAllByProps({ className: 'grid-photo' }),
  ).toHaveLength(0);
  await reply(profileRequest, {
    profile: { ...ownProfile, relationship: 'self' },
  });
  expect(
    renderer.root.findAllByProps({ className: 'grid-photo' }),
  ).toHaveLength(1);
  expect(requests.filter((r) => r.path.startsWith('/api/posts'))).toHaveLength(
    1,
  );
});

it('uses authoritative like responses without a second post request and retains counts on failure', async () => {
  await mount(
    createElement(Interactions, {
      postId: 'fast',
      initial: { likeCount: 0, commentCount: 2, liked: 0 },
    }),
  );
  await click('Like post');
  expect(requests).toHaveLength(1);
  await reply(pending('/api/interactions/fast/like'), {
    ok: true,
    likeCount: 3,
    commentCount: 2,
    liked: 1,
  });
  expect(
    renderer.root.findByProps({ 'aria-label': 'Unlike post' }).props[
      'aria-pressed'
    ],
  ).toBe(true);
  expect(requests).toHaveLength(1);
  await click('Unlike post');
  await reply(
    pending('/api/interactions/fast/like'),
    { error: 'Try again' },
    503,
  );
  expect(
    renderer.root.findByProps({ 'aria-label': 'Unlike post' }).props[
      'aria-pressed'
    ],
  ).toBe(true);
  expect(visibleText()).toContain('Try again');
  expect(requests.every((r) => r.path.endsWith('/like'))).toBe(true);
});

it('keeps Events usable with full navigation before adding a profile photo', async () => {
  location.hash = '#events';
  Object.assign(navigator, { userAgent: 'iPhone', standalone: false });
  await mount(
    createElement(MemberApp, {
      initialProfile: { ...ownProfile, hasAvatar: 0 },
      onSignOut: vi.fn(),
      signingOut: false,
    }),
  );
  expect(pending('/api/events?when=upcoming')).toBeDefined();
  expect(
    renderer.root.findAllByProps({ 'aria-label': 'Main navigation' }),
  ).toHaveLength(1);
  expect(requests.some((item) => item.path.startsWith('/api/posts'))).toBe(
    false,
  );
  expect(visibleText()).not.toContain('New event');
  expect(visibleText()).not.toContain('Set up this device');
  expect(
    requests.some(
      (item) =>
        item.path.startsWith('/api/push') || item.path === '/api/device-setup',
    ),
  ).toBe(false);
});

it.each([
  { userAgent: 'iPhone', standalone: false, summary: 'first add slowmass' },
  { userAgent: 'iPhone', standalone: true, summary: 'Turn on notifications' },
  { userAgent: 'Android', standalone: false, summary: 'Turn on notifications' },
  { userAgent: 'Desktop', standalone: false, summary: null },
])(
  'offers pending device setup only in Activity, without prompts or setup requests, for %j',
  async ({ summary, ...device }) => {
    Object.assign(navigator, device);
    vi.stubGlobal('PushManager', class {});
    const permission = vi.fn();
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: permission,
    });
    Object.assign(navigator, {
      serviceWorker: { getRegistration: vi.fn(async () => undefined) },
    });
    await mount(createElement(Welcome));
    await reply(pending('/api/bootstrap'), {
      ...signedIn,
      deviceSetupPending: true,
      pushSubscribed: false,
    });
    expect(renderer.root.findAllByProps({ 'data-page': 'feed' })).toHaveLength(
      1,
    );
    expect(pending('/api/posts?').path).toContain('/api/posts');
    expect(visibleText()).not.toContain('Create your profile');
    expect(visibleText()).not.toContain('Set up this device');
    expect(visibleText()).not.toContain('Turn on notifications');
    await reply(pending('/api/notifications/unread-count'), { count: 2 });
    expect(
      renderer.root.findByProps({ className: 'nav-badge' }).children,
    ).toEqual([summary ? '3' : '2']);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(
      requests.some(
        (item) =>
          item.path.startsWith('/api/push') ||
          item.path === '/api/device-setup',
      ),
    ).toBe(false);
    await go('#notifications');
    await reply(pending('/api/notifications?'), { items: [], next: null });
    if (summary) expect(visibleText()).toContain(summary);
    else expect(visibleText()).not.toContain('Turn on notifications');
    expect(permission).not.toHaveBeenCalled();
    expect(requests.some((item) => item.path === '/api/device-setup')).toBe(
      false,
    );
    await go('#settings');
    expect(visibleText()).toContain('Notifications');
    if (summary && !device.standalone)
      expect(visibleText()).toContain('Install slowmass');
    else expect(visibleText()).not.toContain('Install slowmass');
    expect(permission).not.toHaveBeenCalled();
  },
);

it('shows at most one status for each person in Find', async () => {
  await mount(createElement(Discover));
  await reply(pending('/api/people/discover?'), {
    items: [
      { handle: 'ana', isNew: true, relationship: 'none' },
      { handle: 'ben', isNew: false, relationship: 'pending' },
      { handle: 'cy', isNew: false, relationship: 'accepted' },
      { handle: 'dee', isNew: false, relationship: 'none' },
    ],
    next: null,
  });
  const rows = renderer.root
    .findAllByType('li')
    .map((row) =>
      row
        .findAll((node) => typeof node.type === 'string')
        .flatMap((node) =>
          node.children.filter((child) => typeof child === 'string'),
        ),
    );
  expect(rows).toEqual([
    ['ana', 'New'],
    ['ben', 'Requested'],
    ['cy', 'Following'],
    ['dee'],
  ]);
});

it('rebuilds Find from fresh reads with its previous shuffle and loaded depth', async () => {
  let intersect: (entries: { isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  const tree = (show: boolean) =>
    createElement(DiscoverHistoryProvider, {
      children: show ? createElement(Discover) : null,
    });
  await act(async () => {
    renderer = create(tree(true), { createNodeMock: () => ({}) });
  });
  const first = pending('/api/people/discover?');
  await reply(first, { items: [{ handle: 'alice' }], next: 'second' });
  await act(async () => intersect([{ isIntersecting: true }]));
  const second = pending('/api/people/discover?');
  expect(second.path).toContain('after=second');
  await reply(second, { items: [{ handle: 'bob' }], next: null });
  expect(visibleText()).toContain('bob');
  await act(async () => renderer.update(tree(false)));
  await act(async () => renderer.update(tree(true)));
  expect(visibleText()).not.toContain('alice');
  const restored = pending('/api/people/discover?');
  expect(restored.path).toBe(first.path);
  // A removed/blocked member from the earlier response is never restored.
  await reply(restored, { items: [{ handle: 'carol' }], next: 'new-second' });
  const restoredSecond = pending('/api/people/discover?');
  expect(restoredSecond.path).toContain('after=new-second');
  await reply(restoredSecond, { items: [{ handle: 'dave' }], next: null });
  expect(visibleText()).toContain('carol');
  expect(visibleText()).toContain('dave');
  expect(visibleText()).not.toContain('alice');
  expect(visibleText()).not.toContain('bob');
});

it('remembers open comments and their pages, rereads them in one request, and drops them when the post is gone', async () => {
  const tree = (show: boolean) =>
    createElement(CommentHistoryProvider, {
      children: show
        ? createElement(Interactions, {
            postId: 'one',
            initial: { likeCount: 0, commentCount: 2, liked: 0 },
          })
        : null,
    });
  await mount(tree(true));
  await click('Show comments');
  await reply(pending('/api/interactions/one/comments?'), {
    items: [],
    next: 'older',
  });
  await click('Show more comments');
  expect(pending('/api/interactions/one/comments?').path).toContain(
    'after=older',
  );
  await reply(pending('/api/interactions/one/comments?'), {
    items: [],
    next: null,
  });
  expect(visibleText()).not.toContain('Show more comments');
  await act(async () => renderer.update(tree(false)));
  await act(async () => renderer.update(tree(true)));
  // Both pages are reread fresh, from the first, in one request, while the
  // remembered thread shows.
  expect(pending('/api/interactions/one/comments?').path).toBe(
    '/api/interactions/one/comments?after=&pages=2',
  );
  expect(visibleText()).not.toContain('Loading comments');
  await reply(
    pending('/api/interactions/one/comments?'),
    { error: 'Post not available' },
    404,
  );
  expect(visibleText()).toContain('Post not available');
});

it('rereads the newest Activity page on return and new activity, and links older pages to it', async () => {
  const path =
    '/api/notifications?cursor=&includeJoined=1&includeEvents=1&includeHosting=1&includeComments=1&includeEventLikes=1';
  const unsettled = () =>
    requests.filter((item) => item.path === path && !item.settled).length;
  await mount(createElement(Notifications, { count: 1 }));
  await reply(pending(path), { items: [], next: 'older' });
  // Returning to the app rereads the newest page in place.
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(unsettled()).toBe(1);
  await reply(pending(path), { items: [], next: 'older' });
  // Reads lowering the badge never refetch; a rise does.
  await act(async () =>
    renderer.update(createElement(Notifications, { count: 0 })),
  );
  expect(unsettled()).toBe(0);
  await act(async () =>
    renderer.update(createElement(Notifications, { count: 2 })),
  );
  expect(unsettled()).toBe(1);
  await reply(pending(path), { items: [], next: 'older' });
  // Once older activity is loaded, the list stays put and offers Latest.
  await click('Show older activity');
  await reply(pending('/api/notifications?cursor=older'), {
    items: [],
    next: null,
  });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () =>
    renderer.update(createElement(Notifications, { count: 3 })),
  );
  expect(unsettled()).toBe(0);
  expect(visibleText()).toContain('There’s new activity.');
  await click('Latest');
  await reply(pending(path), { items: [], next: 'older' });
  expect(visibleText()).not.toContain('There’s new activity.');
});
