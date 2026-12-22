# Song colors

Derives a song post's colors from its album cover: always a light background from the cover's lighter colors, with text from its darker ones. Colors are grouped in OKLCH, and common, colorful groups win. A mostly dark cover therefore still gets a light background from its smaller light areas.

The composer computes them once on the member's device; the server stores only colors `parseSongColors` accepts, which requires six-digit hex, a light background, and WCAG AA contrast for both text colors. A forged request can choose other readable colors for its own post, nothing more. `neutralSongColors` covers browsers that block reading image pixels.
