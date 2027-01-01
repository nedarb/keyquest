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
const VISUAL_MODE_KEY = 'keyquest_visual_mode_v1';
const SHOW_KEYBOARD_KEY = 'keyquest_show_keyboard_v1';
const MIC_SENS_KEY = 'keyquest_mic_sens_v1';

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
  micGateMarker: document.getElementById('mic-gate-marker'),
  micNote: document.getElementById('mic-note'),
  micCents: document.getElementById('mic-cents'),
  micSensSlider: document.getElementById('mic-sens-slider'),
  micSensValue: document.getElementById('mic-sens-value'),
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

  stageFrame: document.querySelector('.stage-frame'),
  stageWrap: document.getElementById('stage-wrap'),
  viewToggleBtns: Array.from(document.querySelectorAll('.view-toggle-btn')),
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
  btnKeyboard: document.getElementById('btn-keyboard'),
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
  visualMode: (() => {
    try {
      const saved = localStorage.getItem(VISUAL_MODE_KEY);
      return saved === 'staff' ? 'staff' : 'highway';
    } catch (_) {
      return 'highway';
    }
  })(),
  currentSong: SONGS[0],
  mode: 'wait',
  handFilter: 'both',
  tempoPct: 100,
  metronomeOn: true,
  backingOn: true,
  showLabels: true,
  showKeyboard: (() => {
    try {
      const saved = localStorage.getItem(SHOW_KEYBOARD_KEY);
      return saved === 'false' ? false : true;
    } catch (_) {
      return true;
    }
  })(),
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

function computeFallbackKeyGeometry(width) {
  const geom = new Map();
  let whiteCount = 0;
  for (let m = PIANO_START; m <= PIANO_END; m++) {
    if (!isBlackKey(m)) whiteCount++;
  }
  const whiteW = width / whiteCount;
  let whiteIdx = 0;
  for (let m = PIANO_START; m <= PIANO_END; m++) {
    if (!isBlackKey(m)) {
      geom.set(m, { x: whiteIdx * whiteW, w: whiteW, isBlack: false });
      whiteIdx++;
    } else {
      const bw = whiteW * 0.62;
      geom.set(m, { x: whiteIdx * whiteW - bw / 2, w: bw, isBlack: true });
    }
  }
  return geom;
}

function measureCanvasAndKeys() {
  const wrap = el.canvas.parentElement;
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = window.devicePixelRatio || 1;
  el.canvas.width = Math.round(rect.width * dpr);
  el.canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (state.showKeyboard) {
    const measured = el.piano.getKeyGeometry();
    state.keyGeometry = measured.size > 0 ? measured : computeFallbackKeyGeometry(rect.width);
  } else {
    state.keyGeometry = computeFallbackKeyGeometry(rect.width);
  }
}

let isApplyingRoute = false;

function buildCurrentHash() {
  if (state.view === 'studio' && state.currentSong) {
    const params = new URLSearchParams();
    if (state.visualMode !== 'highway') params.set('view', state.visualMode);
    if (state.mode !== 'wait') params.set('mode', state.mode);
    if (state.handFilter !== 'both') params.set('hand', state.handFilter);
    if (!state.showKeyboard) params.set('kb', '0');
    if (state.tempoPct !== 100) params.set('tempo', String(state.tempoPct));
    const qs = params.toString();
    return `#/play/${encodeURIComponent(state.currentSong.id)}${qs ? `?${qs}` : ''}`;
  }
  const params = new URLSearchParams();
  if (state.filterLevel !== 'all') params.set('level', String(state.filterLevel));
  if (state.filterComp !== 'all') params.set('comp', state.filterComp);
  const qs = params.toString();
  return `#/levels${qs ? `?${qs}` : ''}`;
}

function syncUrl({ replace = false } = {}) {
  if (isApplyingRoute) return;
  const target = buildCurrentHash();
  if (window.location.hash === target) return;
  if (replace) {
    window.history.replaceState(null, '', target);
  } else {
    window.history.pushState(null, '', target);
  }
}

function syncFilterChipUI() {
  if (el.levelFilters) {
    el.levelFilters.querySelectorAll('[data-level]').forEach((b) => {
      b.classList.toggle('active', b.dataset.level === String(state.filterLevel));
    });
  }
  if (el.competencyFilters) {
    el.competencyFilters.querySelectorAll('[data-comp]').forEach((b) => {
      b.classList.toggle('active', b.dataset.comp === state.filterComp);
    });
  }
}

function applyRouteFromHash() {
  const raw = window.location.hash || '#/levels';
  const withoutHash = raw.startsWith('#') ? raw.slice(1) : raw;
  const [pathPart, queryPart = ''] = withoutHash.split('?');
  const path = pathPart || '/levels';
  const params = new URLSearchParams(queryPart);

  isApplyingRoute = true;
  try {
    const playMatch = path.match(/^\/play\/([^/]+)$/);
    if (playMatch) {
      const songId = decodeURIComponent(playMatch[1]);
      const song = state.songs.find((s) => s.id === songId);
      if (!song) {
        showToast('Song not found — returning to Levels.');
        state.filterLevel = 'all';
        state.filterComp = 'all';
        syncFilterChipUI();
        showView('map');
        isApplyingRoute = false;
        syncUrl({ replace: true });
        return;
      }

      const viewParam = params.get('view');
      if (viewParam === 'staff' || viewParam === 'highway') {
        setVisualMode(viewParam);
      }
      const kbParam = params.get('kb');
      if (kbParam === '0' || kbParam === 'false') {
        setKeyboardVisible(false);
      } else if (kbParam === '1' || kbParam === 'true') {
        setKeyboardVisible(true);
      }
      const handParam = params.get('hand');
      if (handParam === 'both' || handParam === 'R' || handParam === 'L') {
        state.handFilter = handParam;
        el.handBtns.forEach((b) => b.classList.toggle('active', b.dataset.hand === handParam));
      }
      const tempoParam = parseInt(params.get('tempo') || '', 10);
      if (Number.isFinite(tempoParam) && tempoParam >= 40 && tempoParam <= 125) {
        state.tempoPct = tempoParam;
      }
      const modeParam = params.get('mode');
      loadSong(song, true);
      if (modeParam === 'wait' || modeParam === 'flow' || modeParam === 'demo') {
        state.mode = modeParam;
        el.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === modeParam));
        resetSongState();
        if (modeParam === 'demo') startPlayback();
      }
      return;
    }

    // Levels / home screen
    const levelMatch = path.match(/^\/level\/([1-6])$/);
    const lvl = levelMatch ? levelMatch[1] : (params.get('level') || 'all');
    const comp = params.get('comp') || 'all';
    state.filterLevel = ['all', '1', '2', '3', '4', '5', '6'].includes(lvl) ? lvl : 'all';
    state.filterComp = ['all', 'white-keys', 'two-hands', 'chords', 'black-keys', 'uploaded'].includes(comp) ? comp : 'all';
    syncFilterChipUI();
    showView('map');
  } finally {
    isApplyingRoute = false;
  }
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
  syncUrl();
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

function setVisualMode(mode) {
  state.visualMode = mode === 'staff' ? 'staff' : 'highway';
  try {
    localStorage.setItem(VISUAL_MODE_KEY, state.visualMode);
  } catch (_) {}
  if (el.stageWrap) {
    el.stageWrap.classList.toggle('staff-mode', state.visualMode === 'staff');
  }
  el.viewToggleBtns.forEach((b) => {
    b.classList.toggle('active', b.dataset.viewMode === state.visualMode);
  });
  state.particles = [];
  if (state.view === 'studio') {
    measureCanvasAndKeys();
    renderFrame();
  }
  syncUrl({ replace: true });
}

function setKeyboardVisible(visible) {
  state.showKeyboard = Boolean(visible);
  try {
    localStorage.setItem(SHOW_KEYBOARD_KEY, String(state.showKeyboard));
  } catch (_) {}
  if (el.stageFrame) {
    el.stageFrame.classList.toggle('keyboard-hidden', !state.showKeyboard);
  }
  if (el.btnKeyboard) {
    el.btnKeyboard.classList.toggle('active', state.showKeyboard);
  }
  if (state.view === 'studio') {
    requestAnimationFrame(() => {
      measureCanvasAndKeys();
      renderFrame();
    });
  }
  syncUrl({ replace: true });
}

function setMode(mode) {
  state.mode = mode;
  el.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  resetSongState();
  syncUrl({ replace: true });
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

function spawnHitParticles(midi, color = '#f6c453', hand = 'R') {
  const rect = el.canvas.getBoundingClientRect();
  let cx;
  let cy;
  if (state.visualMode === 'staff') {
    const layout = getStaffLayout(rect.width, rect.height);
    const staff = hand === 'L' ? 'bass' : 'treble';
    const info = midiToDiatonicInfo(midi);
    cx = layout.playheadX;
    cy = diatonicToY(info.step, staff, layout);
  } else {
    const geom = state.keyGeometry.get(midi);
    if (!geom) return;
    cx = geom.x + geom.w / 2;
    cy = rect.height - 14;
  }

  for (let i = 0; i < 12; i++) {
    const angle = state.visualMode === 'staff'
      ? Math.random() * Math.PI * 2
      : Math.PI + (Math.random() - 0.5) * Math.PI;
    const speed = state.visualMode === 'staff'
      ? 1.2 + Math.random() * 3.2
      : 1.6 + Math.random() * 4.2;
    state.particles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (state.visualMode === 'staff' ? 0.3 : 1.2),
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
    spawnHitParticles(midi, match.hand === 'L' ? '#58cfcf' : '#f6c453', match.hand);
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
    spawnHitParticles(midi, best.hand === 'L' ? '#58cfcf' : '#f6c453', best.hand);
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
            spawnHitParticles(n.midi, n.hand === 'L' ? '#58cfcf' : '#f6c453', n.hand);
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
  if (state.visualMode === 'staff') {
    renderStaffFrame();
  } else {
    renderHighwayFrame();
  }
}

function renderHighwayFrame() {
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

  updateAndDrawParticles(0.14);
}

// ---------- GRAND STAFF (SHEET MUSIC) RENDERER ----------
const SEMITONE_TO_DIATONIC = [
  { letter: 0, sharp: false, name: 'C' },  // C
  { letter: 0, sharp: true,  name: 'C#' }, // C#
  { letter: 1, sharp: false, name: 'D' },  // D
  { letter: 1, sharp: true,  name: 'D#' }, // D#
  { letter: 2, sharp: false, name: 'E' },  // E
  { letter: 3, sharp: false, name: 'F' },  // F
  { letter: 3, sharp: true,  name: 'F#' }, // F#
  { letter: 4, sharp: false, name: 'G' },  // G
  { letter: 4, sharp: true,  name: 'G#' }, // G#
  { letter: 5, sharp: false, name: 'A' },  // A
  { letter: 5, sharp: true,  name: 'A#' }, // A#
  { letter: 6, sharp: false, name: 'B' },  // B
];

function midiToDiatonicInfo(midi) {
  const octave = Math.floor(midi / 12) - 1;
  const semi = ((midi % 12) + 12) % 12;
  const entry = SEMITONE_TO_DIATONIC[semi];
  // Diatonic step relative to Middle C (C4 = 0)
  return {
    step: (octave - 4) * 7 + entry.letter,
    sharp: entry.sharp,
    name: entry.name,
    octave,
  };
}

function getStaffLayout(w, h) {
  const lineGap = Math.max(9.0, Math.min(11.5, (h - 118) / 13.5));
  const halfGap = lineGap / 2;
  const staffHeight = lineGap * 4;
  // Reserve space at top for view toggle/legend and treble clef ascender, bottom for pedal lane + prompt
  const topMargin = Math.max(68, h * 0.23);
  const trebleTop = topMargin;
  const trebleBottom = trebleTop + staffHeight;
  const interStaffGap = Math.max(lineGap * 3.4, 38);
  const bassTop = trebleBottom + interStaffGap;
  const bassBottom = bassTop + staffHeight;
  const headerX = 28;
  const headerWidth = 92;
  const playheadX = headerX + headerWidth + Math.min(64, Math.max(40, w * 0.06));
  const pxPerBeat = Math.max(56, Math.min(82, (w - playheadX - 30) / 7.5));
  const pedalLaneY = Math.min(h - 44, bassBottom + Math.max(20, lineGap * 1.9));

  return {
    w,
    h,
    lineGap,
    halfGap,
    trebleTop,
    trebleBottom,
    bassTop,
    bassBottom,
    headerX,
    headerWidth,
    playheadX,
    pxPerBeat,
    pedalLaneY,
  };
}

function diatonicToY(step, staff, layout) {
  if (staff === 'treble') {
    // Bottom line of treble staff is E4 (step 2)
    return layout.trebleBottom - (step - 2) * layout.halfGap;
  }
  // Bottom line of bass staff is G2 (step -10)
  return layout.bassBottom - (step - -10) * layout.halfGap;
}

function drawTrebleClef(x, layout) {
  const g = layout.lineGap;
  const gLineY = layout.trebleBottom - g; // G4 line (2nd from bottom)
  ctx.save();
  ctx.translate(x, gLineY);
  const s = g / 10.5;
  ctx.scale(s, s);
  ctx.strokeStyle = '#241f1a';
  ctx.fillStyle = '#241f1a';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Inner spiral around G line
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.bezierCurveTo(-11, 7, -11, -11, 2, -11);
  ctx.bezierCurveTo(13, -11, 13, 9, 0, 10);
  ctx.bezierCurveTo(-15, 11, -16, -15, -2, -26);
  ctx.bezierCurveTo(10, -35, 10, -49, 3, -50);
  ctx.bezierCurveTo(-2, -50, -3, -38, -1, -24);
  ctx.lineTo(4, 21);
  ctx.bezierCurveTo(5, 29, -4, 31, -7, 25);
  ctx.stroke();

  // Bottom curl ball
  ctx.beginPath();
  ctx.arc(-6.5, 23.5, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBassClef(x, layout) {
  const g = layout.lineGap;
  const fLineY = layout.bassTop + g; // F3 line (2nd from top)
  ctx.save();
  ctx.translate(x, fLineY);
  const s = g / 10.5;
  ctx.scale(s, s);
  ctx.fillStyle = '#241f1a';
  ctx.strokeStyle = '#241f1a';
  ctx.lineCap = 'round';

  // Starting dot on F line
  ctx.beginPath();
  ctx.arc(-6, -1, 4.4, 0, Math.PI * 2);
  ctx.fill();

  // Main sweeping hook
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(-7, -2);
  ctx.bezierCurveTo(-6, -13, 12, -13, 12, 1);
  ctx.bezierCurveTo(12, 14, -2, 23, -10, 27);
  ctx.stroke();

  // Two dots flanking the F line
  ctx.beginPath();
  ctx.arc(17.5, -5.2, 2.2, 0, Math.PI * 2);
  ctx.arc(17.5, 5.2, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGrandBrace(x, topY, bottomY) {
  const midY = (topY + bottomY) / 2;
  const span = bottomY - topY;
  ctx.save();
  ctx.strokeStyle = '#2d2620';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 2, topY);
  ctx.bezierCurveTo(x - 10, topY + span * 0.08, x - 3, midY - span * 0.14, x - 13, midY);
  ctx.bezierCurveTo(x - 3, midY + span * 0.14, x - 10, bottomY - span * 0.08, x + 2, bottomY);
  ctx.stroke();
  ctx.restore();
}

function drawTimeSignature(x, layout, beatsPerMeasure) {
  const g = layout.lineGap;
  ctx.save();
  ctx.fillStyle = '#241f1a';
  ctx.font = `700 ${Math.round(g * 2.15)}px "Fraunces", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Treble staff
  ctx.fillText(String(beatsPerMeasure), x, layout.trebleTop + g * 1.05);
  ctx.fillText('4', x, layout.trebleTop + g * 3.05);

  // Bass staff
  ctx.fillText(String(beatsPerMeasure), x, layout.bassTop + g * 1.05);
  ctx.fillText('4', x, layout.bassTop + g * 3.05);
  ctx.restore();
}

function drawLedgerLines(x, step, staff, layout, color) {
  const halfW = layout.lineGap * 0.92;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();

  if (staff === 'treble') {
    // Below E4 (step 2): ledger lines at even steps <= 0 (C4=0, A3=-2, ...)
    for (let s = 0; s >= step; s -= 2) {
      const y = diatonicToY(s, staff, layout);
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
    }
    // Above F5 (step 10): ledger lines at even steps >= 12 (A5=12, C6=14, ...)
    for (let s = 12; s <= step; s += 2) {
      const y = diatonicToY(s, staff, layout);
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
    }
  } else {
    // Above A3 (step -2): ledger lines at even steps >= 0 (C4=0, E4=2, ...)
    for (let s = 0; s <= step; s += 2) {
      const y = diatonicToY(s, staff, layout);
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
    }
    // Below G2 (step -10): ledger lines at even steps <= -12 (E2=-12, ...)
    for (let s = -12; s >= step; s -= 2) {
      const y = diatonicToY(s, staff, layout);
      ctx.moveTo(x - halfW, y);
      ctx.lineTo(x + halfW, y);
    }
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Renders optional sustain pedal markings in the reserved lane beneath the bass staff.
 * Expects song.pedals items shaped as: { start: beat, end: beat, type: 'sustain' }
 */
function drawPedalMarkings(layout, startBeat, endBeat) {
  const pedals = state.currentSong.pedals;
  if (!Array.isArray(pedals) || pedals.length === 0) return;

  const y = layout.pedalLaneY;
  ctx.save();
  ctx.strokeStyle = '#4c433a';
  ctx.fillStyle = '#4c433a';
  ctx.lineWidth = 1.4;
  ctx.font = 'italic 600 13px "Fraunces", Georgia, serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  for (const p of pedals) {
    if (p.end < startBeat || p.start > endBeat) continue;
    const x1 = Math.max(layout.headerX + layout.headerWidth, layout.playheadX + (p.start - state.beat) * layout.pxPerBeat);
    const x2 = Math.min(layout.w - 8, layout.playheadX + (p.end - state.beat) * layout.pxPerBeat);
    if (x2 <= x1 + 6) continue;

    if (p.start >= startBeat - 0.1) {
      ctx.fillText('Ped.', x1 - 4, y - 2);
    }
    ctx.beginPath();
    ctx.moveTo(x1 + (p.start >= startBeat - 0.1 ? 24 : 0), y + 5);
    ctx.lineTo(x2, y + 5);
    if (p.end <= endBeat + 0.1) {
      ctx.lineTo(x2, y - 3);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function renderStaffFrame() {
  const rect = el.canvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  if (w === 0 || h === 0) return;

  ctx.clearRect(0, 0, w, h);

  const layout = getStaffLayout(w, h);
  const { lineGap, trebleTop, trebleBottom, bassTop, bassBottom, headerX, headerWidth, playheadX, pxPerBeat } = layout;

  const totalBeats = getSongDurationBeats(state.currentSong);
  const beatsPerBar = state.currentSong.beatsPerMeasure;
  const visibleBeatsBehind = (playheadX - (headerX + headerWidth)) / pxPerBeat;
  const visibleBeatsAhead = (w - playheadX) / pxPerBeat;
  const startBeat = Math.max(0, state.beat - visibleBeatsBehind - 1);
  const endBeat = Math.min(totalBeats + 1, state.beat + visibleBeatsAhead + 1);

  // Subtle parchment vignette edge
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, '#fcf8f1');
  bgGrad.addColorStop(1, '#f3ecdf');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Staff horizontal lines (drawn full width from headerX to right edge)
  ctx.strokeStyle = 'rgba(42, 35, 29, 0.34)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const ty = trebleTop + i * lineGap;
    ctx.moveTo(headerX, ty);
    ctx.lineTo(w - 14, ty);
    const by = bassTop + i * lineGap;
    ctx.moveTo(headerX, by);
    ctx.lineTo(w - 14, by);
  }
  ctx.stroke();

  // Subtle beat guide lines & measure barlines (clipped to scrolling music area)
  const clipLeft = headerX + headerWidth - 4;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft, 0, w - clipLeft, h);
  ctx.clip();

  const firstIntBeat = Math.max(0, Math.floor(startBeat));
  const lastIntBeat = Math.min(totalBeats, Math.ceil(endBeat));
  for (let b = firstIntBeat; b <= lastIntBeat; b++) {
    const x = playheadX + (b - state.beat) * pxPerBeat;
    const isBar = b % beatsPerBar === 0;
    if (isBar) {
      ctx.strokeStyle = 'rgba(42, 35, 29, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, trebleTop);
      ctx.lineTo(x, bassBottom);
      ctx.stroke();

      // Bar number above treble staff
      ctx.fillStyle = 'rgba(76, 67, 58, 0.62)';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(b / beatsPerBar + 1), x + 4, trebleTop - 6);
    } else {
      ctx.strokeStyle = 'rgba(42, 35, 29, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, trebleTop);
      ctx.lineTo(x, trebleBottom);
      ctx.moveTo(x, bassTop);
      ctx.lineTo(x, bassBottom);
      ctx.stroke();
    }
  }

  // Golden playhead line across both staves
  ctx.save();
  const glowGrad = ctx.createLinearGradient(playheadX - 18, 0, playheadX + 18, 0);
  glowGrad.addColorStop(0, 'rgba(235, 163, 60, 0)');
  glowGrad.addColorStop(0.5, 'rgba(235, 163, 60, 0.22)');
  glowGrad.addColorStop(1, 'rgba(235, 163, 60, 0)');
  ctx.fillStyle = glowGrad;
  ctx.fillRect(playheadX - 18, trebleTop - 10, 36, bassBottom - trebleTop + 20);

  ctx.strokeStyle = '#d4901f';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(playheadX, trebleTop - 10);
  ctx.lineTo(playheadX, bassBottom + 10);
  ctx.stroke();
  ctx.restore();

  // Optional pedal markings lane under bass staff
  drawPedalMarkings(layout, startBeat, endBeat);

  // Filter visible notes and detect tight seconds within simultaneous chords
  const visibleNotes = getActiveNotes().filter(
    (n) => n.time + n.dur >= startBeat - 0.5 && n.time <= endBeat + 0.5
  );

  // Group by rounded time & staff to offset adjacent seconds cleanly
  const noteOffsets = new Map();
  const groups = new Map();
  for (const n of visibleNotes) {
    const key = `${Math.round(n.time * 12)}-${n.hand === 'L' ? 'L' : 'R'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.midi - b.midi);
    for (let i = 1; i < group.length; i++) {
      const prevStep = midiToDiatonicInfo(group[i - 1].midi).step;
      const currStep = midiToDiatonicInfo(group[i].midi).step;
      if (currStep - prevStep === 1 && !noteOffsets.has(group[i - 1].id)) {
        noteOffsets.set(group[i].id, lineGap * 0.95);
      }
    }
  }

  // Draw notes
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
  const rx = lineGap * 0.58;
  const ry = lineGap * 0.44;

  for (const n of visibleNotes) {
    const status = state.noteStates.get(n.id);
    const staff = n.hand === 'L' ? 'bass' : 'treble';
    const info = midiToDiatonicInfo(n.midi);
    const baseX = playheadX + (n.time - state.beat) * pxPerBeat;
    const x = baseX + (noteOffsets.get(n.id) || 0);
    const y = diatonicToY(info.step, staff, layout);

    const isWaiting = state.waitingGroup.some((wItem) => wItem.id === n.id && !state.waitingMatched.has(n.id));

    let color;
    let alpha = 1;
    if (status === 'hit') {
      color = '#c79222';
      alpha = 0.34;
    } else if (status === 'missed') {
      color = '#7e7066';
      alpha = 0.42;
    } else {
      color = n.hand === 'L' ? '#257f7f' : '#d9573f';
    }

    const isWhole = n.dur >= 3.5;
    const isHalf = n.dur >= 1.75 && !isWhole;
    const isEighth = n.dur < 0.75;
    const isDotted = (n.dur >= 1.3 && n.dur < 1.75) || (n.dur >= 2.75 && n.dur < 3.5);
    const hasStem = !isWhole;
    const middleStep = staff === 'treble' ? 6 : -6;
    const stemUp = info.step < middleStep;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Waiting note halo
    if (isWaiting) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, lineGap * (1.05 + pulse * 0.25), 0, Math.PI * 2);
      ctx.fillStyle = n.hand === 'L' ? 'rgba(37, 127, 127, 0.18)' : 'rgba(217, 87, 63, 0.18)';
      ctx.fill();
      ctx.strokeStyle = n.hand === 'L' ? 'rgba(37, 127, 127, 0.55)' : 'rgba(217, 87, 63, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // Subtle sustain tail bar behind active/future notes > 0.75 beat so held duration reads effortlessly
    if (n.dur >= 0.75 && status !== 'hit') {
      const tailLen = Math.max(0, n.dur * pxPerBeat - rx * 1.3);
      if (tailLen > 6) {
        ctx.save();
        ctx.globalAlpha = alpha * 0.18;
        ctx.fillStyle = color;
        roundRect(ctx, x + rx * 0.65, y - ry * 0.45, tailLen, ry * 0.9, 3);
        ctx.fill();
        ctx.restore();
      }
    }

    // Ledger lines if outside staff
    drawLedgerLines(x, info.step, staff, layout, color);

    // Sharp accidental
    if (info.sharp) {
      ctx.fillStyle = color;
      ctx.font = `700 ${Math.round(lineGap * 1.35)}px Georgia, serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('♯', x - rx - 3, y + 0.5);
    }

    // Notehead (tilted classic oval)
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.24);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    if (isWhole || isHalf) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();

    // Augmentation dot
    if (isDotted) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + rx + 5, y - (info.step % 2 === 0 ? lineGap * 0.25 : 0), 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stem & eighth-note flag
    if (hasStem) {
      const stemLen = lineGap * 3.1;
      const sx = stemUp ? x + rx - 1.1 : x - rx + 1.1;
      const syStart = y;
      const syEnd = stemUp ? y - stemLen : y + stemLen;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(sx, syStart);
      ctx.lineTo(sx, syEnd);
      ctx.stroke();

      if (isEighth) {
        ctx.beginPath();
        if (stemUp) {
          ctx.moveTo(sx, syEnd);
          ctx.bezierCurveTo(sx + lineGap * 0.85, syEnd + lineGap * 0.5, sx + lineGap * 0.75, syEnd + lineGap * 1.4, sx + lineGap * 0.25, syEnd + lineGap * 1.8);
        } else {
          ctx.moveTo(sx, syEnd);
          ctx.bezierCurveTo(sx + lineGap * 0.85, syEnd - lineGap * 0.5, sx + lineGap * 0.75, syEnd - lineGap * 1.4, sx + lineGap * 0.25, syEnd - lineGap * 1.8);
        }
        ctx.stroke();
      }
    }

    // Optional note-name label with soft parchment halo for crisp legibility over lines/playhead
    if (state.showLabels && status !== 'hit') {
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelOffset = stemUp ? ry + 11 : -ry - 10;
      const ly = y + labelOffset;
      const labelW = ctx.measureText(info.name).width + 6;
      ctx.fillStyle = 'rgba(250, 245, 236, 0.9)';
      roundRect(ctx, x - labelW / 2, ly - 6, labelW, 12, 3);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillText(info.name, x, ly);
    }

    ctx.restore();
  }

  ctx.restore(); // end scrolling clip

  // Fixed left clef header backing so scrolling notes disappear cleanly behind clefs
  ctx.fillStyle = '#faf5ec';
  ctx.fillRect(0, 0, headerX + headerWidth - 4, h);
  // Soft fade edge behind clefs
  const edgeFade = ctx.createLinearGradient(headerX + headerWidth - 4, 0, headerX + headerWidth + 12, 0);
  edgeFade.addColorStop(0, 'rgba(250, 245, 236, 0.92)');
  edgeFade.addColorStop(1, 'rgba(250, 245, 236, 0)');
  ctx.fillStyle = edgeFade;
  ctx.fillRect(headerX + headerWidth - 4, 0, 16, h);

  // Re-draw staff lines over the header area cleanly
  ctx.strokeStyle = 'rgba(42, 35, 29, 0.34)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const ty = trebleTop + i * lineGap;
    ctx.moveTo(headerX, ty);
    ctx.lineTo(headerX + headerWidth + 2, ty);
    const by = bassTop + i * lineGap;
    ctx.moveTo(headerX, by);
    ctx.lineTo(headerX + headerWidth + 2, by);
  }
  ctx.stroke();

  // Connecting left barline + grand brace
  ctx.strokeStyle = '#2d2620';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(headerX, trebleTop);
  ctx.lineTo(headerX, bassBottom);
  ctx.stroke();
  drawGrandBrace(headerX - 2, trebleTop, bassBottom);

  // Clefs & Time Signature
  drawTrebleClef(headerX + 26, layout);
  drawBassClef(headerX + 24, layout);
  drawTimeSignature(headerX + 66, layout, beatsPerBar);

  // Hit particles
  updateAndDrawParticles(0.05);
}

function updateAndDrawParticles(gravity) {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += gravity;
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

function rmsToMeterPct(rms) {
  return Math.max(0, Math.min(100, Math.sqrt(Math.max(0, rms) / 0.12) * 100));
}

function applyMicSensitivity(value) {
  const v = Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0.65));
  audio.setMicSensitivity(v);
  try {
    localStorage.setItem(MIC_SENS_KEY, String(v));
  } catch (_) {}
  if (el.micSensSlider && Number(el.micSensSlider.value) !== v) {
    el.micSensSlider.value = String(v);
  }
  if (el.micSensValue) {
    el.micSensValue.textContent = `${Math.round(v * 100)}%`;
  }
  if (el.micGateMarker) {
    el.micGateMarker.style.left = `${rmsToMeterPct(audio.micSensitivity)}%`;
  }
}

function updateMicReadout(info) {
  const gate = typeof info.gate === 'number' ? info.gate : audio.micSensitivity;
  if (el.micGateMarker) {
    el.micGateMarker.style.left = `${rmsToMeterPct(gate)}%`;
  }
  if (!info.active) {
    el.micMeterFill.style.width = '0%';
    el.micMeterFill.classList.remove('above-gate');
    el.micNote.textContent = '--';
    el.micCents.textContent = '0¢';
    return;
  }
  el.micMeterFill.style.width = `${rmsToMeterPct(info.rms)}%`;
  el.micMeterFill.classList.toggle('above-gate', info.rms >= gate);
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
    syncUrl({ replace: true });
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
    syncUrl({ replace: true });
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
  applyMicSensitivity(parseFloat(e.target.value));
});
el.micSensSlider.addEventListener('change', (e) => {
  applyMicSensitivity(parseFloat(e.target.value));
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

el.viewToggleBtns.forEach((btn) => {
  btn.addEventListener('click', () => setVisualMode(btn.dataset.viewMode));
});

el.btnPlay.addEventListener('click', togglePlayback);
el.btnRestart.addEventListener('click', () => {
  resetSongState();
  startPlayback();
});

el.tempoSlider.addEventListener('input', (e) => {
  state.tempoPct = parseInt(e.target.value, 10);
  updateTempoUi();
  syncUrl({ replace: true });
});

el.handBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.handFilter = btn.dataset.hand;
    el.handBtns.forEach((b) => b.classList.toggle('active', b === btn));
    resetSongState();
    syncUrl({ replace: true });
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

el.btnKeyboard.addEventListener('click', () => {
  setKeyboardVisible(!state.showKeyboard);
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
  syncUrl({ replace: true });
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
window.addEventListener('hashchange', applyRouteFromHash);
el.piano.setPcLabels(MIDI_TO_PC_LABEL);
try {
  const savedSens = localStorage.getItem(MIC_SENS_KEY);
  applyMicSensitivity(savedSens !== null ? parseFloat(savedSens) : parseFloat(el.micSensSlider.value));
} catch (_) {
  applyMicSensitivity(0.65);
}
isApplyingRoute = true;
setVisualMode(state.visualMode);
setKeyboardVisible(state.showKeyboard);
loadSong(SONGS[0], false);
isApplyingRoute = false;
applyRouteFromHash();
if (!window.location.hash) {
  syncUrl({ replace: true });
}
requestAnimationFrame(tick);
