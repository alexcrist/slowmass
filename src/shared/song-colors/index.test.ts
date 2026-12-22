import { expect, it } from 'vitest';
import { neutralSongColors, parseSongColors, songColors } from './index';

const cover = (...areas: [count: number, r: number, g: number, b: number][]) =>
  areas.flatMap(([count, r, g, b]) =>
    Array.from({ length: count }, () => [r, g, b, 255]).flat(),
  );

it('always gives a light, readable palette', () => {
  for (const pixels of [
    cover([100, 0, 0, 0]),
    cover([100, 255, 255, 255]),
    cover([90, 12, 16, 40], [10, 230, 200, 120]),
    cover([100, 220, 20, 30]),
    cover([50, 128, 128, 128], [50, 120, 130, 125]),
    cover([60, 255, 240, 0], [40, 0, 60, 255]),
  ]) {
    const colors = songColors(pixels);
    expect(parseSongColors(colors)).toEqual(colors);
  }
  expect(parseSongColors(neutralSongColors)).toEqual(neutralSongColors);
  expect(songColors([])).toEqual(neutralSongColors);
});
it('takes the background from the lighter colors and text from the darker ones', () => {
  const { background, ink } = songColors(
    cover([60, 15, 25, 70], [40, 240, 200, 120]),
  );
  const [r, , b] = [1, 3, 5].map((i) =>
    parseInt(background.slice(i, i + 2), 16),
  );
  expect(r).toBeGreaterThan(b);
  const [inkR, , inkB] = [1, 3, 5].map((i) =>
    parseInt(ink.slice(i, i + 2), 16),
  );
  expect(inkB).toBeGreaterThan(inkR);
});
it('rejects malformed, dark, and unreadable colors', () => {
  const valid = { background: '#eeeeee', ink: '#111111', muted: '#555555' };
  expect(parseSongColors(valid)).toEqual(valid);
  for (const value of [
    null,
    'red',
    {},
    { ...valid, ink: 'red' },
    { ...valid, background: '#EEEEEE;x' },
    { ...valid, muted: '#dddddd' },
    { background: '#111111', ink: '#eeeeee', muted: '#cccccc' },
  ])
    expect(parseSongColors(value)).toBeNull();
});
