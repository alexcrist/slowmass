// Old encrypted backups predate additional photo sizes and events.
export function requiredPhotoKeys(db) {
  const thumbnails = db
    .prepare('PRAGMA table_info(post)')
    .all()
    .some((column) => column.name === 'thumbnail_key');
  const largeAvatars = db
    .prepare('PRAGMA table_info(avatar)')
    .all()
    .some((column) => column.name === 'large_key');
  const events = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='event'")
    .get();
  const messagePhotos =
    events &&
    db
      .prepare('PRAGMA table_info(event_message)')
      .all()
      .some((column) => column.name === 'photo_key');
  return db
    .prepare(
      // Song posts show an album cover that is never stored.
      "SELECT object_key FROM post WHERE state='published' AND object_key NOT LIKE 'song/%' UNION SELECT object_key FROM avatar" +
        (thumbnails
          ? " UNION SELECT thumbnail_key AS object_key FROM post WHERE state='published' AND thumbnail_key IS NOT NULL"
          : '') +
        (largeAvatars
          ? ' UNION SELECT large_key AS object_key FROM avatar WHERE large_key IS NOT NULL'
          : '') +
        (events
          ? " UNION SELECT object_key FROM event WHERE state='published' UNION SELECT thumbnail_key AS object_key FROM event WHERE state='published'"
          : '') +
        (messagePhotos
          ? " UNION SELECT m.photo_key AS object_key FROM event_message m JOIN event e ON e.id=m.event_id WHERE e.state='published' AND m.deleted_at IS NULL AND m.photo_key IS NOT NULL"
          : ''),
    )
    .all();
}
