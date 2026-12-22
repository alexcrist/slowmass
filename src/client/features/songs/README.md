# Songs

`SongCard` shows an album cover on its own color at 75% opacity. Tapping the cover, or the play button on the line below, plays or pauses a 30-second preview, and the background deepens from left to right as it plays. Nothing covers the artwork. The line also has the song above its artist, each cut short with an ellipsis when long, and a link icon. On phones the background reaches both screen edges without rounded corners.

- **Listening is private.** Audio comes through [our own server](../../../server/features/songs/README.md), so the music service never sees the listener, and the content policy allows no outside content. Only the link icon leaves the app.
- **Nothing loads until the first tap.** Pausing keeps the place; finishing returns to the start. Leaving the card stops the sound and any download.
- **A spinner replaces the icon after 200 ms of waiting**, before the first sound or if the song stalls; with reduced motion it is three still dots. The pause icon appears only once there is sound. Tapping while it waits cancels.
- **One song plays at a time.** Starting one pauses the one before it.
- **A failure replaces the song's name with a short message.** The next tap starts over with a new request. Events from a discarded player are ignored.
- **Play starts inside the tap**, without waiting for a request first, because iPhones block sound that starts later.

**The link icon** opens TIDAL's page for the track, which also offers other services such as Spotify; devices with the TIDAL app may open it directly. We can’t list those links ourselves: on December 22, 2026 TIDAL’s API marked them internal-only and returned nothing for our credentials.

The app's own screens never name TIDAL, so members who use Spotify or another service don't take song posts as TIDAL-only; the privacy page does name it. Pasted TIDAL song links work in search without being advertised.

`EmptySongCard` is the same card before a song is chosen; New post fills it in place. `SongPicker` is its search dialog: it searches after a 400 ms pause and derives the [colors](../../../shared/song-colors/README.md) from a small cover when a song is chosen.
