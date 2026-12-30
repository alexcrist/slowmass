# Scaling watchlist

Known costs that are negligible at current usage but grow with it. Each entry says where the cost comes from, how to tell it matters, and the planned fix. Nothing here is scheduled; revisit when usage grows quickly or a measurement crosses the stated signal.

## TIDAL catalog limits

Recorded December 21, 2026, when song posts were built.

**Cause.** Each search pause, song publication, and weekly refresh makes one TIDAL request, all under one app credential. TIDAL returned 429 for two of eight simultaneous requests. The refresh covers four songs per 15 minutes, about 2,700 a week. Posting a song, and its first play each week in each other Cloudflare location, adds one catalog request and about a dozen file requests.

**Signal.** Members report busy searches, `songs.catalog_failed`, `songs.preview_failed`, or `songs.cover_failed` appears in logs, or `SELECT COUNT(*) FROM post_song WHERE track_id!=''` passes 2,000.

**Fix.** Cache search results briefly in the Workers cache, then raise the refresh batch or spread it.

## Find search

Recorded December 30, 2026, when Find began listing new people first.

**Cause.** Fuzzy matching can't use an index, so a search reads members in shuffle order until it fills a page. A search with few or no matches reads every listed member. Browsing is bounded, with one exception: new people the viewer already follows or has requested are read and skipped on the first page.

**Cost.** Measured locally, a search without matches read about one row per member (2,018 at 2,000 members), against about 200 for a browse page. Skipping 300 followed new people made one first page read about 1,100. Each typing pause can search, up to 30 a minute per member.

**Signal.** Listed members pass 5,000, or `/api/people/discover` becomes a leading source of D1 rows read.

**Fix.** For search, add an FTS5 trigram index and accept substring rather than skipped-letter matching. For browsing, shorten the 30-day window if hundreds of people join each month.

## Hidden unread notifications

Recorded October 24, 2026, from the notification audit.

**Cause.** An unread Activity item stays unread after its author is hidden from the recipient: either one blocks the other, or the author's membership is disabled. Activity, the badge, push, and email recheck visibility on every read, so nothing leaks. But the hidden item can never be shown, so it can never be marked read.

**Cost.** The badge count scans the recipient's unread receipts (partial index `activity_unread`) and checks visibility for each; current clients also request the unread key list, a second scan of the same receipts in the same request. Hidden receipts are skipped on every check, which happens on navigation, focus, reconnect, and once a minute while the app is visible. The cost grows with how many hidden unread items a member has accumulated. It is near zero unless someone who interacted heavily is blocked or disabled.

**Signal.** Count hidden unread receipts per recipient:

```sql
SELECT r.recipient_id, COUNT(*) AS hidden
FROM activity_read_state r
WHERE r.is_read=0 AND (
  NOT EXISTS(SELECT 1 FROM membership m WHERE m.user_id=r.actor_id AND m.status='active')
  OR EXISTS(SELECT 1 FROM block b WHERE (b.blocker_id=r.recipient_id AND b.target_id=r.actor_id)
    OR (b.blocker_id=r.actor_id AND b.target_id=r.recipient_id)))
GROUP BY r.recipient_id ORDER BY hidden DESC LIMIT 20;
```

Act when some members have hundreds, or when D1 rows read by the unread-count route climb faster than active members.

**Fix.** Add a migration with two triggers: creating a block marks unread receipts between the two members as read, and disabling a membership marks that member's receipts to others as read. Unblocking or re-enabling would then not restore old items as unread, which is acceptable. Do not touch receipts hidden only because a profile photo is missing; those become visible once the photo is added.

## New-photo alert fan-out

Recorded October 27, 2026, when new-photo alerts shipped.

**Cause.** Publishing a photo writes an activity source, receipt and queued push or email for every accepted follower who opted in, in the publication's transaction. These rows are never read in Activity, so they stay unread until the 15-minute cron deletes them two days later. Meanwhile the badge count seeks them among the member's unread receipts and skips them.

**Cost.** Rows written per publication grow with opted-in followers; badge reads grow with how many photos opted-in members' follows post in two days. Both are near zero while the category is off by default.

**Signal.** Opted-in members and live post alerts:

```sql
SELECT COUNT(*) FROM notification_preference WHERE category='post' AND (push=1 OR email=1);
SELECT COUNT(*) FROM activity_source WHERE kind='post';
```

Act when live post alerts exceed what one cleanup run per 15 minutes removes (1,000), or when publication rows written climb faster than posts.

**Fix.** Mark a post alert's receipt read once its last queued delivery finishes, which also takes it out of the badge's unread seek, and raise the cleanup batch.

Comment-participant activity (migration 0041) writes one source and receipt per eligible prior commenter, capped at the 500 most recent participants per new comment, plus their opted-in delivery rows. The partial participant index avoids deleted history, but selecting distinct participants still reads live comments on that post. Measure comment-insert rows read/written and CPU, and push queue age; sustained large threads need a measured participant-summary or batched fan-out design before raising the cap. Comment likes add one source/receipt per non-self like.

## Feed rereads after scrolling

Recorded November 3, 2026, when the feed and profile grids moved to loading as you scroll.

**Cause.** The client remembers how many feed pages were loaded, never their contents. Returning from a post, or deleting a post from the feed, rereads every loaded page sequentially from a new snapshot so the list stays contiguous and current. Each feed page reads up to one page plus a sentinel per eligible author before hydrating 12 posts.

**Cost.** One feed query per loaded page per return, so rows read grow with scroll depth times follows. Every other list built on `useScrollPages` (profile grids, connections, Activity, events, guests, comments, event activity) rereads the same way, after mutations as well as on return, but each of its pages is a single indexed query and costs far less.

**Signal.** Workers analytics or D1 query insights showing `/api/posts` requests per member session, or feed rows read per request, climbing well above the page count members actually view.

**Fix.** Cap the reread depth, for example by rereading only the last few pages from the remembered cursor before them instead of the whole chain, accepting that earlier rows come from the older snapshot.

## Event message alerts

Recorded December 22, 2026, when guests' messages began reaching everyone going or maybe going (migration 0046).

**Cause.** Each message writes one Activity source, one receipt, and one queued push per device for every host and everyone going or maybe going, up to 500 people. Before, a guest's message reached only hosts. Push leaves ten at a time, after each event mutation and every minute.

**Cost.** Rows written grow with messages times guests. A 50-person event with 100 messages writes about 5,000 sources, plus indexes, receipts and pushes, against the free 100,000 rows a day. One message to 50 devices can take about five minutes to reach the last one.

**Signal.** D1 rows written approaching half the daily allowance, or members reporting late message alerts.

**Fix.** Send more pushes per pass first. Then group an event's messages into one notification per person.

## Event message photos

Recorded November 29, 2026, when photos in event messages shipped (migration 0043).

**Cause.** Each message photo is one image transformation and one stored object (about 100–600 KB at a 1600px long edge), drawn from the same allowances as posts, profile photos, and covers: ten uploads per member per day, 150 per day and 3,500 transformation units per month across everyone, and the 250 MB per-member and global storage budgets. A busy event can spend the shared daily and monthly allowances that ordinary posting needs.

**Cost.** Transformations and stored bytes grow with photos posted at events; photos stay until their message or event is deleted. Media reads revalidate on every view, so each look at an event's activity reauthorizes each visible photo.

**Signal.** Message photos uploaded in the last day and stored in total:

```sql
SELECT COUNT(*) FROM photo_attempt WHERE id LIKE '%:event-message/%' AND created_at>unixepoch()*1000-86400000;
SELECT COUNT(*),COALESCE(SUM(s.bytes),0) FROM event_message m JOIN stored_object s ON s.object_key=m.photo_key WHERE m.deleted_at IS NULL;
```

Act when message photos approach a third of the daily or monthly transformation allowance, or when members hit the upload limit at events.

**Fix.** Give event photos their own per-event daily allowance, measure transformation headroom before raising shared limits, and consider letting the browser cache message photos privately like post photos (their bytes never change) once that is approved.

## Nightly photo backups

Every full snapshot reads one R2 object per distinct published variant and stores an independent encrypted archive in S3. On December 17, 2026, 782 sequential Wrangler downloads produced a 100.7 MB archive in an 18-minute workflow. The scheduled exporter now uses a shared client and bounded concurrency.

Track download time, object count, retries and archive bytes separately from queue and setup time. If full snapshots consistently exceed five minutes or S3 storage approaches the budget alert, review the slowest stage and runner disk headroom. Consider incremental storage only if it preserves independently recoverable snapshots, write-only upload permissions and deletion within the retention window.
