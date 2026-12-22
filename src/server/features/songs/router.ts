import { Hono } from 'hono';
import type { Env } from '../../env';
import { memberGate } from '../../auth';
import {
  isArtworkSize,
  searchSongs,
  songArtwork,
  SongError,
  songPreview,
} from './index';

type MemberEnv = { Bindings: Env; Variables: { userId: string } };
export const songs = new Hono<MemberEnv>();
songs.use('*', memberGate(true));
songs.get('/', async (c) => {
  const query = c.req.query('q')?.trim() ?? '';
  if (!query || query.length > 300)
    return c.json({ error: 'Search for a song or artist.' }, 400);
  try {
    return c.json({ songs: await searchSongs(c.env, query) });
  } catch (error) {
    if (error instanceof SongError)
      return c.json({ error: error.message }, error.status);
    throw error;
  }
});

// Covers and previews in search and the composer, before a post exists.
export const songMedia = new Hono<MemberEnv>();
songMedia.use('*', memberGate(true));
songMedia.get('/previews/:trackId', async (c) => {
  try {
    return (
      (await songPreview(
        c.env,
        c.req.param('trackId'),
        c.req.header('Range'),
        c.executionCtx,
      )) ?? c.notFound()
    );
  } catch (error) {
    if (error instanceof SongError)
      return c.json({ error: error.message }, error.status);
    throw error;
  }
});
songMedia.get('/:artworkId', async (c) => {
  const size = c.req.query('size') ?? 'full';
  return (
    (isArtworkSize(size) &&
      (await songArtwork(
        c.env,
        c.req.param('artworkId'),
        size,
        c.executionCtx,
      ))) ||
    c.notFound()
  );
});
