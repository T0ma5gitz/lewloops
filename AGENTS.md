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
  Banks have sound types (`BANKS[].instruments`): Drums (Kit, 808, Rock, Percussion, 8-bit, Cyber), Bass (Sub, Rubber,
  Acid, 8-bit, Wobble, Cyber, Slap, Fuzz), Keys (E-piano, Pluck, Bells, Organ, Choir, Brass, Flute, Guitar, 8-bit,
  Synth, Cyber, Marimba), FX (Silly, Cyber, Spooky, Weather). Sound ids are stable and saved in projects
  (`dr.<kit>.<k>`, `bs.<type>.<midi>`, `ky.<type>.<midi>`, `fx.<pack>.<k>`; the original v1 ids stay as they were).
  Never rename an id; add new ones.
- `js/song.js`: project model, arrangement maths, WAV mixdown (`renderMix`) and encoder (`encodeWav`), demo beat.
- `js/engine.js`: AudioContext, look-ahead scheduler on the audio clock, per-layer gains, limiter, and the DJ effects worklet between master gain and limiter.
- `js/fxdsp.js`: the DJ effects DSP (filter, echo, space, jet, lo-fi, scratch) and its automation driver. The **same file** runs live as an AudioWorklet (`addModule`, guarded `registerProcessor` at the end) and offline in the WAV export (`renderFx`). No imports and no DOM in it.
- `js/dj.js`: the DJ tab UI: faders, scratch platter, Rec FX.
- `js/intro.js`: the start-sequence sounds, synthesised into buffers.
- `js/welcome.js`: the first-launch welcome ("Hey Lewis!") and the 6-step spotlight tour.
- `js/card.js`: the share card (1080×1350 JPEG drawn on a canvas: wordmark, Lewis's picture, track name, waveform, stats).
- `js/timeline.js`: canvas timeline: tap to select (cycles through stacked blocks), drag to move, zoom, lit playhead.
- `js/recorder.js`: microphone capture to raw PCM, file import, trim helpers.
- `js/store.js`: IndexedDB persistence (projects + samples).
- `js/main.js`: UI wiring: pads, transport, patterns/song chain, sheets, export, recorder UI.
- `sw.js`: offline cache, network-first. **Bump `CACHE` on every deploy.**
- `tools/`: `icon_from_art.py` builds the app icons from the supplied artwork in `icons/source/` (made opaque and full-bleed). Other scripts regenerate the wordmark (Outfit font, SIL OFL, see `fonts/OFL.txt`).
- `tests/`: `v5.js` covers the fixed bank panel (tabs and timeline never move between tabs or sound types, on three
  phone sizes), the small bottom gap, the portrait-only overlay, every built-in pad making sound, and export with the new
  sounds; `v4.js` covers blank first open, bars repeating, closing sheets and the DJ tab (live filter heard through the worklet, Rec FX, scratch, pitch, stereo export); `v3.js` covers the main flow (first loop sets the tempo, Add/Finish Layer); `timeline.js` covers select-only timeline taps. Playwright (Chromium, mobile emulation) and WebKitGTK WebDriver scripts. Run against a local server.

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
  time).
  - **Sliders spring back (v5, the user's request).** A slider only does something while it's held: the handle jumps to
    the finger and follows it; on release it springs back to off (Filter and Pitch to the middle, the rest to the
    bottom) in about 0.16 s. There is no "All off" button and no double-tap. The handle position comes from `--u` on
    the `.fader` element; never set `--u` on a child (that was the v4 "sliders don't move" bug).
  - Live moves are for playing only: they are **not saved and not exported**.
  - *Rec FX* records the moves into the current pattern as automation lanes (`pattern.fx[lane]`, 48 steps per beat,
    `null` = nothing recorded). A lane is written **only while its slider is held** (and the scratch lane only
    while the platter is held); Rec FX on with nothing held records nothing (and says so). The worklet writes exactly what was heard and sends it back; main merges it, then commits (one Undo step).
    Recorded lanes replay every pass (the fader moves on its own), show as an "FX moves" row on the timeline (tap to
    clear), and are in the export.
  - Export runs the dry mix through `renderFx` (loop export runs two passes and keeps the second so tails wrap). With no
    recorded FX the export is exactly the old dry mix, both channels the same.
- **Header (v5.3, the user's design).** Three columns: the LewLoops logo with the track name under it (tap to
  rename) on the left, Lewis's round picture (`icons/avatar.png`) centred and purely decorative, and a larger Saved
  pill plus a bigger menu button on the right. The picture must stay exactly centred on every phone size.
  Easter egg (v5.4, the user's request): tapping the picture flies it (FLIP animation) to a big version in the middle
  (`icons/avatar-lg.webp`, fetched after start-up) over a blurred backdrop, with a "zoomIn" sound; tapping the big
  picture squishes it ("boing"); tapping anywhere else or Escape flies it back ("zoomOut"). Sounds are in intro.js.
  `tests/egg.js` covers it.
- **Layout (v5).** Portrait only: the manifest says portrait, and a phone held sideways shows a "Turn your phone
  upright" overlay (iOS Safari can't lock orientation in the browser). The tabs row is anchored: the panel under it
  (`.bankpanel`: sound-type row + two pad rows, or the DJ tab) has a fixed height from `--instH` and `--padH`, so
  switching tabs or sound types never moves anything. More than 8 pads scroll inside the panel. The bottom padding is
  small so the timeline gets the space.
- Tapping the timeline only selects blocks (then nudge/copy/delete, or drag); it must never add sounds.
- The edit bar floats over the timeline: selecting must never shift the layout under the finger.
- Event times are stored in **beats as floats**. Never force them onto a grid; Snap is optional and off by default.
- Playback and export must stay in step: both use `MASTER` gain, `vel × layer.vol`, mutes, recorded pitch per hit,
  the same FX DSP (fxdsp.js), and a -1 dBFS ceiling.
- **Save & send (v5.5, the user's request).** Words are for an 11-year-old: "Save my beat", "Make my beat", "Send my
  beat", "Save beat", "Save card"; no "WAV", "export", kHz or MB on screen (the file is still a 44.1 kHz stereo WAV).
  After making the beat, a share card is drawn (`card.js`) and previewed; Send shares card + beat + the message
  "Check out this beat I made with LewLoops!" via the Web Share API, falling back to beat + message, then card +
  message, then saving the file where there is no share menu. `tests/share.js` covers it.
- `loop` export is one seamless pass of the current pattern (tails wrap). `song` export is the chain once, with tails.
- Keep project JSON backwards compatible (`migrate()` in main.js). People's saved beats must keep loading.
- Audio must start from a user gesture (iOS). The mic is only requested after the "Start recording" tap.
- **Start sequence (v5.2, the user's design).** Once per session (sessionStorage) the app opens on a screen with only
  a blue pill-shaped "Tap to start" button, centred in the bottom half for the thumb (no logo on it). The tap plays a small pop
  (and unlocks iOS audio for the pads), the button bursts away, then the logo is revealed with a sound for each part:
  rise (wordmark), two zips (the loops drawing), five rising blips (EQ bars), a tick (arrowhead), the deep "dumm"
  with a ripple (glow and shockwave), and a swoosh flying into the app. Sounds are synthesised in `js/intro.js`,
  pre-rendered while the button shows, scheduled on the audio clock against the CSS timeline (cue times in
  main.js must match the delays in app.css), and played straight into the limiter. Reduced motion: fades, fewer
  cues. Feature tests skip it by setting `lewloops.splash`; `tests/splash.js` covers it.
- **First-launch welcome (v6, the user's request).** Once ever (pref `welcomed`), right after the start sequence: a
  "Hey Lewis!" card, then a 6-step tour that spotlights the real controls (pads, Record Loop, Close Loop, tabs, DJ,
  menu) with a speech bubble. Skip at any point counts as seen. Menu "Show me how (tour)" replays it. If a step's
  target moves or is renamed, update STEPS in welcome.js. Feature tests set `lewloops.welcomed`; `tests/welcome.js` covers it.
- Buildless: plain ES modules, no bundler. Keep it that way.

## Test locally
```
npx http-server -p 8080 -c-1 .
NODE_PATH=$(npm root -g) node tests/splash.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/welcome.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/egg.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/share.js http://localhost:8080/
NODE_PATH=$(npm root -g) node tests/v5.js http://localhost:8080/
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
