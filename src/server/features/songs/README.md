# Songs

Finds songs in TIDAL's catalog and serves their album covers and 30-second previews. [Posts](../posts/README.md#song-posts) owns song posts themselves. Every route requires an active member with a profile photo.

Search takes a name or a pasted TIDAL song link and makes one catalog request, returning up to ten songs. The app-level catalog token is kept in Worker memory; no member signs in to TIDAL. TIDAL limits bursts: eight simultaneous requests on December 21, 2026 got two 429 responses. Members see a "try again in a few seconds" error. Logs record only the response status, never search text. Without `TIDAL_CLIENT_ID` and `TIDAL_CLIENT_SECRET`, search and publishing return 503 while existing song posts keep working.

Covers are proxied so TIDAL doesn't see who is viewing the feed, and so the content policy needs no outside image host. They are cached for at most one day, in the Workers cache and privately in the browser, and never stored in R2: TIDAL's terms allow temporary caching, not copies. The caller authorizes the viewer first.

## Previews

Previews are proxied so TIDAL never sees who is listening. On a miss, one catalog request returns a playlist address; the Worker reads two playlists and about nine short pieces, and joins them into one ordinary MP4 audio file of about 360 KB. That is roughly 13 outside requests, within the free plan's 50. Only TIDAL's own HTTPS hosts are read, with limits on pieces and bytes, and protected audio is refused.

The joined file stays in the Workers cache for up to a week and privately in the browser for a day, never in R2. Posting a song fetches it in the background, so its first listener rarely waits. The Workers cache is separate in each Cloudflare location and may drop files early, so each location fetches a song at least once, and simultaneous first plays can each fetch it. Post previews check the viewer's access before anything else on every request; the cache is shared by all posts of the same song. Byte ranges are supported because iPhones require them.

TIDAL's developer terms limit playback to its own player and require its logo. The owner accepted that risk on December 22, 2026: Slowmass is non-commercial and private to friends. If TIDAL revokes the credentials, search, new song posts, and uncached previews stop, while existing posts keep their covers and links.
