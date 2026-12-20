# AGENTS.md: LewLoops

Read this before editing.

## What this is
LewLoops is a standalone, mobile-first iPhone web app (PWA): a loop station for Lewis.
It is one of a set of Wardstar Games apps, but it is its **own project**:

- Its own repo, deployment URL, manifest `scope` (`./`) and service-worker scope.
- Its own local data: IndexedDB database `lewloops` and `localStorage` keys prefixed `lewloops.`.
- Do **not** bundle it into a shared portal, and do not touch other Wardstar projects (including either GTA project) from here.
- No accounts, no backend, no paid services. Everything runs and saves on the device.

## Layout
- `index.html`: shell, inline SVG icon sprite, inlined wordmark (splash + header).
- `css/app.css`: all styling. Family look: charcoal `#121418`, one accent, electric blue `#3596FF`.
- `js/synth.js`: the built-in sound kit. Every sound is synthesised by this code (original, no third-party samples).
- `js/song.js`: project model, arrangement maths, WAV mixdown (`renderMix`) and encoder (`encodeWav`), demo beat.
- `js/engine.js`: AudioContext, look-ahead scheduler on the audio clock, per-layer gains, limiter, and the DJ effects worklet between master gain and limiter.
- `js/fxdsp.js`: the DJ effects DSP (filter, echo, space, jet, lo-fi, scratch) and its automation driver. The **same file** runs live as an AudioWorklet (`addModule`, guarded `registerProcessor` at the end) and offline in the WAV export (`renderFx`). No imports and no DOM in it.
- `js/dj.js`: the DJ tab UI: faders, scratch platter, Rec FX.
- `js/timeline.js`: canvas timeline: tap to select (cycles through stacked blocks), drag to move, zoom, lit playhead.
- `js/recorder.js`: microphone capture to raw PCM, file import, trim helpers.
- `js/store.js`: IndexedDB persistence (projects + samples).
- `js/main.js`: UI wiring: pads, transport, patterns/song chain, sheets, export, recorder UI.
- `sw.js`: offline cache, network-first. **Bump `CACHE` on every deploy.**
- `tools/`: `icon_from_art.py` builds the app icons from the supplied artwork in `icons/source/` (made opaque and full-bleed). Other scripts regenerate the wordmark (Outfit font, SIL OFL, see `fonts/OFL.txt`).
- `tests/`: `v4.js` covers blank first open, bars repeating, closing sheets and the DJ tab (live filter heard through the worklet, Rec FX, scratch, pitch, stereo export); `v3.js` covers the main flow (first loop sets the tempo, Add/Finish Layer); `timeline.js` covers select-only timeline taps. Playwright (Chromium, mobile emulation) and WebKitGTK WebDriver scripts. Run against a local server.

## Rules worth keeping
- **Main recording flow (v3, the user's design), like a hardware looper.** One button changes with the moment:
  - *Record Loop* (blank pattern): the first pad hit is beat 1. Lewis plays (default two bars of four) and taps
    *Close Loop* on the next "1" instead of a pad. The time from first hit to Close Loop is the loop length;
    BPM = beats × 60 / length, with 2 bars by default (4/8/1 bars only if 2 would fall outside 60–180 BPM).
    BPM is stored **unrounded** so the loop is exactly as long as he played it. Hits keep their timing (never
    snapped), and playback starts at once with beat 1 anchored at the Close Loop tap (`engine.playAt`).
  - *Add Layer* / *Finish Layer*: plays along over the running loop; hits are heard as tapped and held in
    `app.take` (drawn as outlines) until Finish, then saved where they were played. It must never restart
    playback or change the loop length or BPM, and needn't finish on beat 1. Stop or Loop-Off end = finish.
  - Outside a take, pads only play (jam); they don't record. Loop On/Off only controls repeating.
  - Re-tapping the same sound within 0.06 beats of an existing or pending hit doesn't stack a duplicate.
- **First open is a blank track** ("Track 1"), ready for Record Loop. The demo beat is in the menu.
- **Pattern length (bars button, pattern sheet):** making it longer repeats what is already there (1 bar → 2 bars plays
  bar 1 twice, then 4, 8…), sounds and recorded DJ moves alike (`resizePattern` in song.js). Shorter cuts the end off
  (Undo brings it back). While playing, `engine.keepPlace` keeps the playhead where it was.
- **Sheets** always have a × button, close on a tap outside, a swipe down on the top strip, and Escape. The menu also has
  a Close button at the bottom. Never ship a sheet without a way out.
- **DJ tab (v4, the user's request).** Faders: Filter (down low-pass, up high-pass, centre off), Echo (tempo-synced
  ping-pong), Space (room), Jet (flanger), Lo-fi (bit/sample-rate crush), Pitch (±12 semitones, per hit like a sampler,
  so timing never changes). A platter scratches the last few seconds of audio (held still = silent; release = back in
  time). Faders stay where they're left; double-tap or All off sets them to off.
  - Live moves are for playing only: they are **not saved and not exported**.
  - *Rec FX* records the moves into the current pattern as automation lanes (`pattern.fx[lane]`, 48 steps per beat,
    `null` = nothing recorded). A lane is written from the moment its fader is touched until Rec FX is tapped again
    (or Stop). The worklet writes exactly what was heard and sends it back; main merges it, then commits (one Undo step).
    Recorded lanes replay every pass (the fader moves on its own), show as an "FX moves" row on the timeline (tap to
    clear), and are in the export.
  - Export runs the dry mix through `renderFx` (loop export runs two passes and keeps the second so tails wrap). With no
    recorded FX the export is exactly the old dry mix, both channels the same.
- Tapping the timeline only selects blocks (then nudge/copy/delete, or drag); it must never add sounds.
- The edit bar floats over the timeline: selecting must never shift the layout under the finger.
- Event times are stored in **beats as floats**. Never force them onto a grid; Snap is optional and off by default.
- Playback and export must stay in step: both use `MASTER` gain, `vel × layer.vol`, mutes, recorded pitch per hit,
  the same FX DSP (fxdsp.js), and a -1 dBFS ceiling.
- `loop` export is one seamless pass of the current pattern (tails wrap). `song` export is the chain once, with tails.
- Keep project JSON backwards compatible (`migrate()` in main.js). People's saved beats must keep loading.
- Audio must start from a user gesture (iOS). The mic is only requested after the "Start recording" tap.
- Splash plays once per session (sessionStorage), respects `prefers-reduced-motion`.
- Buildless: plain ES modules, no bundler. Keep it that way.

## Test locally
```
npx http-server -p 8080 -c-1 .
NODE_PATH=$(npm root -g) node tests/v4.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/v3.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/timeline.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/e2e.js http://localhost:8080/    # writes test-output/export-loop.wav
NODE_PATH=$(npm root -g) node tests/e2e2.js http://localhost:8080/   # needs the export from e2e.js
```
WebKit: `apt-get install webkit2gtk-driver xvfb`, then `xvfb-run -a WebKitWebDriver --port=4444 &` and `node tests/wk.js`.

## Deploy
Static files only. GitHub Pages from the repo root (`.nojekyll` is present). Any HTTPS static host works.
After deploy, set absolute `og:image` URLs in `index.html` to the live address.
