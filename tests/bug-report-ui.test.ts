import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BugReportForm } from '../src/client/features/bug-reports/BugReportForm';

const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../src/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/client/api')>()),
  api: mock.api,
}));

let renderer: ReactTestRenderer;
beforeEach(async () => {
  mock.api.mockReset();
  await act(async () => {
    renderer = create(createElement(BugReportForm));
  });
});
afterEach(async () => {
  await act(async () => renderer.unmount());
});

const sentIds = () =>
  mock.api.mock.calls.map(
    ([, options]) =>
      (JSON.parse((options as RequestInit).body as string) as { id: string })
        .id,
  );
async function type(value: string) {
  await act(async () =>
    renderer.root.findByType('textarea').props.onChange({ target: { value } }),
  );
}
async function submit() {
  await act(async () =>
    renderer.root
      .findByType('form')
      .props.onSubmit({ preventDefault: () => {} }),
  );
}
const text = () => JSON.stringify(renderer.toJSON());

it('retries with the same report ID and starts a new report after sending', async () => {
  await type('The like button reset.');
  mock.api.mockRejectedValueOnce(new Error('The request failed.'));
  await submit();
  expect(text()).toContain('The request failed.');

  mock.api.mockResolvedValueOnce({ ok: true });
  await submit();
  expect(text()).toContain('Report sent');
  expect(text()).toContain('The like button reset.');
  const [first, retry] = sentIds();
  expect(retry).toBe(first);

  await act(async () =>
    renderer.root
      .find((node) => node.type === 'button' && node.props.type === 'button')
      .props.onClick(),
  );
  expect(renderer.root.findByType('textarea').props.value).toBe('');
  await type('Another bug.');
  mock.api.mockResolvedValueOnce({ ok: true });
  await submit();
  expect(sentIds()[2]).not.toBe(first);
});

it('does not send an empty report', async () => {
  await type('   ');
  await submit();
  expect(mock.api).not.toHaveBeenCalled();
});
