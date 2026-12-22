# Songs

`SongCard` shows an album cover on its own colors. Tapping anywhere on it (cover, title, or background) turns the card over to TIDAL's embedded player, with Close and Open song on the line below; tapping the background turns it back. On phones the background reaches both screen edges without rounded corners. Both sides have the same height, so the feed never shifts.

- **Nothing loads from TIDAL until the card is turned over.** After that, TIDAL's player runs in a sandboxed frame under TIDAL's own policies.
- **Closing removes the frame**, which stops the sound even when TIDAL's play button is stuck. Tapping the album color around the player also closes it. Opening another card closes the first.
- **The card and the player are separate layers making the same turn**, each one CSS transition. The player starts loading on the tap and fades in as soon as it has loaded and the card is halfway round; until then the back is a card in the cover's dark color. Keep the player out of the turning card, and keep scripts out of the turn: an earlier version swapped sides in script halfway and stuttered whenever loading delayed it.
- **Two taps to play.** The first turns the card over; the second is TIDAL's own button, inside a frame we cannot control. Playback is a 30-second preview.
- **Open song** links to TIDAL's page for the track, which also offers other services such as Spotify; devices with the TIDAL app may open it directly.

The player uses TIDAL's square `layout=gridify` option, found in its embed code rather than its documentation, so it could change without notice. TIDAL draws a hairline around its card; the frame is 2px oversized and trimmed to hide it.

TIDAL's design guidelines ask for its logo beside song details and artwork, and for artwork not to be animated. The owner chose the turning card and leaves the logo to the player side; if TIDAL objects, add attribution to `song-line` and skip the animation in `SongCard`.

The app's own screens never name TIDAL, so members who use Spotify or another service don't take song posts as TIDAL-only; the privacy page does name it. TIDAL's player still carries its own logo. Pasted TIDAL song links work in search without being advertised.

`EmptySongCard` is the same card before a song is chosen; New post fills it in place. `SongPicker` is its search dialog: it searches after a 400 ms pause and derives the [colors](../../../shared/song-colors/README.md) from a small cover when a song is chosen.
