-- Find lists new people first and people who stopped opening the app last.
-- listed_at is when a member first appeared in Find: their first profile photo.
-- last_opened_at follows session creation and renewal (at most daily).
ALTER TABLE profile ADD COLUMN listed_at INTEGER;
ALTER TABLE profile ADD COLUMN last_opened_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profile ADD COLUMN dormant INTEGER NOT NULL DEFAULT 0 CHECK (dormant IN (0,1));

-- Existing members have no recorded first photo; profile creation is closest.
UPDATE profile SET listed_at=created_at
WHERE EXISTS(SELECT 1 FROM avatar WHERE avatar.user_id=profile.user_id);
-- Better Auth stores ISO text; older rows can hold milliseconds.
UPDATE profile SET last_opened_at=max(created_at,COALESCE((
  SELECT MAX(CASE typeof(updatedAt) WHEN 'text' THEN unixepoch(updatedAt)*1000 ELSE updatedAt END)
  FROM session WHERE userId=profile.user_id),0));

CREATE INDEX profile_newest ON profile(listed_at DESC,discovery_key) WHERE listed_at IS NOT NULL;
CREATE INDEX profile_directory ON profile(dormant,discovery_key) WHERE listed_at IS NOT NULL;
CREATE INDEX profile_last_opened ON profile(last_opened_at) WHERE dormant=0;

CREATE TRIGGER profile_listed AFTER INSERT ON avatar BEGIN
  UPDATE profile SET listed_at=unixepoch()*1000 WHERE user_id=NEW.user_id AND listed_at IS NULL;
END;
-- Sign-in precedes profile creation, so a new profile starts as just opened.
CREATE TRIGGER profile_first_opened AFTER INSERT ON profile BEGIN
  UPDATE profile SET last_opened_at=unixepoch()*1000 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER profile_opened_sign_in AFTER INSERT ON session BEGIN
  UPDATE profile SET last_opened_at=unixepoch()*1000,dormant=0 WHERE user_id=NEW.userId;
END;
CREATE TRIGGER profile_opened_renewal AFTER UPDATE OF updatedAt ON session BEGIN
  UPDATE profile SET last_opened_at=unixepoch()*1000,dormant=0 WHERE user_id=NEW.userId;
END;
