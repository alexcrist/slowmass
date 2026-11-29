-- Member bug reports. The client chooses the ID, so a retried submission
-- cannot store or email a report twice. The (user_id, created_at) index
-- serves the rolling daily limit and account-deletion cleanup.
CREATE TABLE bug_report (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  user_agent TEXT NOT NULL DEFAULT '' CHECK (length(user_agent) <= 300),
  created_at INTEGER NOT NULL,
  email_status TEXT CHECK (email_status IN ('sent', 'rejected', 'unknown', 'throttled'))
);
CREATE INDEX bug_report_user_created ON bug_report (user_id, created_at);
