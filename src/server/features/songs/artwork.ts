import type { Env } from '../../env';

// Covers are cached for a day at most, here and in the browser. The service's
// terms allow temporary caching but not keeping a copy, so none goes to R2.
const DAY_SECONDS = 24 * 60 * 60;
const pixels = { thumb: 160, grid: 640, full: 1080 } as const;
export type ArtworkSize = keyof typeof pixels;
export const isArtworkSize = (value: string): value is ArtworkSize =>
  Object.hasOwn(pixels, value);

function coverResponse(source: Response, cacheControl: string) {
  const size = source.headers.get('Content-Length');
  return new Response(source.body, {
    headers: {
      'Content-Type': 'image/jpeg',
      ...(size ? { 'Content-Length': size } : {}),
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// Call only after authorizing the viewer. Serving covers from our own origin
// keeps the service from seeing who is viewing until they open its player.
export async function songArtwork(
  env: Pick<Env, 'APP_ORIGIN'>,
  artworkId: string,
  size: ArtworkSize,
  context: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response | null> {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(artworkId))
    return null;
  const browser = `private, max-age=${DAY_SECONDS}`;
  const key = new Request(
    new URL(`/media/_songs/${artworkId}/${size}`, env.APP_ORIGIN),
  );
  const cache = await caches.open('slowmass-song-covers-v1').catch(() => null);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return coverResponse(hit, browser);
  const edge = pixels[size];
  const source = await fetch(
    `https://resources.tidal.com/images/${artworkId.replaceAll('-', '/')}/${edge}x${edge}.jpg`,
    { redirect: 'manual', signal: AbortSignal.timeout(8000) },
  ).catch(() => null);
  if (
    !source?.ok ||
    !source.headers.get('Content-Type')?.startsWith('image/jpeg')
  ) {
    await source?.body?.cancel();
    console.warn(
      JSON.stringify({ event: 'songs.cover_failed', status: source?.status }),
    );
    return null;
  }
  const response = coverResponse(source, browser);
  if (cache) {
    const stored = coverResponse(response.clone(), `max-age=${DAY_SECONDS}`);
    context.waitUntil(cache.put(key, stored).catch(() => {}));
  }
  return response;
}
