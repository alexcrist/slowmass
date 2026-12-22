import type { Env } from '../../env';
import { findSong, SongError } from '../songs';
import { parseSongColors, type SongColors } from '../../../shared/song-colors';
import { parseDraft } from './index';

const DAY_MS = 24 * 60 * 60 * 1000;
const SONGS_PER_DAY = 10;
export type SongDraft = {
  id: string;
  caption: string;
  trackId: string;
  colors: SongColors;
};
export function parseSongDraft(value: unknown): SongDraft | null {
  if (!value || typeof value !== 'object') return null;
  const { id, caption, trackId, colors } = value as Record<string, unknown>;
  const draft = parseDraft({ id, caption, altText: '' });
  const valid = parseSongColors(colors);
  return draft &&
    valid &&
    typeof trackId === 'string' &&
    /^\d{1,20}$/.test(trackId)
    ? { id: draft.id, caption: draft.caption, trackId, colors: valid }
    : null;
}
async function savedState(db: D1Database, actor: string, draft: SongDraft) {
  const row = await db
    .prepare(
      `SELECT p.user_id,p.caption,p.state,s.track_id FROM post p
       LEFT JOIN post_song s ON s.post_id=p.id WHERE p.id=?`,
    )
    .bind(draft.id)
    .first<{
      user_id: string;
      caption: string;
      state: string;
      track_id: string | null;
    }>();
  if (!row) return null;
  return row.user_id === actor &&
    row.state === 'published' &&
    row.track_id === draft.trackId &&
    row.caption === draft.caption
    ? 'published'
    : 'conflict';
}
// Publishes in one transaction, so there is never a half-made song post. The
// client's ID makes retries return the first result instead of posting twice.
export async function publishSong(env: Env, actor: string, draft: SongDraft) {
  const prior = await savedState(env.DB, actor, draft);
  if (prior) return prior;
  const song = await findSong(env, draft.trackId);
  if (!song) return 'missing';
  const now = Date.now();
  const key = `song/${draft.id}`;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO post(id,user_id,caption,alt_text,created_at,state,object_key,width,height)
       SELECT ?,user_id,?,'',?,'pending',?,1080,1080 FROM membership
       WHERE user_id=? AND status='active'
         AND (SELECT COUNT(*) FROM post_song WHERE user_id=? AND created_at>=?)<?
       ON CONFLICT DO NOTHING`,
    ).bind(
      draft.id,
      draft.caption,
      now,
      key,
      actor,
      actor,
      now - DAY_MS,
      SONGS_PER_DAY,
    ),
    env.DB.prepare(
      `INSERT INTO post_song(post_id,user_id,track_id,title,artist,artwork_id,background,ink,muted,created_at,refreshed_at)
       SELECT id,user_id,?,?,?,?,?,?,?,?,? FROM post
       WHERE id=? AND user_id=? AND object_key=? AND state='pending' ON CONFLICT DO NOTHING`,
    ).bind(
      song.trackId,
      song.title,
      song.artist,
      song.artworkId,
      draft.colors.background,
      draft.colors.ink,
      draft.colors.muted,
      now,
      now,
      draft.id,
      actor,
      key,
    ),
    // Publishing is a state change, as for photos: it sends new-post alerts.
    env.DB.prepare(
      `UPDATE post SET state='published',published_at=MAX(?,COALESCE((SELECT MAX(published_at)+1 FROM post),0))
       WHERE id=? AND user_id=? AND object_key=? AND state='pending'`,
    ).bind(now, draft.id, actor, key),
  ]);
  return (await savedState(env.DB, actor, draft)) ?? 'limited';
}

// Song details are a cached copy: each is looked up again weekly, a few per
// scheduled pass. A song the service removed keeps its last known details.
export async function refreshSongs(env: Env) {
  if (!env.TIDAL_CLIENT_ID || !env.TIDAL_CLIENT_SECRET) return;
  const due = await env.DB.prepare(
    "SELECT post_id,track_id FROM post_song WHERE track_id!='' AND refreshed_at<? ORDER BY refreshed_at LIMIT 4",
  )
    .bind(Date.now() - 7 * DAY_MS)
    .all<{ post_id: string; track_id: string }>();
  for (const row of due.results) {
    try {
      const song = await findSong(env, row.track_id);
      await env.DB.prepare(
        `UPDATE post_song SET title=COALESCE(?,title),artist=COALESCE(?,artist),artwork_id=COALESCE(?,artwork_id),refreshed_at=?
         WHERE post_id=? AND track_id=?`,
      )
        .bind(
          song?.title ?? null,
          song?.artist ?? null,
          song?.artworkId ?? null,
          Date.now(),
          row.post_id,
          row.track_id,
        )
        .run();
    } catch (error) {
      // The service is unavailable or limiting us; the next pass continues.
      if (error instanceof SongError) return;
      throw error;
    }
  }
}
