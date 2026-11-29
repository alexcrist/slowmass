# Bug reports

Any active member can send a bug report from Settings (`POST /api/bug-reports`), whether or not they have a profile photo. Each report is stored in `bug_report` and emailed to the operator, meaning the bootstrap root member's current verified address. The email's Reply-To is the reporter's address, so replying answers them directly. It contains the reporter's username, profile name, and email, the report text, their browser's User-Agent (truncated to 300 characters), the time, and the report ID. No other member content or diagnostics are attached.

**Limits.** Report text is trimmed and must be 1–2,000 characters. Each member may store ten reports in any rolling 24 hours; a single statement checks the count and inserts, so concurrent submissions cannot exceed it. Operator mail has its own overall cap of 200 a day in the email module, separate from sign-in and notification budgets.

**Retries.** The client chooses the report ID and keeps it until a send is confirmed. Repeating an ID returns success without storing or emailing again; another member's ID returns 409.

**Failure behavior.** The report is stored before the email is sent, and the email result is recorded in `email_status` (`sent`, `rejected`, `unknown`, `throttled`). The member is told the report was sent even when the email fails, because it was stored. Failed emails are not retried. Find them with `SELECT id, created_at, email_status FROM bug_report WHERE email_status IS NOT 'sent'`. If the root account is deleted, reports are stored with `rejected` and no email.

**Retention.** Reports are kept until the reporter deletes their account; account cleanup then erases them in batches of 100. Backups may hold them until the backups expire.
