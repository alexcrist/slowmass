import type { Env } from '../../env';
import { findPreview, SongError } from './tidal';

// Everyone tends to play the same new songs, so a preview is kept for up to a
// week in the Workers cache. Nothing is stored permanently.
const DAY_SECONDS = 24 * 60 * 60;
const CACHE_SECONDS = 7 * DAY_SECONDS;
const TIMEOUT_MS = 8000;
const MAX_PARTS = 20;
const MAX_BYTES = 2 * 1024 * 1024;

const failed = (step: string, status?: number) => {
  console.error(
    JSON.stringify({ event: 'songs.preview_failed', step, status }),
  );
  return new SongError('This song can’t be played right now.', 502);
};
// Addresses come from the service's responses, so only its own hosts are read.
function serviceUrl(value: string, base?: string) {
  const url = URL.canParse(value, base) ? new URL(value, base) : null;
  if (url?.protocol !== 'https:' || !url.hostname.endsWith('.tidal.com'))
    throw failed('address');
  return url.href;
}
async function read(url: string, step: string) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    throw failed(step, response?.status);
  }
  return response;
}
const lines = (playlist: string) =>
  playlist
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

// The service sends a playlist of short pieces. Joined in order after their
// header they are one ordinary audio file, which every browser can play.
async function download(manifest: string) {
  const main = serviceUrl(manifest);
  const [variant] = lines(await (await read(main, 'playlist')).text());
  if (!variant) throw failed('playlist');
  const media = serviceUrl(variant, main);
  const playlist = await (await read(media, 'playlist')).text();
  const header = playlist.match(/#EXT-X-MAP:URI="([^"]+)"/)?.[1];
  const parts = lines(playlist);
  if (
    !header ||
    !parts.length ||
    parts.length > MAX_PARTS ||
    playlist.includes('#EXT-X-KEY')
  )
    throw failed('playlist');
  const pieces = await Promise.all(
    [header, ...parts].map(async (part) => {
      const response = await read(serviceUrl(part, media), 'audio');
      return response.arrayBuffer().catch(() => {
        throw failed('audio');
      });
    }),
  );
  const size = pieces.reduce((total, piece) => total + piece.byteLength, 0);
  if (size > MAX_BYTES) throw failed('size');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(new Uint8Array(piece), offset);
    offset += piece.byteLength;
  }
  return bytes;
}

// iPhones ask for audio in byte ranges and refuse servers that ignore them.
function audioResponse(bytes: Uint8Array<ArrayBuffer>, range?: string) {
  const headers = {
    'Content-Type': 'audio/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': `private, max-age=${DAY_SECONDS}`,
    'X-Content-Type-Options': 'nosniff',
  };
  const size = bytes.byteLength;
  const [, from, to] = range?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  // Anything but one simple range gets the whole file, as HTTP allows.
  if (!from && !to)
    return new Response(bytes, {
      headers: { ...headers, 'Content-Length': String(size) },
    });
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (start > end)
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}` },
    });
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
    },
  });
}

// Call only after authorizing the listener. Playing from our own origin means
// the service never sees who is listening.
export async function songPreview(
  env: Pick<Env, 'APP_ORIGIN' | 'TIDAL_CLIENT_ID' | 'TIDAL_CLIENT_SECRET'>,
  trackId: string,
  range: string | undefined,
  context: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response | null> {
  if (!/^\d{1,20}$/.test(trackId)) return null;
  const key = new Request(
    new URL(`/media/_songs/previews/${trackId}`, env.APP_ORIGIN),
  );
  const cache = await caches
    .open('slowmass-song-previews-v1')
    .catch(() => null);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return audioResponse(new Uint8Array(await hit.arrayBuffer()), range);
  const manifest = await findPreview(env, trackId);
  if (!manifest) return null;
  const bytes = await download(manifest);
  if (cache)
    context.waitUntil(
      cache
        .put(
          key,
          new Response(bytes, {
            headers: {
              'Content-Type': 'audio/mp4',
              'Cache-Control': `max-age=${CACHE_SECONDS}`,
            },
          }),
        )
        .catch(() => {}),
    );
  return audioResponse(bytes, range);
}

// Fetches a newly posted song in the background, so its first listener rarely
// waits. A failure is already logged and only means that listener fetches it.
export function primePreview(
  env: Parameters<typeof songPreview>[0],
  trackId: string,
  context: Pick<ExecutionContext, 'waitUntil'>,
) {
  context.waitUntil(
    songPreview(env, trackId, undefined, context).catch(() => {}),
  );
}
