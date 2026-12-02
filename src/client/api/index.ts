import { separateReads, sharedRead } from './reads';
import { withDeadline } from './deadline';
import { uploadResponse } from './upload';
import { forget, forgetsScreens } from './memory';

type ApiOptions = RequestInit & {
  timeoutMs?: number;
  onUploadProgress?: (percent: number | null) => void;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Session boundaries discard everything read for the previous session.
function endSession() {
  separateReads();
  prefetched.clear();
  forget();
}

const unauthorizedListeners = new Set<() => void>();
export function onUnauthorized(listener: () => void) {
  endSession();
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
    endSession();
  };
}

// A read started when a finger lands on a link, before the navigation and
// render that would start it. The destination's first identical read takes
// it over once, within a few seconds; anything else lets it lapse.
const PREFETCH_MS = 4000;
const prefetched = new Map<string, Promise<unknown>>();
export function prefetch(path: string) {
  if (prefetched.has(path)) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  const read = request(path, { signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
  // An unused or failed prefetch is never reported; the screen reads again.
  read.catch(() => {});
  prefetched.set(path, read);
  setTimeout(() => {
    if (prefetched.get(path) === read) prefetched.delete(path);
  }, PREFETCH_MS);
}

async function request(path: string, options?: ApiOptions): Promise<unknown> {
  const listeners = [...unauthorizedListeners];
  const { onUploadProgress, ...fetchOptions } = options ?? {};
  delete fetchOptions.timeoutMs;
  const response =
    onUploadProgress &&
    fetchOptions.body instanceof Blob &&
    fetchOptions.method === 'PUT'
      ? await uploadResponse(
          path,
          fetchOptions.body,
          fetchOptions.headers,
          fetchOptions.signal,
          onUploadProgress,
        )
      : await fetch(path, fetchOptions);
  const body: unknown = await response.json().catch(() => null);
  const error =
    body &&
    typeof body === 'object' &&
    'error' in body &&
    typeof body.error === 'string'
      ? body.error
      : 'The request failed. Please try again.';
  if (!response.ok) {
    if (response.status === 401 && !options?.signal?.aborted) {
      // Notify each mounted session once. Late responses from an unsubscribed
      // session cannot invalidate a subsequent sign-in.
      for (const listener of listeners)
        if (unauthorizedListeners.delete(listener)) {
          endSession();
          listener();
        }
    }
    throw new ApiError(error, response.status);
  }
  if (
    onUploadProgress &&
    !(
      body &&
      typeof body === 'object' &&
      (('ok' in body && body.ok === true) ||
        ('state' in body && body.state === 'published'))
    )
  )
    throw new Error(
      'The upload response could not be confirmed. Retry the same photo to check whether it saved.',
    );
  return body;
}

export async function api<T>(path: string, options?: ApiOptions): Promise<T> {
  const method = options?.method?.toUpperCase() ?? 'GET';
  // Only ordinary same-origin reads share work. Custom headers, credentials,
  // cache modes and other fetch options retain their exact transport semantics.
  if (
    method === 'GET' &&
    Object.keys(options ?? {}).every(
      (key) => key === 'method' || key === 'signal',
    )
  ) {
    const early = prefetched.get(path);
    if (early) {
      prefetched.delete(path);
      return (await abortable(early, options?.signal)) as T;
    }
    return (await sharedRead(path, options?.signal, (signal) =>
      request(path, { ...options, signal }),
    )) as T;
  }
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (mutation) {
    separateReads();
    prefetched.clear();
  }
  const controller = options?.timeoutMs ? new AbortController() : null;
  const abort = () => controller?.abort();
  if (options?.signal?.aborted) abort();
  else options?.signal?.addEventListener('abort', abort, { once: true });
  try {
    const pending = request(
      path,
      controller ? { ...options, signal: controller.signal } : options,
    );
    const result = (await (controller && options?.timeoutMs
      ? withDeadline(pending, controller.signal, {
          milliseconds: options.timeoutMs,
          message:
            'The request took too long to confirm. Check your connection, then try again with the same details.',
        })
      : pending)) as T;
    if (mutation && forgetsScreens(method, path)) forget();
    return result;
  } finally {
    controller?.abort();
    options?.signal?.removeEventListener('abort', abort);
    // A read started during the mutation can also predate its commit.
    if (mutation) separateReads();
  }
}
// The caller's cancellation still applies to a read it took over.
function abortable<T>(read: Promise<T>, signal?: AbortSignal | null) {
  if (!signal) return read;
  return new Promise<T>((resolve, reject) => {
    const abort = () =>
      reject(new DOMException('The read was cancelled.', 'AbortError'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    read
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

export function jsonRequest(method: string, data: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}

export { withDeadline } from './deadline';
