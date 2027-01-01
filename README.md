# KeyQuest

Interactive piano learning web app & installable PWA inspired by Artie and GarageBand's *Learn to Play*. Listens to what you actually play on your piano (via microphone, Web MIDI, touch, or computer keyboard), checks every note in real time, and guides you through progressive levels.

## Features

- **3-tier note input**: Real-time microphone pitch detection (autocorrelation with noise gate & cents tuner), Web MIDI hot-plug support for digital pianos, and multi-touch / computer keyboard play (`C3–C5`).
- **Dual practice modes**:
  - **Wait Mode**: Scrolls to the next note/chord and pauses until you play it.
  - **Flow Mode**: Continuous rhythm-game scrolling with `PERFECT` / `GREAT` / `GOOD` / `MISS` timing windows.
  - **Listen Mode**: Auto-play demo with glowing keys and backing chords.
- **18-song starter library across Levels 1–6**: Starts on white keys only before introducing two-hand play, black keys, and fast passages.
- **Automatic difficulty & competency analyzer**: Scores every song (`0–100`), assigns Level 1–6, and tags skills (`White keys`, `Black keys`, `Both hands`, `Chords`, `5-finger`, `Big leaps`, `Syncopated`, `Fast runs`).
- **Drag-and-drop MIDI import (`.mid`)**: Parses and auto-levels uploaded MIDI files client-side and persists them in `localStorage`.
- **Adaptive practice tools**: Tempo control (`40%–125%`), 2-bar phrase looping, hand filter, metronome, backing chords, toggleable error cue, and **KeyCoach** feedback.
- **Native Web Components**: `<kq-level-card>`, `<kq-piano-keyboard>`, `<kq-coach-strip>`, and `<kq-results-modal>`.
- **Installable PWA for iPad & iPhone**: Includes `manifest.webmanifest`, offline Service Worker (`sw.js`), app icons, and iOS safe-area styling.

## Local Development

Serve the directory over HTTP (or HTTPS on iOS for microphone access):

```bash
python3 -m http.server 8765
```

Then open the served URL in your browser. On iPhone/iPad (over HTTPS), tap **Share → Add to Home Screen** in Safari to install it as a standalone app.
