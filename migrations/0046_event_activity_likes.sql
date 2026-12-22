-- Likes on an event's activity. entry_key is the log's own key: 'm:<message>'
-- for a message or cancellation, 'r:<member>' for that member's answer.
CREATE TABLE event_activity_like (
  event_id TEXT NOT NULL REFERENCES event(id),
  entry_key TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES membership(user_id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(event_id,entry_key,user_id)
);
CREATE INDEX event_activity_like_user ON event_activity_like(user_id);

-- A like belongs to what was liked: deleting the message, or changing or
-- removing the answer, removes it.
CREATE TRIGGER event_message_likes_deleted AFTER UPDATE OF deleted_at ON event_message
WHEN NEW.deleted_at IS NOT NULL BEGIN
  DELETE FROM event_activity_like WHERE event_id=NEW.event_id AND entry_key='m:'||NEW.id;
END;
CREATE TRIGGER event_response_likes_changed AFTER UPDATE OF status ON event_response
WHEN NEW.status!=OLD.status BEGIN
  DELETE FROM event_activity_like WHERE event_id=NEW.event_id AND entry_key='r:'||NEW.user_id;
END;
CREATE TRIGGER event_response_likes_deleted AFTER DELETE ON event_response BEGIN
  DELETE FROM event_activity_like WHERE event_id=OLD.event_id AND entry_key='r:'||OLD.user_id;
END;

-- These notify like comment likes and share their kind, so they share its
-- setting and need no table rebuild. The previous Worker resolves that kind
-- through a comment, finds none, and neither shows nor delivers them.
CREATE TRIGGER activity_event_like_insert AFTER INSERT ON event_activity_like BEGIN
  INSERT INTO activity_source(recipient_id,event_key,actor_id,kind,post_id,created_at)
  SELECT m.user_id,'event_message_like:'||m.id||'.'||NEW.user_id,NEW.user_id,'comment_like',NULL,NEW.created_at
  FROM event_message m WHERE substr(NEW.entry_key,1,2)='m:' AND m.id=substr(NEW.entry_key,3)
    AND m.event_id=NEW.event_id AND m.deleted_at IS NULL AND m.user_id!=NEW.user_id;
  INSERT INTO activity_source(recipient_id,event_key,actor_id,kind,post_id,created_at)
  SELECT r.user_id,'event_response_like:'||r.event_id||'.'||r.user_id||'.'||NEW.user_id,NEW.user_id,'comment_like',NULL,NEW.created_at
  FROM event_response r WHERE substr(NEW.entry_key,1,2)='r:' AND r.event_id=NEW.event_id
    AND r.user_id=substr(NEW.entry_key,3) AND r.user_id!=NEW.user_id;
END;
CREATE TRIGGER activity_event_like_delete AFTER DELETE ON event_activity_like BEGIN
  DELETE FROM activity_source WHERE substr(OLD.entry_key,1,2)='m:'
    AND recipient_id=(SELECT user_id FROM event_message WHERE id=substr(OLD.entry_key,3))
    AND event_key='event_message_like:'||substr(OLD.entry_key,3)||'.'||OLD.user_id AND actor_id=OLD.user_id;
  DELETE FROM activity_source WHERE substr(OLD.entry_key,1,2)='r:'
    AND recipient_id=substr(OLD.entry_key,3)
    AND event_key='event_response_like:'||OLD.event_id||'.'||substr(OLD.entry_key,3)||'.'||OLD.user_id AND actor_id=OLD.user_id;
END;

-- A guest's message now also reaches everyone going or maybe going, not only
-- hosts. A host's still reaches everyone who answered, or a blast's audience.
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
    AND (r.status IN ('going','maybe')
      OR EXISTS(SELECT 1 FROM event_host WHERE event_id=NEW.event_id AND user_id=NEW.user_id))
    AND (NEW.audience IS NULL OR instr(','||NEW.audience||',',','||r.status||',')>0)
  ON CONFLICT DO NOTHING;
END;
