import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { NavIcon, useSelectionMotion, type NavGlyph } from './NavIcon';

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

const glyphs: NavGlyph[] = [
  'feed',
  'people',
  'compose',
  'events',
  'notifications',
  'profile',
  'settings',
];

it('draws a distinct filled icon for each selected destination', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const markup = async (glyph: NavGlyph, selected: boolean) => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(
        createElement(NavIcon, { glyph, selected, animate: false }),
      );
    });
    const json = JSON.stringify(tree.toJSON());
    await act(async () => tree.unmount());
    return json;
  };
  for (const glyph of glyphs) {
    const selected = await markup(glyph, true);
    expect(selected).not.toBe(await markup(glyph, false));
    // Cut-out details are holes, never strokes in a fixed color.
    expect(selected).not.toMatch(/#fff/i);
  }
});

it('animates selection only after the member leaves the starting screen', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  function Bar({ page }: { page: string }) {
    const animate = useSelectionMotion(page);
    return createElement(
      'div',
      null,
      createElement(NavIcon, {
        glyph: 'feed',
        selected: page === 'feed',
        animate,
      }),
      createElement(NavIcon, {
        glyph: 'compose',
        selected: page === 'compose',
        animate,
      }),
    );
  }
  const classes = () =>
    renderer!.root
      .findAllByType('span')
      .map((span) => span.props.className as string);
  await act(async () => {
    renderer = create(createElement(Bar, { page: 'feed' }));
  });
  expect(classes()).toEqual(['nav-glyph', 'nav-glyph']);
  await act(async () =>
    renderer!.update(createElement(Bar, { page: 'compose' })),
  );
  expect(classes()).toEqual(['nav-glyph', 'nav-glyph nav-glyph-turn']);
  await act(async () => renderer!.update(createElement(Bar, { page: 'feed' })));
  expect(classes()).toEqual(['nav-glyph nav-glyph-pop', 'nav-glyph']);
});
