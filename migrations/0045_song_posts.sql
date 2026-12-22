-- A song post is an ordinary post whose picture is a streaming service's album
-- cover. Its post.object_key is 'song/<post id>', which satisfies the published
-- checks but never names a stored photo: covers are fetched and briefly cached.
CREATE TABLE post_song (
  post_id TEXT PRIMARY KEY REFERENCES post(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profile(user_id),
  track_id TEXT NOT NULL CHECK(length(track_id)<=20),
  title TEXT NOT NULL CHECK(length(title)<=300),
  artist TEXT NOT NULL CHECK(length(artist)<=300),
  artwork_id TEXT NOT NULL CHECK(length(artwork_id)<=36),
  background TEXT NOT NULL CHECK(length(background)=7),
  ink TEXT NOT NULL CHECK(length(ink)=7),
  muted TEXT NOT NULL CHECK(length(muted)=7),
  created_at INTEGER NOT NULL,
  refreshed_at INTEGER NOT NULL
);
CREATE INDEX post_song_daily ON post_song(user_id,created_at);
CREATE INDEX post_song_refresh ON post_song(refreshed_at) WHERE track_id!='';

-- Deleting a post or account erases the song. The empty row still counts
-- toward the daily limit.
CREATE TRIGGER post_song_delete AFTER UPDATE OF state ON post
WHEN NEW.state='deleted' BEGIN
  UPDATE post_song SET track_id='',title='',artist='',artwork_id='' WHERE post_id=NEW.id;
END;
