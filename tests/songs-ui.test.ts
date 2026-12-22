import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EmptySongCard, SongCard } from '../src/client/features/songs';
import { PostList } from '../src/client/features/posts';
import { Compose } from '../src/client/features/posts/Compose';

const colors = { background: '#eeeeee', ink: '#111111', muted: '#555555' };
const song = { trackId: '7', title: 'Song', artist: 'Artist', colors };
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const frames = () => renderer.root.findAllByType('iframe');
const button = (label: string) =>
  renderer.root.find(
    (node) =>
      node.type === 'button' &&
      (node.props['aria-label'] === label || node.props.children === label),
  );
const click = (label: string) =>
  act(async () => button(label).props.onClick({ target: {} }));
const text = () => JSON.stringify(renderer.toJSON());

it('contacts TIDAL only after a tap and removes the player on close', async () => {
  await act(async () => {
    renderer = create(createElement(SongCard, { song, coverUrl: '/cover' }));
  });
  expect(text()).not.toContain('embed.tidal.com');
  await click('Listen to Song by Artist');
  expect(frames()).toHaveLength(1);
  expect(frames()[0].props.src).toBe(
    'https://embed.tidal.com/tracks/7?layout=gridify',
  );
  expect(frames()[0].props.sandbox).not.toContain('allow-top-navigation');
  expect(renderer.root.findByType('a').props.href).toBe(
    'https://tidal.com/track/7/u',
  );
  await click('Close');
  expect(frames()).toHaveLength(0);
});
it('loads the player at once but reveals it from halfway through the turn', async () => {
  const player = () => renderer.root.findByProps({ className: 'song-player' });
  const load = () => act(async () => frames()[0].props.onLoad());
  const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
  await act(async () => {
    renderer = create(createElement(SongCard, { song, coverUrl: '/cover' }));
  });
  await click('Listen to Song by Artist');
  // Outside the turning card, so loading cannot disturb it.
  expect(
    renderer.root
      .findByProps({ className: 'song-turn' })
      .findAllByType('iframe'),
  ).toHaveLength(0);
  expect(frames()).toHaveLength(1);
  await load();
  expect(player().props['data-ready']).toBeUndefined();
  await wait(239);
  expect(player().props['data-ready']).toBeUndefined();
  await wait(1);
  expect(player().props['data-ready']).toBe(true);
  expect(text()).not.toContain('Loading…');

  // A slow player waits for its load instead, starting over each time.
  await click('Close');
  expect(frames()).toHaveLength(0);
  await click('Listen to Song by Artist');
  await wait(2000);
  expect(player().props['data-ready']).toBeUndefined();
  expect(text()).toContain('Loading…');
  await load();
  expect(player().props['data-ready']).toBe(true);
});
it('turns over from anywhere on the front, and back from around the player', async () => {
  await act(async () => {
    renderer = create(createElement(SongCard, { song, coverUrl: '/cover' }));
  });
  const tap = (inside: 'button' | '.song-player' | null) =>
    act(async () =>
      renderer.root.findByProps({ className: 'song-card' }).props.onClick({
        target: {
          closest: (selector: string) =>
            inside && selector.includes(inside) ? {} : null,
        },
      }),
    );
  // Controls act for themselves; the title and background open the player.
  await tap('button');
  expect(frames()).toHaveLength(0);
  await tap(null);
  expect(frames()).toHaveLength(1);
  await tap('.song-player');
  await tap('button');
  expect(frames()).toHaveLength(1);
  await tap(null);
  expect(frames()).toHaveLength(0);
});
it('plays one song at a time', async () => {
  await act(async () => {
    renderer = create(
      createElement(
        'div',
        null,
        createElement(SongCard, { song, coverUrl: '/a' }),
        createElement(SongCard, {
          song: { ...song, trackId: '8', title: 'Other' },
          coverUrl: '/b',
        }),
      ),
    );
  });
  await click('Listen to Song by Artist');
  await click('Listen to Other by Artist');
  expect(frames().map((frame) => frame.props.src)).toEqual([
    'https://embed.tidal.com/tracks/8?layout=gridify',
  ]);
});

const result = {
  trackId: '7',
  title: 'Song',
  artist: 'Artist',
  artworkId: '84a147b5-48e7-4607-b0c4-8bee15101bfd',
};
async function composeSong(post: () => Response | Promise<Response>) {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, options?: RequestInit) => {
      if (path.startsWith('/api/songs'))
        return Response.json({ songs: [result] });
      sent.push(JSON.parse(String(options?.body)));
      return post();
    }),
  );
  vi.stubGlobal(
    'Image',
    class {
      decode = async () => {};
    },
  );
  vi.stubGlobal('document', {
    querySelector: () => null,
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData: () => ({ data: [200, 210, 220, 255, 20, 30, 40, 255] }),
      }),
    }),
  });
  const onPublished = vi.fn();
  await act(async () => {
    renderer = create(
      createElement(Compose, {
        handle: 'alice',
        onPublished,
        onCancel: vi.fn(),
      }),
    );
  });
  await act(async () =>
    renderer.root
      .findByProps({ id: 'caption' })
      .props.onChange({ target: { value: 'Kept' } }),
  );
  await click('Song');
  await act(async () =>
    renderer.root
      .findByType(EmptySongCard)
      .findByType('button')
      .props.onClick(),
  );
  await act(async () =>
    renderer.root
      .findByProps({ id: 'song-search' })
      .props.onChange({ target: { value: 'song' } }),
  );
  await act(async () => vi.advanceTimersByTimeAsync(400));
  await act(async () =>
    renderer.root.findByType('li').findByType('button').props.onClick(),
  );
  const submit = () =>
    act(async () =>
      renderer.root
        .findAllByType('form')
        .at(-1)!
        .props.onSubmit({ preventDefault: vi.fn() }),
    );
  return { sent, submit, onPublished };
}
it('starts on Photo, keeps the caption across tabs, and publishes a song', async () => {
  const { sent, submit, onPublished } = await composeSong(() =>
    Response.json({ state: 'published' }),
  );
  expect(renderer.root.findByProps({ id: 'song-caption' }).props.value).toBe(
    'Kept',
  );
  await submit();
  expect(onPublished).toHaveBeenCalledOnce();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ trackId: '7', caption: 'Kept' });
  expect(sent[0].colors).toMatchObject({
    background: expect.stringMatching(/^#[0-9a-f]{6}$/),
  });
});
it('retries the same details with the same ID and changed ones with a new ID', async () => {
  const { sent, submit, onPublished } = await composeSong(() =>
    Response.json({ error: 'Songs are unavailable.' }, { status: 502 }),
  );
  await submit();
  expect(text()).toContain('Songs are unavailable.');
  await submit();
  await act(async () =>
    renderer.root
      .findByProps({ id: 'song-caption' })
      .props.onChange({ target: { value: 'Changed' } }),
  );
  await submit();
  expect(onPublished).not.toHaveBeenCalled();
  expect(sent[1].id).toBe(sent[0].id);
  expect(sent[2].id).not.toBe(sent[0].id);
});
it('stops a preview when the other tab is chosen', async () => {
  await composeSong(() => Response.json({ state: 'published' }));
  await click('Listen to Song by Artist');
  expect(frames()).toHaveLength(1);
  await click('Photo');
  expect(frames()).toHaveLength(0);
  await click('Song');
  expect(text()).toContain('Listen to Song by Artist');
});
it('fills the empty card in place and offers Change only while composing', async () => {
  const { sent } = await composeSong(() =>
    Response.json({ state: 'published' }),
  );
  expect(renderer.root.findAllByType(EmptySongCard)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ id: 'song-search' })).toHaveLength(0);
  const change = () =>
    renderer.root
      .findByProps({ className: 'song-side song-front' })
      .findByProps({ className: 'song-line song-controls' })
      .findByType('button');
  await act(async () => change().props.onClick());
  expect(renderer.root.findAllByProps({ id: 'song-search' })).toHaveLength(1);
  // Closing the search keeps the current song.
  await act(async () => button('Close choose a song').props.onClick());
  expect(renderer.root.findAllByType(SongCard)).toHaveLength(1);
  expect(sent).toHaveLength(0);
  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = create(createElement(SongCard, { song, coverUrl: '/cover' }));
  });
  expect(text()).not.toContain('Change');
});
it('never names the catalog service while choosing a song', async () => {
  await composeSong(() => Response.json({ state: 'published' }));
  await act(async () =>
    renderer.root
      .findByProps({ className: 'song-side song-front' })
      .findByProps({ className: 'song-line song-controls' })
      .findByType('button')
      .props.onClick(),
  );
  expect(text()).toContain('Song or artist');
  // Link and frame addresses are not shown to members.
  expect(text().replace(/https:\/\/[^"]+/g, '')).not.toMatch(/tidal/i);
});
it('sets songs apart from photos in a profile grid', async () => {
  const post = {
    id: 'photo',
    caption: '',
    altText: '',
    width: 10,
    height: 10,
    publishedAt: 1,
    handle: 'alice',
    displayName: 'Alice',
    isOwner: false,
    mediaUrl: '/a',
    thumbnailUrl: '/a',
    song: null,
    likeCount: 0,
    commentCount: 0,
    liked: 0,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [post, { ...post, id: 'song', song }],
        next: null,
      }),
    ),
  );
  await act(async () => {
    renderer = create(createElement(PostList, { handle: 'alice', grid: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const [photo, card] = renderer.root.findAll(
    (node) =>
      node.type === 'a' && String(node.props.className).includes('grid-photo'),
  );
  expect(photo.props.className).toBe('grid-photo');
  expect(photo.props.style).toBeUndefined();
  expect(card.props.className).toBe('grid-photo grid-song');
  expect(card.props.style).toEqual({ backgroundColor: '#eeeeee' });
  expect(card.props['aria-label']).toBe('Open song: Song by Artist');
});
