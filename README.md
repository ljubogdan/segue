# Mixbandit

An auto DJ and two-deck mixer that runs entirely in your browser. Load your music, press **Automix**, and Mixbandit picks the next track, matches the beats and works the mixer. Grab any control whenever you want to take over.

![Mixbandit mixing two tracks](docs/screenshot.png)

No install, no build step, no account. Your files never leave your computer.

## Run it

Clone the repo and open `index.html` in Chrome or another Chromium-based browser.

```bash
git clone https://github.com/ljubogdan/mixbandit.git
```

Drop in some audio files or import a folder. No music at hand? Click **Add demo tracks**; Mixbandit generates four of them.

## What Automix does

- **Track selection** by tempo, key and energy, without repeating recent tracks. Queued tracks always go first. The *Journey* setting builds up, peaks and breathes over a run of tracks; *Chill*, *Groove* and *Peak* hold one level.
- **Beat matching** by tempo, beat, bar and 32-beat phrase.
- **Drops on time**: when a track has a clear drop, it lands as the old track leaves.
- **No dead weight**: talking, film scenes and long ambient intros are skipped, at both ends of a track. *Start at* decides whether the next track comes in at its beginning, its first beat or its best part.
- **Its own sense of time**: a track stays while it burns and leaves where the energy falls, not after a fixed number of seconds. The top bar says what comes next, when and why.
- **Nearly sixty transitions**, chosen by tempo, key and energy, with a long memory so they keep changing. The faders never carry a mix; bass, voices, filters, rhythm and drops do. The whole book is in `moves.js`:
  - *Classics*: long blend, filter sweep, double drop, echo out, reverb wash.
  - *Gentle*: part by part, long ride, bassline first, voice first, trading voices, opening filter, underwater, tunnel, reverb swell, echo throws.
  - *Tension*: swap on the drop, no bass then drop, both up then drop, breakdown then drop, filter to the drop.
  - *Rhythm*: pumping, gated entrance and exit, wobble, crush, flanger, drums on top, beat chop.
  - *The band steps forward*: live bass and drums, hand drum break, piano break, guitar groove, strings, bass run-up.
  - *Its words over the new beat*: a few words are lifted out of the old song and repeated over the new groove.
  - *Drum bridge*: drums carry the floor from one tempo to another.
  - *Cuts*: backspin, brake, scratch, chirp, reverse, slam, snare roll, a beat of silence, dub echo and more.

- **A band that listens**: bass, hand drums, guitar, piano and strings, all made in code. Mixbandit hears the chord on every beat and how the track is tuned, so the players follow the song. They accompany a mix, take short solos where nobody sings, answer the singer between lines, and play the drum pattern that suits the groove. Where the chords aren't clear, they leave the melody alone. *Style* and *Band* set how much of it you hear.
- **No holes, no shouting matches**: every mix is rehearsed in advance, beat by beat. Where a recipe would empty the floor it is played with a lighter hand, where both songs go quiet the band carries on, and where both sing one steps back. The old song sinks a step at a time, measured in decibels as the ear hears it, and is still there through the change. Cuts wait for the end of a line and land on a strong part.
- **Smooth joints**: the two grooves are compared and locked accent to accent, keys are matched by moving a track by a semitone, tempos meet half way before the mix, voices trade places instead of singing over each other, loudness is evened out, and live drummers are followed beat by beat.

## Tell the DJ what you like

- **Three modes**: *Listen* plays full songs with soft transitions and no band, *Party* goes for the best parts, *Show* adds more tricks and more band. *DJ settings* has every detail.
- **Mix in and Mix out flags**: drag them on a deck's overview, and Automix comes in and leaves exactly there. Double-click gives a flag back to the DJ.
- **Choose the moves**: switch off drops, effects, cuts, the band or borrowed words, set the longest transition, or keep every song at its own tempo.
- **Not this one** picks another song. **Like**, **Dislike** and **Never these two** appear after each mix; once there are enough votes, and only if they help, Mixbandit follows your taste.

## What you can do by hand

- **Mixer**: three-band EQ, filter, volume and crossfader.
- **Decks**: tempo with key lock, beat sync, loops, beat jump and nudge.
- **Pads**, in six modes:
  - *Cues*: eight hot cues that land on the beat.
  - *FX*: hold for echo, reverb, flanger, gate or loop rolls. After a roll the track carries on where it would have been.
  - *Vinyl*: scratch, chirp, backspin, brake, reverse, stutter, crush and wobble. The track keeps its place underneath.
  - *Band*: play the drums, risers, air horn and siren yourself.
  - *Players*: hold a pad and a bass, guitar, piano, strings or hand drums play along with the song.
  - *Grid*: fix a wrong beat grid by halving, doubling, tapping or shifting it.
- **Headphones**: listen to a deck before you bring it in, through a second audio output or a split cable.
- **Record** the mix to a file, and save the tracklist from History.

Your library, analysis, hot cues and grid fixes are kept between sessions. After a restart, Chrome may ask for access to your music again: click **Reconnect music**. **Refresh folders** picks up new files without analyzing the rest again, and **Clear collection** empties the list without touching your files.

| Key | Action |
| --- | --- |
| `Q` / `I` | Cue on deck A / B |
| `W` / `O` | Play or pause deck A / B |
| `E` / `P` | Sync deck A / B |
| `M` | Mix into the next track now |
| `1`–`4` / `7`–`0` | First four pads on deck A / B |
| `Enter` | Load the selected track |
| `Delete` | Remove the selected track from the library |

Shift-click a hot cue to clear it. Double-click a knob or fader to reset it.

## Limits

- Mixbandit plays local, DRM-free files your browser can decode: MP3, FLAC, M4A (AAC and Apple Lossless), OGG, Opus and WAV. Copy-protected files, such as old iTunes purchases or streaming downloads, don't work. It does not work with streaming services. Spotify, for one, [doesn't allow apps to mix its tracks](https://developer.spotify.com/policy).
- Automix changes tempo by up to 8%. Beyond that it echoes out instead.
- Beat detection can land on the wrong beat, most often in half-time trap. The Grid pads fix that, and the listening models make it rarer.
- Beat detection assumes a steady tempo. Live recordings and tracks that change tempo may be mixed without beat matching.
- Tracks over 45 minutes don't fit on a deck.
- Recordings are WebM files with Opus audio.

## Development

Plain JavaScript and Web Audio, no dependencies. `core.js` holds the analysis and mix planning, `player.js` the time-stretching audio engine, `media.js` tags and storage, `alac.js` the Apple Lossless decoder, `ear.js` hears the chords and the singing, `brain.js` makes the DJ's decisions, `band.js` the added instruments, `voice.js` the voice extraction, `listen.js`, `beatnet.js` and `voicenet.js` the optional listening models, and `app.js` the decks, Automix and interface. Tests need Node 20 or later:

```bash
npm test
```

`node tools/audit.cjs library.json` plays hundreds of transitions on paper and counts holes, jumps and vocal clashes.

`npm run test:browser` tries to break the whole app in headless Chrome: random commands, damaged files, lost storage, a missing sound card and long Automix sets. Use `SEED` and `TIME` to vary the random runs.

### Listening models

Two small neural networks can go over the library a second time: one finds the tempo and the first beat of the bar more reliably, the other hears where somebody sings. Mixbandit works without them. They run only when the page comes from a web server, and your music still never leaves the computer:

```bash
tools/get-models.sh all        # into net/: Beat This! (MIT), Spleeter (MIT) and ONNX Runtime Web (MIT)
python3 -m http.server         # then open http://localhost:8000
```

From a web server, Mixbandit also keeps itself on the computer, so it opens without internet the next time. The switches are in *DJ settings*. `node tools/bench.mjs ../segue-songs --net` measures the result on free test songs, which `tools/get-songs.sh` fetches.

## License

[MIT](LICENSE). The optional listening models have [their own notices](LICENSES.md).
