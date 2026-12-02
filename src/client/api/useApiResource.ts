import { useEffect, useRef, useState } from 'react';
import { api } from './index';
import { forget, remember, remembered } from './memory';

// `remember` opts a read-only screen into showing what this session last read
// at the same URL while its fresh read runs. Screens that seed edit forms
// from the data must not opt in.
export function useApiResource<T>(
  path: string,
  initialData?: T,
  options?: { remember?: boolean },
) {
  const memoryKey = options?.remember ? `read:${path}` : null;
  // A fresh object identifies each read, including retries of the same URL.
  const [request, setRequest] = useState(() => ({ path, preserveData: false }));
  // A freshly authorized response from an earlier operation can seed this
  // mount. Only that exact request skips GET; retries and path changes recheck.
  const initial = useRef({ request, data: initialData });
  const [result, setResult] = useState<{
    request: typeof request;
    data: T | null;
    error: string;
  } | null>(() =>
    initialData === undefined
      ? null
      : { request, data: initialData, error: '' },
  );
  if (request.path !== path) setRequest({ path, preserveData: false });

  useEffect(() => {
    if (
      request === initial.current.request &&
      initial.current.data !== undefined
    )
      return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({
        request,
        data: null,
        error: 'This page took too long to load. Please try again.',
      });
    }, 15_000);
    api<T>(request.path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ request, data, error: '' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            request,
            data: null,
            error:
              error instanceof Error
                ? error.message
                : 'Could not load this page. Please try again.',
          });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [request]);

  const current =
    request.path === path &&
    (result?.request === request ||
      (request.preserveData && result?.request.path === path))
      ? result
      : null;
  const loading = request.path !== path || result?.request !== request;
  // Keep the latest confirmed result; a failed read forgets it, so a screen
  // that is gone or no longer authorized never reappears from memory.
  useEffect(() => {
    if (!memoryKey || !result || result.request.path !== path) return;
    if (result.error) forget(memoryKey);
    else if (result.data !== null) remember(memoryKey, result.data);
  }, [memoryKey, path, result]);
  return {
    // While loading with nothing current, show what this session last read.
    data: current
      ? current.data
      : memoryKey && loading
        ? (remembered<T>(memoryKey) ?? null)
        : null,
    error: loading ? '' : (current?.error ?? ''),
    loading,
    reload: () => setRequest({ path, preserveData: false }),
    refresh: (update?: (data: T) => T) => {
      // Apply only a confirmed mutation to this read's data. The new GET still
      // owns authorization, pagination, and any concurrent changes.
      if (update)
        setResult((current) =>
          current &&
          current.data !== null &&
          (current.request === request ||
            (request.preserveData && current.request.path === path))
            ? { ...current, data: update(current.data) }
            : current,
        );
      setRequest({ path, preserveData: true });
    },
  };
}
