/**
 * KeyQuest Game Engine
 * Uses native Web Components (<kq-level-card>, <kq-piano-keyboard>, <kq-coach-strip>, <kq-results-modal>)
 * aligned pixel-for-pixel to a Canvas falling-note highway, with Mic, Web MIDI, and PWA offline support.
 */

import { SONGS, midiToNoteName, isBlackKey, getSongDurationBeats, parseMidiFile } from './songs.js';
import { AudioEngine } from './audio.js';
import { registerComponents } from './components.js';

registerComponents();

const PIANO_START = 48; // C3
const PIANO_END = 72;   // C5
const LOOKAHEAD_BEATS = 4.2;
const STORAGE_KEY = 'keyquest_progress_v1';
const CUSTOM_SONGS_KEY = 'keyquest_custom_songs_v1';

// Computer keyboard bindings -> MIDI
const KEY_MAP = {
  z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59,
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66,
  g: 67, y: 68, h: 69, u: 70, j: 71, k: 72,
};

const MIDI_TO_PC_LABEL = Object.fromEntries(
  Object.entries(KEY_MAP).map(([k, midi]) => [midi, k.toUpperCase()])
);

// ---------- DOM REFERENCES ----------
const el = {
  brandHome: document.getElementById('brand-home'),
  tabMap: document.getElementById('tab-map'),
  tabStudio: document.getElementById('tab-studio'),
  viewMap: document.getElementById('view-map'),
  viewStudio: document.getElementById('view-studio'),
  levelsGrid: document.getElementById('levels-grid'),
  libraryCount: document.getElementById('library-count'),
  levelFilters: document.getElementById('level-filters'),
  competencyFilters: document.getElementById('competency-filters'),
  dropZone: document.getElementById('drop-zone'),
  btnHeroPlay: document.getElementById('btn-hero-play'),
  btnHeroMic: document.getElementById('btn-hero-mic'),
  hudRank: document.getElementById('hud-rank'),
  hudXp: document.getElementById('hud-xp'),
  hudStars: document.getElementById('hud-stars'),
  mapProgressText: document.getElementById('map-progress-text'),
  mapProgressBar: document.getElementById('map-progress-bar'),
  mapBestAcc: document.getElementById('map-best-acc'),
  mapInputMode: document.getElementById('map-input-mode'),

  btnMic: document.getElementById('btn-mic'),
  btnMicLabel: document.getElementById('btn-mic-label'),
  micStrip: document.getElementById('mic-strip'),
  micMeterFill: document.getElementById('mic-meter-fill'),
  micNote: document.getElementById('mic-note'),
  micCents: document.getElementById('mic-cents'),
  micSensSlider: document.getElementById('mic-sens-slider'),
  btnMidi: document.getElementById('btn-midi'),
  btnMidiLabel: document.getElementById('btn-midi-label'),
  midiFileInput: document.getElementById('midi-file-input'),

  btnBackMap: document.getElementById('btn-back-map'),
  studioBadge: document.getElementById('studio-badge'),
  studioTitle: document.getElementById('studio-title'),
  modeBtns: Array.from(document.querySelectorAll('.mode-btn')),
  metricScore: document.getElementById('metric-score'),
  metricCombo: document.getElementById('metric-combo'),
  metricAcc: document.getElementById('metric-acc'),

  measureReadout: document.getElementById('measure-readout'),
  scrubberTrack: document.getElementById('scrubber-track'),
  scrubberLoop: document.getElementById('scrubber-loop'),
  scrubberFill: document.getElementById('scrubber-fill'),
  scrubberThumb: document.getElementById('scrubber-thumb'),
  btnLoopToggle: document.getElementById('btn-loop-toggle'),

  canvas: document.getElementById('highway-canvas'),
  judgmentBadge: document.getElementById('judgment-badge'),
  targetPrompt: document.getElementById('target-prompt'),
  piano: document.getElementById('piano-keyboard'),

  btnPlay: document.getElementById('btn-play'),
  playIcon: document.getElementById('play-icon'),
  playLabel: document.getElementById('play-label'),
  btnRestart: document.getElementById('btn-restart'),
  tempoSlider: document.getElementById('tempo-slider'),
  tempoReadout: document.getElementById('tempo-readout'),
  handBtns: Array.from(document.querySelectorAll('[data-hand]')),
  btnMetronome: document.getElementById('btn-metronome'),
  btnBacking: document.getElementById('btn-backing'),
  btnLabels: document.getElementById('btn-labels'),
  btnErrSound: document.getElementById('btn-err-sound'),

  coachStrip: document.getElementById('coach-strip'),
  resultsModal: document.getElementById('results-modal'),
  toast: document.getElementById('toast'),
};

const ctx = el.canvas.getContext('2d');

// ---------- PERSISTENT PROGRESS ----------
function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return { xp: 0, songs: {} };
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  } catch (_) {}
}

function loadCustomSongs() {
  try {
    const raw = localStorage.getItem(CUSTOM_SONGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return [];
}

function saveCustomSongs() {
  try {
    const custom = state.songs.filter((s) => s.isCustom);
    localStorage.setItem(CUSTOM_SONGS_KEY, JSON.stringify(custom));
  } catch (_) {}
}

function getRank(xp) {
  if (xp >= 2400) return 'Maestro';
  if (xp >= 1200) return 'Virtuoso';
  if (xp >= 500) return 'Pianist';
  if (xp >= 150) return 'Apprentice';
  return 'Novice';
}

// ---------- APP STATE ----------
const state = {
  songs: [...loadCustomSongs(), ...SONGS],
  progress: loadProgress(),
  filterLevel: 'all',
  filterComp: 'all',
  view: 'map',
  currentSong: SONGS[0],
  mode: 'wait',
  handFilter: 'both',
  tempoPct: 100,
  metronomeOn: true,
  backingOn: true,
  showLabels: true,
  errorSoundOn: true,

  isPlaying: false,
  beat: 0,
  lastFrameTime: 0,
  lastMetronomeBeat: -1,
  loopEnabled: false,
  loopStartBeat: 0,
  loopEndBeat: 8,

  noteStates: new Map(),
  backingPlayed: new Set(),
  demoPlayed: new Set(),
  waitingGroup: [],
  waitingMatched: new Set(),
  heldMidi: new Set(),
  particles: [],
  keyGeometry: new Map(),

  score: 0,
  combo: 0,
  maxCombo: 0,
  hits: 0,
  mistakes: 0,
  missedByNoteName: {},
  songFinished: false,

  micActive: false,
  midiDevices: [],
  activeJudgmentTimer: null,
  toastTimer: null,
};

// ---------- AUDIO ENGINE ----------
const audio = new AudioEngine({
  onNoteOn: (midi, vel, source) => handleIncomingNoteOn(midi, vel, source),
  onNoteOff: (midi, source) => handleIncomingNoteOff(midi, source),
  onPitchReadout: (info) => updateMicReadout(info),
  onMidiStatus: (status) => updateMidiStatus(status),
});

function measureCanvasAndKeys() {
  const wrap = el.canvas.parentElement;
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = window.devicePixelRatio || 1;
  el.canvas.width = Math.round(rect.width * dpr);
  el.canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  state.keyGeometry = el.piano.getKeyGeometry();
}

// ---------- VIEW & LEVEL MAP ----------
function showView(view) {
  state.view = view;
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (view === 'map') {
    pausePlayback();
    el.viewMap.classList.remove('hidden');
    el.viewStudio.classList.add('hidden');
    el.tabMap.classList.add('active');
    el.tabStudio.classList.remove('active');
    renderMap();
  } else {
    el.viewMap.classList.add('hidden');
    el.viewStudio.classList.remove('hidden');
    el.tabMap.classList.remove('active');
    el.tabStudio.classList.add('active');
    requestAnimationFrame(() => {
      measureCanvasAndKeys();
      renderFrame();
    });
  }
}

function renderHud() {
  el.hudXp.textContent = `${state.progress.xp} XP`;
  el.hudRank.textContent = getRank(state.progress.xp);

  let totalStars = 0;
  let cleared = 0;
  let bestAcc = 0;
  for (const s of SONGS) {
    const p = state.progress.songs[s.id];
    if (p) {
      totalStars += p.stars || 0;
      if ((p.stars || 0) >= 1) cleared++;
      if ((p.bestAcc || 0) > bestAcc) bestAcc = p.bestAcc;
    }
  }
  el.hudStars.textContent = `${totalStars}/${SONGS.length * 3}`;
  el.mapProgressText.textContent = `${cleared} of ${SONGS.length} levels cleared`;
  el.mapProgressBar.style.width = `${(cleared / SONGS.length) * 100}%`;
  el.mapBestAcc.textContent = bestAcc > 0 ? `${bestAcc}%` : '—';

  const inputParts = [];
  if (state.micActive) inputParts.push('Mic');
  if (state.midiDevices.length > 0) inputParts.push('MIDI');
  el.mapInputMode.textContent = inputParts.length ? inputParts.join(' + ') : 'Keys';
}

function renderMap() {
  renderHud();
  el.levelsGrid.innerHTML = '';

  const filtered = state.songs.filter((song) => {
    const levelMatch = state.filterLevel === 'all' || String(song.level) === String(state.filterLevel);
    const compMatch =
      state.filterComp === 'all' ||
      (Array.isArray(song.competencies) && song.competencies.includes(state.filterComp));
    return levelMatch && compMatch;
  });

  if (el.libraryCount) {
    el.libraryCount.textContent =
      filtered.length === state.songs.length
        ? `${state.songs.length} songs`
        : `${filtered.length} of ${state.songs.length}`;
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-library';
    empty.innerHTML =
      state.filterComp === 'uploaded'
        ? 'No uploaded MIDI files yet. Drag and drop any <strong>.mid</strong> file above to auto-detect its level!'
        : 'No songs match this filter combination. Try switching back to <strong>All Skills</strong> or <strong>All Levels</strong>.';
    el.levelsGrid.appendChild(empty);
    return;
  }

  filtered.forEach((song) => {
    const card = document.createElement('kq-level-card');
    card.data = {
      song,
      progress: state.progress.songs[song.id] || {},
    };
    el.levelsGrid.appendChild(card);
  });
}

// ---------- SONG LOADING & TRANSPORT ----------
function getActiveNotes() {
  if (state.handFilter === 'both') return state.currentSong.notes;
  return state.currentSong.notes.filter((n) => n.hand === state.handFilter);
}

function loadSong(song, switchToStudio = true) {
  state.currentSong = song;
  el.studioBadge.textContent = song.badge;
  el.studioTitle.textContent = song.title;
  state.loopEnabled = false;
  el.btnLoopToggle.classList.remove('active');
  el.scrubberLoop.classList.remove('active');
  resetSongState();
  el.coachStrip.setMessage(song.coachIntro);
  updateTempoUi();
  if (switchToStudio) showView('studio');
}

function resetSongState() {
  state.isPlaying = false;
  state.beat = 0;
  state.lastMetronomeBeat = -1;
  state.noteStates.clear();
  state.backingPlayed.clear();
  state.demoPlayed.clear();
  state.waitingGroup = [];
  state.waitingMatched.clear();
  state.particles = [];
  state.score = 0;
  state.combo = 0;
  state.maxCombo = 0;
  state.hits = 0;
  state.mistakes = 0;
  state.missedByNoteName = {};
  state.songFinished = false;
  el.resultsModal.hide();
  updatePlayButton();
  updateMetrics();
  updateScrubber();
  if (state.mode === 'wait') {
    refreshWaitPrompt();
  } else {
    el.targetPrompt.textContent = 'Press Play or Space to begin';
  }
  updateTargetKeyHighlights();
}

function startPlayback() {
  audio.ensureContext();
  if (state.songFinished) {
    resetSongState();
  }
  state.isPlaying = true;
  state.lastFrameTime = performance.now();
  updatePlayButton();
  if (state.mode === 'wait') {
    advanceWaitTargetIfNeeded();
  }
}

function pausePlayback() {
  state.isPlaying = false;
  updatePlayButton();
}

function togglePlayback() {
  if (state.isPlaying) pausePlayback();
  else startPlayback();
}

function updatePlayButton() {
  if (state.isPlaying) {
    el.playLabel.textContent = 'Pause';
    el.playIcon.innerHTML = '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>';
  } else {
    el.playLabel.textContent = 'Play';
    el.playIcon.innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
  }
}

function updateTempoUi() {
  const effBpm = Math.round((state.currentSong.bpm * state.tempoPct) / 100);
  el.tempoSlider.value = state.tempoPct;
  el.tempoReadout.textContent = `${state.tempoPct}% · ${effBpm} BPM`;
}

function setMode(mode) {
  state.mode = mode;
  el.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  resetSongState();
  if (mode === 'wait') {
    el.coachStrip.setMessage('Wait Mode active: the song pauses politely until you play the glowing key(s).');
  } else if (mode === 'flow') {
    el.coachStrip.setMessage('Flow Mode active: keep up with the beat! Hit notes as they cross the golden line.');
  } else {
    el.coachStrip.setMessage('Listen Mode: watch the fingers and listen to the phrasing before trying it yourself.');
    startPlayback();
  }
}

// ---------- NOTE INPUT & CHECKING ----------
function handleIncomingNoteOn(midi, velocity = 0.8, source = 'pointer') {
  if (state.heldMidi.has(midi) && source === 'pointer') return;
  state.heldMidi.add(midi);

  if (source !== 'mic') {
    audio.playNote(midi, velocity);
  }
  el.piano.setPressed(midi, true);

  if (state.view !== 'studio' || state.songFinished) return;

  if (state.mode === 'wait') {
    if (!state.isPlaying && state.waitingGroup.length === 0) {
      advanceWaitTargetIfNeeded();
    }
    checkWaitModeNote(midi);
  } else if (state.mode === 'flow' && state.isPlaying) {
    checkFlowModeNote(midi);
  }
}

function handleIncomingNoteOff(midi, source = 'pointer') {
  state.heldMidi.delete(midi);
  if (source !== 'mic') {
    audio.stopNote(midi);
  }
  el.piano.setPressed(midi, false);
}

function spawnHitParticles(midi, color = '#f6c453') {
  const geom = state.keyGeometry.get(midi);
  if (!geom) return;
  const rect = el.canvas.getBoundingClientRect();
  const hitY = rect.height - 14;
  const cx = geom.x + geom.w / 2;

  for (let i = 0; i < 12; i++) {
    const angle = Math.PI + (Math.random() - 0.5) * Math.PI;
    const speed = 1.6 + Math.random() * 4.2;
    state.particles.push({
      x: cx,
      y: hitY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.2,
      life: 1,
      size: 2.5 + Math.random() * 3.5,
      color,
    });
  }
}

function showJudgment(text, cls) {
  el.judgmentBadge.textContent = text;
  el.judgmentBadge.className = `judgment-badge show ${cls}`;
  clearTimeout(state.activeJudgmentTimer);
  state.activeJudgmentTimer = setTimeout(() => {
    el.judgmentBadge.classList.remove('show');
  }, 560);
}

function recordMistake(expectedMidi) {
  state.mistakes++;
  state.combo = 0;
  const noteName = midiToNoteName(expectedMidi);
  state.missedByNoteName[noteName] = (state.missedByNoteName[noteName] || 0) + 1;
  if (state.errorSoundOn) audio.playSoftError();

  if (state.missedByNoteName[noteName] === 2) {
    el.coachStrip.setMessage(`I noticed ${noteName} tripped you up twice. Try "Slow to 75%" or "Loop Phrase" to lock it in!`);
  } else if (state.mistakes === 5 && state.tempoPct > 80) {
    el.coachStrip.setMessage('No rush! Tap "Slow to 75%" below—accuracy builds speed way faster than rushing.');
  }
}

function advanceWaitTargetIfNeeded() {
  const active = getActiveNotes();
  const pending = active.filter((n) => !state.noteStates.has(n.id));
  if (pending.length === 0) {
    finishSong();
    return;
  }
  const nextTime = pending[0].time;
  state.waitingGroup = pending.filter((n) => Math.abs(n.time - nextTime) <= 0.08);
  state.waitingMatched.clear();
  refreshWaitPrompt();
}

function refreshWaitPrompt() {
  if (state.waitingGroup.length === 0) {
    const active = getActiveNotes();
    const pending = active.filter((n) => !state.noteStates.has(n.id));
    if (pending.length > 0) {
      const nextTime = pending[0].time;
      state.waitingGroup = pending.filter((n) => Math.abs(n.time - nextTime) <= 0.08);
    }
  }
  const remaining = state.waitingGroup.filter((n) => !state.waitingMatched.has(n.id));
  if (remaining.length > 0) {
    const names = [...new Set(remaining.map((n) => midiToNoteName(n.midi)))].join(' + ');
    el.targetPrompt.textContent = `Play ${names}`;
  } else {
    el.targetPrompt.textContent = 'Ready!';
  }
}

function checkWaitModeNote(midi) {
  if (state.waitingGroup.length === 0) return;

  const targetBeat = state.waitingGroup[0].time;
  if (state.beat < targetBeat - 0.85 && state.isPlaying) return;

  const match = state.waitingGroup.find(
    (n) => !state.waitingMatched.has(n.id) && n.midi === midi
  );

  if (match) {
    state.waitingMatched.add(match.id);
    state.noteStates.set(match.id, 'hit');
    state.hits++;
    state.combo++;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    state.score += 100 + Math.min(100, state.combo * 10);
    el.piano.flashKey(midi, 'hit-flash');
    spawnHitParticles(midi, match.hand === 'L' ? '#58cfcf' : '#f6c453');
    showJudgment(state.combo >= 8 ? `NICE! ${state.combo}×` : 'NICE!', 'perfect');

    if (state.combo === 12) {
      el.coachStrip.setMessage(`${state.combo} in a row! Your fingers are finding their groove.`);
    }

    if (state.waitingMatched.size >= state.waitingGroup.length) {
      state.waitingGroup = [];
      state.waitingMatched.clear();
      if (!state.isPlaying) {
        state.isPlaying = true;
        state.lastFrameTime = performance.now();
        updatePlayButton();
      }
      if (
        state.loopEnabled &&
        getActiveNotes().filter(
          (n) => n.time >= state.loopStartBeat && n.time < state.loopEndBeat && !state.noteStates.has(n.id)
        ).length === 0
      ) {
        restartLoop();
      } else {
        advanceWaitTargetIfNeeded();
      }
    } else {
      refreshWaitPrompt();
    }
    updateMetrics();
    updateTargetKeyHighlights();
  } else {
    el.piano.flashKey(midi, 'wrong-flash');
    const firstExpected = state.waitingGroup.find((n) => !state.waitingMatched.has(n.id));
    if (firstExpected) {
      recordMistake(firstExpected.midi);
      showJudgment(`Try ${midiToNoteName(firstExpected.midi)}`, 'miss');
    }
    updateMetrics();
  }
}

function checkFlowModeNote(midi) {
  const active = getActiveNotes();
  let best = null;
  let bestDist = Infinity;

  for (const n of active) {
    if (state.noteStates.has(n.id)) continue;
    if (n.midi !== midi) continue;
    const dist = Math.abs(n.time - state.beat);
    if (dist < bestDist) {
      bestDist = dist;
      best = n;
    }
  }

  const beatsPerSec = (state.currentSong.bpm * state.tempoPct) / 100 / 60;
  const distSec = bestDist / beatsPerSec;

  if (best && distSec <= 0.42) {
    state.noteStates.set(best.id, 'hit');
    state.hits++;
    state.combo++;
    state.maxCombo = Math.max(state.maxCombo, state.combo);

    if (distSec <= 0.14) {
      state.score += 150 + Math.min(120, state.combo * 10);
      showJudgment('PERFECT!', 'perfect');
    } else if (distSec <= 0.27) {
      state.score += 110 + Math.min(90, state.combo * 8);
      showJudgment('GREAT', 'great');
    } else {
      state.score += 75 + Math.min(60, state.combo * 5);
      showJudgment('GOOD', 'good');
    }
    el.piano.flashKey(midi, 'hit-flash');
    spawnHitParticles(midi, best.hand === 'L' ? '#58cfcf' : '#f6c453');
  } else {
    el.piano.flashKey(midi, 'wrong-flash');
    state.mistakes++;
    state.combo = 0;
    if (state.errorSoundOn) audio.playSoftError();
    showJudgment('MISS', 'miss');
  }
  updateMetrics();
}

function restartLoop() {
  state.beat = state.loopStartBeat;
  state.lastMetronomeBeat = Math.floor(state.loopStartBeat) - 1;
  state.backingPlayed.clear();
  state.demoPlayed.clear();
  for (const n of getActiveNotes()) {
    if (n.time >= state.loopStartBeat && n.time < state.loopEndBeat) {
      state.noteStates.delete(n.id);
    }
  }
  state.waitingGroup = [];
  state.waitingMatched.clear();
  if (state.mode === 'wait') advanceWaitTargetIfNeeded();
}

function finishSong() {
  state.isPlaying = false;
  state.songFinished = true;
  updatePlayButton();

  if (state.mode === 'demo') {
    showToast('Demo finished! Switch to Wait or Flow Mode to play.');
    return;
  }

  audio.playSuccessChime();
  const totalAttempts = state.hits + state.mistakes;
  const accuracy = totalAttempts > 0 ? Math.round((state.hits / totalAttempts) * 100) : 100;
  const stars = accuracy >= 90 ? 3 : accuracy >= 72 ? 2 : 1;
  const xpEarned = stars * 50 + Math.round(state.score / 60);

  const prev = state.progress.songs[state.currentSong.id] || { stars: 0, bestScore: 0, bestAcc: 0 };
  state.progress.songs[state.currentSong.id] = {
    stars: Math.max(prev.stars, stars),
    bestScore: Math.max(prev.bestScore, state.score),
    bestAcc: Math.max(prev.bestAcc, accuracy),
  };
  state.progress.xp += xpEarned;
  saveProgress();
  renderHud();

  const missedEntries = Object.entries(state.missedByNoteName).sort((a, b) => b[1] - a[1]);
  let tip;
  if (missedEntries.length > 0) {
    tip = `KeyCoach tip: Practice ${missedEntries[0][0]} once slowly—it caused most of your misses this run.`;
  } else if (state.mode === 'wait') {
    tip = 'Spot-on notes! Try Flow Mode next to play it up to tempo with the beat.';
  } else {
    tip = 'You nailed the rhythm! Ready to bump the tempo up or tackle the next level?';
  }

  const idx = state.songs.findIndex((s) => s.id === state.currentSong.id);
  el.resultsModal.show({
    stars,
    title: stars === 3 ? 'Flawless Performance!' : stars === 2 ? 'Great Job!' : 'Level Cleared!',
    subtitle: `${state.currentSong.title} · ${state.mode === 'wait' ? 'Wait Mode' : 'Flow Mode'}`,
    score: state.score,
    accuracy,
    combo: state.maxCombo,
    xpEarned,
    tip,
    hasNext: idx < state.songs.length - 1,
  });
}

function updateMetrics() {
  const total = state.hits + state.mistakes;
  const acc = total > 0 ? Math.round((state.hits / total) * 100) : 100;
  el.metricScore.textContent = state.score;
  el.metricCombo.textContent = `${state.combo}×`;
  el.metricAcc.textContent = `${acc}%`;
}

function updateScrubber() {
  const totalBeats = getSongDurationBeats(state.currentSong);
  const pct = Math.max(0, Math.min(100, (state.beat / totalBeats) * 100));
  el.scrubberFill.style.width = `${pct}%`;
  el.scrubberThumb.style.left = `${pct}%`;

  const bpm = state.currentSong.beatsPerMeasure;
  const totalBars = Math.ceil(totalBeats / bpm);
  const currentBar = Math.min(totalBars, Math.floor(state.beat / bpm) + 1);
  el.measureReadout.textContent = `Bar ${currentBar} / ${totalBars}`;

  if (state.loopEnabled) {
    const startPct = (state.loopStartBeat / totalBeats) * 100;
    const widthPct = ((state.loopEndBeat - state.loopStartBeat) / totalBeats) * 100;
    el.scrubberLoop.style.left = `${startPct}%`;
    el.scrubberLoop.style.width = `${widthPct}%`;
    el.scrubberLoop.classList.add('active');
  } else {
    el.scrubberLoop.classList.remove('active');
  }
}

function updateTargetKeyHighlights() {
  const active = getActiveNotes();
  const targets =
    state.mode === 'wait'
      ? state.waitingGroup.filter((n) => !state.waitingMatched.has(n.id))
      : active.filter((n) => !state.noteStates.has(n.id) && n.time <= state.beat + 0.15 && n.time + n.dur >= state.beat - 0.1);
  el.piano.setTargetHighlights(targets);
}

// ---------- MAIN ANIMATION LOOP ----------
function tick(now) {
  if (state.view === 'studio') {
    if (state.isPlaying) {
      const dtSec = Math.min(0.08, (now - state.lastFrameTime) / 1000);
      state.lastFrameTime = now;
      const beatsPerSec = (state.currentSong.bpm * state.tempoPct) / 100 / 60;
      let nextBeat = state.beat + dtSec * beatsPerSec;

      if (state.mode === 'wait' && state.waitingGroup.length > 0) {
        const stopAt = state.waitingGroup[0].time;
        if (nextBeat >= stopAt) nextBeat = stopAt;
      }

      state.beat = nextBeat;

      const beatFloor = Math.floor(state.beat);
      if (state.metronomeOn && beatFloor > state.lastMetronomeBeat && beatFloor >= 0) {
        const waitingNow =
          state.mode === 'wait' &&
          state.waitingGroup.length > 0 &&
          Math.abs(state.beat - state.waitingGroup[0].time) < 0.01;
        if (!waitingNow) {
          audio.playMetronome(beatFloor % state.currentSong.beatsPerMeasure === 0);
        }
        state.lastMetronomeBeat = beatFloor;
      }

      if (state.backingOn && state.currentSong.backing?.length > 0) {
        for (const ch of state.currentSong.backing) {
          if (!state.backingPlayed.has(ch.time) && state.beat >= ch.time) {
            state.backingPlayed.add(ch.time);
            const durSec = ch.dur / beatsPerSec;
            ch.midi.forEach((m) => audio.playNote(m, 0.5, durSec, true));
          }
        }
      }

      if (state.mode === 'demo') {
        for (const n of getActiveNotes()) {
          if (!state.demoPlayed.has(n.id) && state.beat >= n.time) {
            state.demoPlayed.add(n.id);
            const durSec = n.dur / beatsPerSec;
            audio.playNote(n.midi, 0.78, durSec, false);
            el.piano.flashKey(n.midi, 'hit-flash');
            spawnHitParticles(n.midi, n.hand === 'L' ? '#58cfcf' : '#f6c453');
            el.targetPrompt.textContent = `Demo: ${midiToNoteName(n.midi)}`;
          }
        }
      }

      if (state.mode === 'flow') {
        const missThreshold = 0.45 * beatsPerSec;
        for (const n of getActiveNotes()) {
          if (!state.noteStates.has(n.id) && state.beat - n.time > missThreshold) {
            state.noteStates.set(n.id, 'missed');
            recordMistake(n.midi);
            showJudgment('MISS', 'miss');
            updateMetrics();
          }
        }
      }

      if (state.loopEnabled && state.beat >= state.loopEndBeat) {
        restartLoop();
      } else {
        const totalBeats = getSongDurationBeats(state.currentSong);
        if (state.mode !== 'wait' && state.beat >= totalBeats) {
          finishSong();
        }
      }

      updateScrubber();
      updateTargetKeyHighlights();
    }

    renderFrame();
  }
  requestAnimationFrame(tick);
}

// ---------- CANVAS RENDERER ----------
function renderFrame() {
  const rect = el.canvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  if (w === 0 || h === 0) return;

  ctx.clearRect(0, 0, w, h);

  const hitY = h - 14;
  const pxPerBeat = (hitY - 12) / LOOKAHEAD_BEATS;

  for (let m = PIANO_START; m <= PIANO_END; m++) {
    const geom = state.keyGeometry.get(m);
    if (!geom || geom.isBlack) continue;
    ctx.fillStyle = m % 12 === 0 ? 'rgba(255, 248, 235, 0.038)' : 'rgba(255, 248, 235, 0.012)';
    ctx.fillRect(geom.x, 0, geom.w, hitY);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(geom.x, 0);
    ctx.lineTo(geom.x, hitY);
    ctx.stroke();
  }

  const totalBeats = getSongDurationBeats(state.currentSong);
  const bpm = state.currentSong.beatsPerMeasure;
  const startBeat = Math.max(0, Math.floor(state.beat - 1));
  const endBeat = Math.min(totalBeats, Math.ceil(state.beat + LOOKAHEAD_BEATS + 1));

  for (let b = startBeat; b <= endBeat; b++) {
    const y = hitY - (b - state.beat) * pxPerBeat;
    if (y < -4 || y > h) continue;
    const isBar = b % bpm === 0;
    ctx.strokeStyle = isBar ? 'rgba(246, 236, 216, 0.19)' : 'rgba(246, 236, 216, 0.06)';
    ctx.lineWidth = isBar ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  for (const n of getActiveNotes()) {
    const status = state.noteStates.get(n.id);
    const geom = state.keyGeometry.get(n.midi);
    if (!geom) continue;

    const noteBottomY = hitY - (n.time - state.beat) * pxPerBeat;
    const noteHeight = Math.max(18, n.dur * pxPerBeat - 4);
    const noteTopY = noteBottomY - noteHeight;
    if (noteBottomY < -10 || noteTopY > h + 10) continue;

    const padX = geom.isBlack ? 1 : 2.5;
    const rx = geom.x + padX;
    const rw = Math.max(10, geom.w - padX * 2);
    const isWaiting = state.waitingGroup.some((wItem) => wItem.id === n.id && !state.waitingMatched.has(n.id));

    let fill;
    let alpha = 1;
    if (status === 'hit') {
      fill = '#f6c453';
      alpha = 0.25;
    } else if (status === 'missed') {
      fill = '#7a6860';
      alpha = 0.35;
    } else {
      fill = n.hand === 'L' ? '#2f9292' : '#e8624a';
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    if (isWaiting) {
      ctx.shadowColor = n.hand === 'L' ? 'rgba(88, 207, 207, 0.7)' : 'rgba(242, 130, 96, 0.8)';
      ctx.shadowBlur = 16;
    }

    roundRect(ctx, rx, noteTopY, rw, noteHeight, 7);
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    roundRect(ctx, rx + 2, noteTopY + 2, rw - 4, Math.min(8, noteHeight * 0.32), 4);
    ctx.fill();

    if (state.showLabels && noteHeight >= 22 && status !== 'hit') {
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fffdf9';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(midiToNoteName(n.midi).replace(/\d/, ''), rx + rw / 2, noteBottomY - 4);
    }
    ctx.restore();
  }

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(235, 163, 60, 0.2)');
  grad.addColorStop(0.5, 'rgba(246, 196, 83, 0.95)');
  grad.addColorStop(1, 'rgba(235, 163, 60, 0.2)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, hitY - 2, w, 4);

  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.14;
    p.life -= 0.032;
    if (p.life <= 0) {
      state.particles.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function roundRect(context, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  context.beginPath();
  context.moveTo(x + rad, y);
  context.arcTo(x + w, y, x + w, y + h, rad);
  context.arcTo(x + w, y + h, x, y + h, rad);
  context.arcTo(x, y + h, x, y, rad);
  context.arcTo(x, y, x + w, y, rad);
  context.closePath();
}

// ---------- MIC & MIDI UI ----------
async function handleToggleMic() {
  try {
    const active = await audio.toggleMic();
    state.micActive = active;
    el.btnMic.classList.toggle('active', active);
    el.btnMicLabel.textContent = active ? 'Mic On' : 'Mic Off';
    el.micStrip.classList.toggle('hidden', !active);
    if (active) showToast('Microphone listening! Play any note on your real piano.');
    renderHud();
  } catch (err) {
    showToast(err.message || 'Could not access microphone.');
  }
}

function updateMicReadout(info) {
  if (!info.active) {
    el.micMeterFill.style.width = '0%';
    el.micNote.textContent = '--';
    el.micCents.textContent = '0¢';
    return;
  }
  el.micMeterFill.style.width = `${Math.min(100, Math.round(info.rms * 600))}%`;
  el.micNote.textContent = info.note;
  el.micCents.textContent = info.freq > 0 ? `${info.cents >= 0 ? '+' : ''}${info.cents}¢` : '—';
}

async function handleConnectMidi() {
  try {
    const res = await audio.connectMidi();
    if (!res.supported) {
      showToast('Web MIDI is supported in Chrome, Edge, and Opera.');
      return;
    }
    if (res.devices.length === 0) {
      showToast('MIDI ready—plug in your USB or Bluetooth piano to start.');
    } else {
      showToast(`Connected: ${res.devices[0]}`);
    }
  } catch (_) {
    showToast('Could not open MIDI access.');
  }
}

function updateMidiStatus(status) {
  state.midiDevices = status.devices || [];
  if (status.connected) {
    el.btnMidi.classList.add('midi-active');
    el.btnMidiLabel.textContent = `MIDI (${status.devices.length})`;
  } else {
    el.btnMidi.classList.remove('midi-active');
    el.btnMidiLabel.textContent = 'MIDI';
  }
  renderHud();
}

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}

// ---------- EVENT LISTENERS ----------
el.brandHome.addEventListener('click', () => showView('map'));
el.tabMap.addEventListener('click', () => showView('map'));
el.tabStudio.addEventListener('click', () => showView('studio'));
el.btnBackMap.addEventListener('click', () => showView('map'));
el.btnHeroPlay.addEventListener('click', () => loadSong(SONGS[0], true));
el.btnHeroMic.addEventListener('click', async () => {
  if (!state.micActive) await handleToggleMic();
  loadSong(SONGS[0], true);
});

// Web Component events
el.levelsGrid.addEventListener('play-level', (e) => loadSong(e.detail.song, true));
el.levelsGrid.addEventListener('delete-song', (e) => {
  const id = e.detail.songId;
  state.songs = state.songs.filter((s) => s.id !== id);
  saveCustomSongs();
  showToast('Removed uploaded song from library.');
  renderMap();
});

// Library filter chips
if (el.levelFilters) {
  el.levelFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-level]');
    if (!btn) return;
    state.filterLevel = btn.dataset.level;
    el.levelFilters.querySelectorAll('[data-level]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    renderMap();
  });
}

if (el.competencyFilters) {
  el.competencyFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-comp]');
    if (!btn) return;
    state.filterComp = btn.dataset.comp;
    el.competencyFilters.querySelectorAll('[data-comp]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    renderMap();
  });
}

async function handleMidiImport(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const song = parseMidiFile(buf, file.name);
    state.songs.unshift(song);
    saveCustomSongs();
    showToast(`Imported "${song.title}" → Level ${song.level} (${song.autoScore}/100)`);
    loadSong(song, true);
  } catch (err) {
    showToast(`MIDI import failed: ${err.message}`);
  }
}

if (el.dropZone) {
  el.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.dropZone.classList.add('drag-over');
  });
  el.dropZone.addEventListener('dragleave', () => {
    el.dropZone.classList.remove('drag-over');
  });
  el.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.dropZone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    handleMidiImport(file);
  });
}

el.piano.addEventListener('note-on', (e) => {
  audio.ensureContext();
  handleIncomingNoteOn(e.detail.midi, e.detail.velocity, e.detail.source);
});
el.piano.addEventListener('note-off', (e) => {
  handleIncomingNoteOff(e.detail.midi, e.detail.source);
});
el.coachStrip.addEventListener('coach-slow', () => {
  state.tempoPct = 75;
  updateTempoUi();
  el.coachStrip.setMessage('Slowed down to 75%! Breathe, watch the next note shape, and let it feel easy.');
});
el.coachStrip.addEventListener('coach-demo', () => setMode('demo'));
el.resultsModal.addEventListener('replay', () => {
  resetSongState();
  startPlayback();
});
el.resultsModal.addEventListener('next-level', () => {
  const idx = state.songs.findIndex((s) => s.id === state.currentSong.id);
  const next = state.songs[idx + 1];
  if (next) loadSong(next, true);
  else showView('map');
});

el.btnMic.addEventListener('click', handleToggleMic);
el.micSensSlider.addEventListener('input', (e) => {
  audio.setMicSensitivity(parseFloat(e.target.value));
});
el.btnMidi.addEventListener('click', handleConnectMidi);

el.midiFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  await handleMidiImport(file);
  e.target.value = '';
});

el.modeBtns.forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

el.btnPlay.addEventListener('click', togglePlayback);
el.btnRestart.addEventListener('click', () => {
  resetSongState();
  startPlayback();
});

el.tempoSlider.addEventListener('input', (e) => {
  state.tempoPct = parseInt(e.target.value, 10);
  updateTempoUi();
});

el.handBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.handFilter = btn.dataset.hand;
    el.handBtns.forEach((b) => b.classList.toggle('active', b === btn));
    resetSongState();
  });
});

el.btnMetronome.addEventListener('click', () => {
  state.metronomeOn = !state.metronomeOn;
  el.btnMetronome.classList.toggle('active', state.metronomeOn);
});

el.btnBacking.addEventListener('click', () => {
  state.backingOn = !state.backingOn;
  el.btnBacking.classList.toggle('active', state.backingOn);
});

el.btnLabels.addEventListener('click', () => {
  state.showLabels = !state.showLabels;
  el.btnLabels.classList.toggle('active', state.showLabels);
  el.piano.setLabelsVisible(state.showLabels);
});

el.btnErrSound.addEventListener('click', () => {
  state.errorSoundOn = !state.errorSoundOn;
  el.btnErrSound.classList.toggle('active', state.errorSoundOn);
});

el.btnLoopToggle.addEventListener('click', () => {
  state.loopEnabled = !state.loopEnabled;
  if (state.loopEnabled) {
    const bpm = state.currentSong.beatsPerMeasure;
    const barStart = Math.floor(state.beat / bpm) * bpm;
    state.loopStartBeat = barStart;
    state.loopEndBeat = Math.min(getSongDurationBeats(state.currentSong), barStart + bpm * 2);
    showToast(`Looping Bars ${barStart / bpm + 1}–${state.loopEndBeat / bpm}`);
  }
  el.btnLoopToggle.classList.toggle('active', state.loopEnabled);
  updateScrubber();
});

el.scrubberTrack.addEventListener('click', (e) => {
  const rect = el.scrubberTrack.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const totalBeats = getSongDurationBeats(state.currentSong);
  state.beat = ratio * totalBeats;
  state.lastMetronomeBeat = Math.floor(state.beat) - 1;
  state.backingPlayed.clear();
  state.demoPlayed.clear();
  for (const n of getActiveNotes()) {
    if (n.time >= state.beat) state.noteStates.delete(n.id);
    else state.noteStates.set(n.id, 'hit');
  }
  state.waitingGroup = [];
  state.waitingMatched.clear();
  if (state.mode === 'wait') advanceWaitTargetIfNeeded();
  updateScrubber();
  updateTargetKeyHighlights();
});

// Computer keyboard support
const pressedKeys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.target.tagName === 'INPUT') return;

  if (e.code === 'Space' && state.view === 'studio') {
    e.preventDefault();
    togglePlayback();
    return;
  }
  if (e.key.toLowerCase() === 'r' && state.view === 'studio') {
    resetSongState();
    return;
  }

  const midi = KEY_MAP[e.key.toLowerCase()];
  if (midi !== undefined && !pressedKeys.has(e.key.toLowerCase())) {
    pressedKeys.add(e.key.toLowerCase());
    audio.ensureContext();
    handleIncomingNoteOn(midi, 0.85, 'keyboard');
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  const midi = KEY_MAP[k];
  if (midi !== undefined) {
    pressedKeys.delete(k);
    handleIncomingNoteOff(midi, 'keyboard');
  }
});

window.addEventListener('resize', () => {
  if (state.view === 'studio') {
    measureCanvasAndKeys();
    renderFrame();
  }
});

window.addEventListener('orientationchange', () => {
  setTimeout(() => {
    if (state.view === 'studio') {
      measureCanvasAndKeys();
      renderFrame();
    }
  }, 180);
});

// ---------- REGISTER SERVICE WORKER (PWA offline / Home Screen install) ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// ---------- INIT ----------
el.piano.setPcLabels(MIDI_TO_PC_LABEL);
renderMap();
loadSong(SONGS[0], false);
requestAnimationFrame(tick);
