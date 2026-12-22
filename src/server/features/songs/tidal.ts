import type { Env } from '../../env';

export type Song = {
  trackId: string;
  title: string;
  artist: string;
  // The cover's resource UUID; its URL and sizes are derived from it.
  artworkId: string;
};
export class SongError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 429 | 502 | 503,
  ) {
    super(message);
    this.name = 'SongError';
  }
}
type Credentials = Pick<Env, 'TIDAL_CLIENT_ID' | 'TIDAL_CLIENT_SECRET'>;
type Resource = {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships: Record<string, unknown>;
};
const TIMEOUT_MS = 8000;
const unavailable = () =>
  new SongError('Songs are unavailable right now. Try again shortly.', 502);

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
function resource(value: unknown): Resource | null {
  const { id, type, attributes, relationships } = record(value);
  return typeof id === 'string' && typeof type === 'string'
    ? {
        id,
        type,
        attributes: record(attributes),
        relationships: record(relationships),
      }
    : null;
}
const resources = (value: unknown) =>
  (Array.isArray(value) ? value : [])
    .map(resource)
    .filter((item) => item !== null);
function related(item: Resource | undefined, name: string) {
  const data = record(item?.relationships[name]).data;
  return (Array.isArray(data) ? data : [])
    .map((link) => record(link).id)
    .filter((id) => typeof id === 'string');
}

// Reads one track out of a response's included artists, albums, and artworks.
function songFrom(track: Resource, included: Resource[]): Song | null {
  const find = (type: string, id: string | undefined) =>
    included.find((item) => item.type === type && item.id === id);
  const { title, version } = track.attributes;
  const artist = related(track, 'artists')
    .map((id) => find('artists', id)?.attributes.name)
    .filter((name) => typeof name === 'string')
    .join(', ');
  const album = find('albums', related(track, 'albums')[0]);
  const artwork = find('artworks', related(album, 'coverArt')[0]);
  const files = artwork?.attributes.files;
  const href = Array.isArray(files) ? record(files[0]).href : null;
  const path =
    typeof href === 'string'
      ? href.match(
          /^https:\/\/resources\.tidal\.com\/images\/([0-9a-f]{8})\/([0-9a-f]{4})\/([0-9a-f]{4})\/([0-9a-f]{4})\/([0-9a-f]{12})\//,
        )
      : null;
  if (
    !/^\d{1,20}$/.test(track.id) ||
    typeof title !== 'string' ||
    !title ||
    !artist ||
    !path
  )
    return null;
  return {
    trackId: track.id,
    title: (typeof version === 'string' && version
      ? `${title} (${version})`
      : title
    ).slice(0, 300),
    artist: artist.slice(0, 300),
    artworkId: path.slice(1).join('-'),
  };
}

// App-level catalog token, not a member's. It lives only in Worker memory.
let token: { clientId: string; value: string; expiresAt: number } | null = null;
async function accessToken(env: Credentials) {
  const { TIDAL_CLIENT_ID: id, TIDAL_CLIENT_SECRET: secret } = env;
  if (!id || !secret) throw new SongError('Songs are not available yet.', 503);
  if (token?.clientId === id && token.expiresAt > Date.now())
    return token.value;
  const response = await fetch('https://auth.tidal.com/v1/oauth2/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}` },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  const body = record(await response?.json().catch(() => null));
  if (
    !response?.ok ||
    typeof body.access_token !== 'string' ||
    typeof body.expires_in !== 'number'
  ) {
    console.error(
      JSON.stringify({ event: 'songs.token_failed', status: response?.status }),
    );
    throw unavailable();
  }
  token = {
    clientId: id,
    value: body.access_token,
    expiresAt: Date.now() + (body.expires_in - 300) * 1000,
  };
  return token.value;
}

async function catalog(env: Credentials, path: string) {
  const response = await fetch(`https://openapi.tidal.com/v2${path}`, {
    headers: {
      Authorization: `Bearer ${await accessToken(env)}`,
      Accept: 'application/vnd.api+json',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  // An impossible track number is a 400 rather than a 404.
  if (response?.status === 404 || response?.status === 400) return null;
  if (response?.status === 429)
    throw new SongError(
      'Song search is busy. Try again in a few seconds.',
      429,
    );
  // A revoked token is replaced on the next request.
  if (response?.status === 401) token = null;
  const body = response?.ok ? await response.json().catch(() => null) : null;
  if (!body) {
    // Never log the path: it can contain what a member searched for.
    console.error(
      JSON.stringify({
        event: 'songs.catalog_failed',
        status: response?.status,
      }),
    );
    throw unavailable();
  }
  return record(body);
}

export async function findSong(
  env: Credentials,
  trackId: string,
): Promise<Song | null> {
  const body = await catalog(
    env,
    `/tracks/${encodeURIComponent(trackId)}?countryCode=US&include=artists,albums.coverArt`,
  );
  const track = resource(body?.data);
  return track && songFrom(track, resources(body?.included));
}

// The address of a 30-second preview's playlist, in the smallest format (about
// 360 KB). Null when the song has no unprotected preview.
export async function findPreview(
  env: Credentials,
  trackId: string,
): Promise<string | null> {
  const parameters = new URLSearchParams({
    manifestType: 'HLS',
    formats: 'HEAACV1',
    uriScheme: 'HTTPS',
    usage: 'PLAYBACK',
    adaptive: 'false',
  });
  const body = await catalog(
    env,
    `/trackManifests/${encodeURIComponent(trackId)}?${parameters}`,
  );
  const { uri, trackPresentation, drmData } =
    resource(body?.data)?.attributes ?? {};
  return typeof uri === 'string' && trackPresentation === 'PREVIEW' && !drmData
    ? uri
    : null;
}

const RESULTS = 10;
export async function searchSongs(
  env: Credentials,
  query: string,
): Promise<Song[]> {
  if (/https?:\/\//i.test(query)) {
    const link = query.match(
      /\btidal\.com\/(?:browse\/)?(?:album\/\d+\/)?track\/(\d{1,20})(?!\d)/i,
    );
    if (!link)
      throw new SongError(
        'That link can’t be used here. Search by song or artist instead.',
        400,
      );
    const song = await findSong(env, link[1]);
    return song ? [song] : [];
  }
  const parameters = new URLSearchParams({
    countryCode: 'US',
    'filter[query]': query,
    include: 'tracks,tracks.artists,tracks.albums.coverArt',
  });
  const body = await catalog(env, `/searchResults?${parameters}`);
  const included = resources(body?.included);
  // Results keep the service's order, which `included` does not.
  return related(resources(body?.data)[0], 'tracks')
    .map((id) =>
      included.find((item) => item.type === 'tracks' && item.id === id),
    )
    .map((track) => track && songFrom(track, included))
    .filter((song) => song !== null && song !== undefined)
    .slice(0, RESULTS);
}
