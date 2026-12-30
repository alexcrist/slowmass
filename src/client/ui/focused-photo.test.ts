import { act, createElement } from 'react';
import { create } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusedPhoto } from './FocusedPhoto';

afterEach(() => vi.unstubAllGlobals());

async function tap(opensOnTap?: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', { querySelector: () => null });
  vi.stubGlobal('window', {
    innerWidth: 390,
    innerHeight: 844,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      createElement(FocusedPhoto, {
        title: 'Photo',
        triggerLabel: 'Enlarge photo',
        triggerClass: 'trigger',
        openingZoom: 1,
        opensOnTap,
        src: '/large',
        alt: 'A photo',
        width: 1600,
        height: 1600,
        children: createElement('img', { src: '/small', alt: '' }),
      }),
      {
        createNodeMock: (element) =>
          element.type === 'dialog'
            ? { showModal: vi.fn(), close: vi.fn() }
            : null,
      },
    );
  });
  const trigger = renderer.root.findByProps({ className: 'trigger' });
  await act(async () => trigger.props.onPointerDown({ pointerType: 'touch' }));
  await act(async () => trigger.props.onClick({ detail: 1 }));
  return renderer;
}

it('leaves the photo in place on a touch tap by default', async () => {
  const renderer = await tap();
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('opens a closable viewer on a touch tap when asked to', async () => {
  const renderer = await tap(true);
  const dialog = renderer.root.findByType('dialog');
  expect(dialog.findByProps({ src: '/large' }).props.alt).toBe('A photo');
  const close = dialog.findByProps({ 'aria-label': 'Close photo' });
  await act(async () => close.props.onClick());
  expect(renderer.root.findAllByType('dialog')).toHaveLength(0);
  await act(async () => renderer.unmount());
});
