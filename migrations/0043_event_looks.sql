-- Event themes, audience-limited update blasts, and photos in event messages.
-- Additive: the previous Worker keeps reading and writing color_theme, writes
-- blasts without an audience (everyone who answered), and never attaches photos.

-- Five themes replace the nine color themes. NULL means read color_theme
-- through the current catalog's replacement map; no rows are rewritten.
ALTER TABLE event ADD COLUMN theme TEXT
  CHECK (theme IN ('original','disco','pool','golden-hour','starlight'));
-- If a rollback Worker edits appearance, its selection takes precedence.
-- The current Worker writes only theme, so its saves never fire this trigger.
CREATE TRIGGER event_legacy_theme_update AFTER UPDATE OF color_theme ON event
WHEN NEW.theme IS NOT NULL
BEGIN
  UPDATE event SET theme=NULL WHERE id=NEW.id;
END;

-- An update blast's audience: the answers it reaches, in canonical order.
-- NULL reaches everyone who answered. Hosts always receive blasts.
ALTER TABLE event_message ADD COLUMN audience TEXT
  CHECK (audience IS NULL OR (blast=1 AND audience IN
    ('going','maybe','declined','going,maybe','going,declined','maybe,declined')));

-- One processed photo per ordinary message. Keys never change, so an
-- attached photo's bytes are fixed for the message's lifetime.
ALTER TABLE event_message ADD COLUMN photo_key TEXT;
ALTER TABLE event_message ADD COLUMN photo_width INTEGER;
ALTER TABLE event_message ADD COLUMN photo_height INTEGER;
CREATE UNIQUE INDEX event_message_photo ON event_message(photo_key) WHERE photo_key IS NOT NULL;

-- A processed photo waiting for its message. Storage reservation already
-- queued the object for cleanup an hour out; attaching removes that entry.
-- Unattached rows are removed in bounded batches after a day.
CREATE TABLE event_photo_upload (
  user_id TEXT NOT NULL REFERENCES membership(user_id),
  id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES event(id),
  object_key TEXT NOT NULL UNIQUE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id)
);
CREATE INDEX event_photo_upload_created ON event_photo_upload(created_at);

-- Deleting a message, by its author, a host or account deletion, queues its
-- photo for removal. So does deleting the event.
CREATE TRIGGER event_message_photo_cleanup AFTER UPDATE OF deleted_at ON event_message
WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND NEW.photo_key IS NOT NULL
BEGIN
  INSERT INTO photo_cleanup(object_key,not_before) VALUES(NEW.photo_key,unixepoch()*1000)
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER event_deleted_photo_cleanup AFTER UPDATE OF state ON event
WHEN NEW.state='deleted' AND OLD.state!='deleted'
BEGIN
  INSERT INTO photo_cleanup(object_key,not_before)
  SELECT photo_key,unixepoch()*1000 FROM event_message
  WHERE event_id=NEW.id AND photo_key IS NOT NULL AND deleted_at IS NULL
  ON CONFLICT DO NOTHING;
END;

-- Host messages reach everyone who answered; an update blast with an
-- audience reaches only those answers. Hosts always hear every message.
DROP TRIGGER activity_event_message_insert;
CREATE TRIGGER activity_event_message_insert AFTER INSERT ON event_message
WHEN NEW.deleted_at IS NULL BEGIN
  INSERT INTO activity_source(recipient_id,event_key,actor_id,kind,post_id,created_at)
  SELECT h.user_id,'event_message:'||NEW.id,NEW.user_id,'event_message',NULL,NEW.created_at
  FROM event_host h WHERE h.event_id=NEW.event_id AND h.user_id!=NEW.user_id
  ON CONFLICT DO NOTHING;
  INSERT INTO activity_source(recipient_id,event_key,actor_id,kind,post_id,created_at)
  SELECT r.user_id,'event_message:'||NEW.id,NEW.user_id,'event_message',NULL,NEW.created_at
  FROM event_response r WHERE r.event_id=NEW.event_id AND r.user_id!=NEW.user_id
    AND EXISTS(SELECT 1 FROM event_host WHERE event_id=NEW.event_id AND user_id=NEW.user_id)
    AND (NEW.audience IS NULL OR instr(','||NEW.audience||',',','||r.status||',')>0)
  ON CONFLICT DO NOTHING;
END;
