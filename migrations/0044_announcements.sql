-- Occasional updates from slowmass: one-time announcements an operator queues
-- with scripts/ops/announce.mjs. Email only and on by default; each email's
-- unsubscribe link turns the category off. announcement_sent permanently
-- records each member an announcement may have reached, so queueing it again
-- never emails anyone twice.
INSERT INTO notification_category(id,push,email) VALUES('announcement',0,1);
CREATE TABLE announcement_sent (
  announcement TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES membership(user_id),
  sent_at INTEGER NOT NULL,
  PRIMARY KEY(announcement,user_id)
);
CREATE INDEX announcement_sent_user ON announcement_sent(user_id);
