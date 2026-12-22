# Songs

Finds songs in TIDAL's catalog and serves their album covers. [Posts](../posts/README.md#song-posts) owns song posts themselves. Every route requires an active member with a profile photo.

Search takes a name or a pasted TIDAL song link and makes one catalog request, returning up to ten songs. The app-level catalog token is kept in Worker memory; no member signs in to TIDAL. TIDAL limits bursts: eight simultaneous requests on December 21, 2026 got two 429 responses. Members see a "try again in a few seconds" error. Logs record only the response status, never search text. Without `TIDAL_CLIENT_ID` and `TIDAL_CLIENT_SECRET`, search and publishing return 503 while existing song posts keep working.

Covers are proxied so TIDAL doesn't see who is viewing the feed, and so the content policy needs no outside image host. They are cached for at most one day, in the Workers cache and privately in the browser, and never stored in R2: TIDAL's terms allow temporary caching, not copies. The caller authorizes the viewer first.
