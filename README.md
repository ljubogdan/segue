# Segue

An auto DJ and two-deck mixer that runs entirely in your browser. Load your music, press **Automix**, and Segue picks the next track, matches the beats and works the mixer. Grab any control whenever you want to take over.

![Segue mixing two tracks](docs/screenshot.png)

No install, no build step, no account. Your files never leave your computer.

## Run it

Clone the repo and open `index.html` in Chrome or another Chromium-based browser.

```bash
git clone https://github.com/ljubogdan/segue.git
```

Drop in some audio files or import a folder. No music at hand? Click **Add demo tracks**; Segue generates four of them.

## What Automix does

- **Track selection** by tempo, key and energy, without repeating recent tracks. Queued tracks always go first.
- **Beat matching** by tempo, beat, bar and 32-beat phrase.
- **Drops on time**: when a track has a clear drop, it lands as the old track leaves.
- **Three transitions**, chosen to suit the pair:
  - *Blend*: a long mix with a bass swap, when the keys work together.
  - *Filter*: a shorter mix that filters the old track out, when the keys clash.
  - *Echo*: the old track echoes out and the new one comes in on its drop, when the tempos are too far apart. Every fifth blend also becomes an echo.

## What you can do by hand

Three-band EQ, filter, volume and tempo per deck, beat sync, four hot cues, 4/8/16-beat loops, beat jump, nudge and a crossfader.

| Key | Action |
| --- | --- |
| `Q` / `I` | Cue on deck A / B |
| `W` / `O` | Play or pause deck A / B |
| `E` / `P` | Sync deck A / B |
| `M` | Mix into the next track now |
| `Enter` | Load the selected track |

Shift-click a hot cue to clear it. Double-click a knob or fader to reset it.

## Limits

- Segue plays local, DRM-free files your browser can decode: usually MP3, FLAC, M4A, OGG, Opus and WAV. It does not work with streaming services. Spotify, for one, [doesn't allow apps to mix its tracks](https://developer.spotify.com/policy).
- Changing tempo changes pitch, like on a turntable. Automix stays within 8%.
- Beat detection assumes a steady tempo. Live recordings and tracks that change tempo may be mixed without beat matching.
- The library, queue and hot cues are cleared when you close the page.

## Development

Plain JavaScript and Web Audio, no dependencies. `core.js` holds the analysis and mix planning, `app.js` the decks, Automix and interface. Tests need Node 20 or later:

```bash
npm test
```

## License

[MIT](LICENSE)
