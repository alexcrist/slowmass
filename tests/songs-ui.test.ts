import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EmptySongCard, SongCard } from '../src/client/features/songs';
import { PostList } from '../src/client/features/posts';
import { Compose } from '../src/client/features/posts/Compose';

const colors = { background: '#eeeeee', ink: '#111111', muted: '#555555' };
const song = { trackId: '7', title: 'Song', artist: 'Artist', colors };
let renderer: ReactTestRenderer;
// A stand-in for the browser's audio player.
class FakeAudio {
  paused = true;
  currentTime = 0;
  duration = NaN;
  listeners = new Map<string, () => void>();
  constructor(public src: string | null) {
    players.push(this);
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, listener);
  }
  async play() {
    this.paused = false;
    if (playError) throw playError;
  }
  pause() {
    this.paused = true;
    this.listeners.get('pause')?.();
  }
  removeAttribute() {
    this.src = null;
  }
  load() {}
}
let players: FakeAudio[] = [];
let playError: Error | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Audio', FakeAudio);
  players = [];
  playError = null;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const mount = () =>
  act(async () => {
    renderer = create(
      createElement(SongCard, {
        song,
        coverUrl: '/cover',
        previewUrl: '/preview',
      }),
    );
  });
const emit = (name: string, changes: Partial<FakeAudio> = {}, index = -1) =>
  act(async () => {
    const player = players.at(index)!;
    Object.assign(player, changes);
    player.listeners.get(name)!();
  });
const waiting = () =>
  renderer.root.findByProps({ className: 'song-play' }).props['data-waiting'];
const progress = () =>
  renderer.root.findByProps({ className: 'song-card' }).props.style[
    '--song-progress'
  ];
const button = (label: string) =>
  renderer.root.find(
    (node) =>
      node.type === 'button' &&
      (node.props['aria-label'] === label || node.props.children === label),
  );
const click = (label: string) =>
  act(async () => button(label).props.onClick({ target: {} }));
const text = () => JSON.stringify(renderer.toJSON());

it('loads the preview on the first tap, from our own server, and pauses', async () => {
  await mount();
  expect(players).toHaveLength(0);
  expect(text()).not.toContain('Pause');
  await click('Play Song by Artist');
  expect(players.map((player) => player.src)).toEqual(['/preview']);
  expect(waiting()).toBe(true);
  await emit('playing');
  expect(waiting()).toBeUndefined();
  await emit('timeupdate', { currentTime: 15, duration: Infinity });
  expect(progress()).toBe(0.5);
  await click('Pause Song by Artist');
  expect(players[0].paused).toBe(true);
  // Resumes the same player from the same place.
  expect(progress()).toBe(0.5);
  await click('Play Song by Artist');
  expect(players).toHaveLength(1);
  expect(players[0].paused).toBe(false);
  await emit('ended');
  expect(players[0].currentTime).toBe(0);
  expect(progress()).toBe(0);
  button('Play Song by Artist');
  expect(renderer.root.findByType('a').props.href).toBe(
    'https://tidal.com/track/7/u',
  );
  await act(async () => renderer.unmount());
  expect(players[0]).toMatchObject({ paused: true, src: null });
});
it('plays from the cover too, announcing only one control', async () => {
  await mount();
  const cover = () => renderer.root.findByProps({ className: 'song-cover' });
  expect(cover().props).toMatchObject({ 'aria-hidden': true, tabIndex: -1 });
  await act(async () => cover().props.onClick());
  expect(players[0].paused).toBe(false);
  await act(async () => cover().props.onClick());
  expect(players[0].paused).toBe(true);
});
it('shows the pause icon only once there is sound, and waits when it stalls', async () => {
  await mount();
  const pauseIcon = () =>
    renderer.root
      .findByProps({ className: 'song-play-icon' })
      .findAllByType('rect').length > 0;
  const spinner = () =>
    renderer.root.findAllByProps({ className: 'song-spinner' }).length > 0;
  expect([pauseIcon(), spinner()]).toEqual([false, false]);
  await click('Play Song by Artist');
  // Browsers also report waiting before the first sound.
  await emit('waiting');
  expect([pauseIcon(), spinner()]).toEqual([false, true]);
  await emit('playing');
  expect([pauseIcon(), spinner()]).toEqual([true, false]);
  await emit('waiting');
  expect([pauseIcon(), spinner()]).toEqual([true, true]);
  // Tapping while it waits cancels.
  await click('Pause Song by Artist');
  expect(players[0].paused).toBe(true);
  expect([pauseIcon(), spinner()]).toEqual([false, false]);
});
it('explains a failure and starts over on the next tap', async () => {
  await mount();
  await click('Play Song by Artist');
  await emit('error');
  expect(text()).toContain('Can’t play right now. Try again.');
  await click('Play Song by Artist');
  expect(players).toHaveLength(2);
  expect(text()).not.toContain('Can’t play');
  // A late event from the discarded player changes nothing.
  await emit('error', {}, 0);
  expect(text()).not.toContain('Can’t play');
  playError = Object.assign(new Error(), { name: 'NotSupportedError' });
  await click('Pause Song by Artist');
  await click('Play Song by Artist');
  expect(text()).toContain('Can’t play');
});
it('does not call pausing before the sound starts a failure', async () => {
  await mount();
  playError = Object.assign(new Error(), { name: 'AbortError' });
  await click('Play Song by Artist');
  await click('Pause Song by Artist');
  expect(text()).not.toContain('Can’t play');
  button('Play Song by Artist');
});
it('plays one song at a time', async () => {
  await act(async () => {
    renderer = create(
      createElement(
        'div',
        null,
        createElement(SongCard, { song, coverUrl: '/a', previewUrl: '/1' }),
        createElement(SongCard, {
          song: { ...song, trackId: '8', title: 'Other' },
          coverUrl: '/b',
          previewUrl: '/2',
        }),
      ),
    );
  });
  await click('Play Song by Artist');
  await click('Play Other by Artist');
  expect(players.map((player) => player.paused)).toEqual([true, false]);
  button('Play Song by Artist');
  button('Pause Other by Artist');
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
  await click('Play Song by Artist');
  expect(players[0].src).toBe('/media/songs/previews/7');
  await click('Photo');
  expect(players[0].paused).toBe(true);
  await click('Song');
  button('Play Song by Artist');
});
it('fills the empty card in place and offers Change only while composing', async () => {
  const { sent } = await composeSong(() =>
    Response.json({ state: 'published' }),
  );
  expect(renderer.root.findAllByType(EmptySongCard)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ id: 'song-search' })).toHaveLength(0);
  const change = () =>
    renderer.root
      .findByProps({ className: 'song-line song-controls' })
      .findAllByType('button')
      .at(-1)!;
  await act(async () => change().props.onClick());
  expect(renderer.root.findAllByProps({ id: 'song-search' })).toHaveLength(1);
  // Closing the search keeps the current song.
  await act(async () => button('Close choose a song').props.onClick());
  expect(renderer.root.findAllByType(SongCard)).toHaveLength(1);
  expect(sent).toHaveLength(0);
  await act(async () => renderer.unmount());
  await mount();
  expect(text()).not.toContain('Change');
});
it('never names the catalog service while choosing a song', async () => {
  await composeSong(() => Response.json({ state: 'published' }));
  await act(async () =>
    renderer.root
      .findByProps({ className: 'song-line song-controls' })
      .findAllByType('button')
      .at(-1)!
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
  expect(card.props.style).toEqual({ '--song-background': '#eeeeee' });
  expect(card.props['aria-label']).toBe('Open song: Song by Artist');
});
