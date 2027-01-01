/**
 * KeyQuest Song Library, Complexity Analyzer & Standard MIDI File Parser
 * - 18 public-domain & original piano pieces spanning Levels 1–6
 * - analyzeSongDifficulty(notes, bpm) computes a 0–100 Piano Difficulty Index,
 *   auto-maps any song to Level 1–6, and tags competencies.
 * - Pure-JS Standard MIDI File (.mid) parser for user-uploaded songs.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const LEVEL_META = {
  1: { name: 'First Spark', label: 'Level 1', difficulty: 'Easy' },
  2: { name: 'Starlight Trail', label: 'Level 2', difficulty: 'Easy' },
  3: { name: 'Rhythm Pulse', label: 'Level 3', difficulty: 'Easy' },
  4: { name: 'Two-Hand Harmony', label: 'Level 4', difficulty: 'Medium' },
  5: { name: 'Black Key Magic', label: 'Level 5', difficulty: 'Medium' },
  6: { name: 'Boss Stage', label: 'Level 6', difficulty: 'Hard' },
};

export function noteToMidi(note) {
  if (typeof note === 'number') return note;
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(note.trim());
  if (!match) return 60;
  let idx = NOTE_NAMES.indexOf(match[1]);
  if (match[2] === '#') idx += 1;
  if (match[2] === 'b') idx -= 1;
  const octave = parseInt(match[3], 10);
  return (octave + 1) * 12 + idx;
}

export function midiToNoteName(midi) {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function isBlackKey(midi) {
  const mod = ((midi % 12) + 12) % 12;
  return mod === 1 || mod === 3 || mod === 6 || mod === 8 || mod === 10;
}

function compileNotes(raw) {
  return raw
    .map(([n, time, dur, hand = 'R'], idx) => ({
      id: `${idx}-${n}-${time}`,
      midi: noteToMidi(n),
      name: typeof n === 'string' ? n : midiToNoteName(n),
      time,
      dur,
      hand,
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);
}

/**
 * Automatic Piano Difficulty & Competency Analyzer
 * Computes a weighted 0–100 score from real musical features and maps to Level 1–6.
 */
export function analyzeSongDifficulty(notes, bpm = 100) {
  if (!notes || notes.length === 0) {
    return {
      score: 0,
      level: 1,
      difficulty: 'Easy',
      competencies: ['white-keys'],
      tags: ['White keys only'],
      breakdown: {
        blackKeyPct: 0,
        avgNps: 0,
        peakNps: 0,
        maxPolyphony: 1,
        chordPct: 0,
        hasBothHands: false,
        maxLeap: 0,
        rangeSemitones: 0,
        syncopationPct: 0,
      },
    };
  }

  const total = notes.length;
  const beatsPerSec = Math.max(0.4, bpm / 60);
  const firstBeat = notes[0].time;
  const lastBeat = Math.max(...notes.map((n) => n.time + n.dur));
  const durationSec = Math.max(1, (lastBeat - firstBeat) / beatsPerSec);

  // 1. Black key ratio
  const blackCount = notes.filter((n) => isBlackKey(n.midi)).length;
  const blackKeyRatio = blackCount / total;

  // 2. Average & peak notes per second (4-beat sliding window)
  const avgNps = total / durationSec;
  let peakNps = avgNps;
  const winBeats = 4;
  const winSec = winBeats / beatsPerSec;
  let left = 0;
  for (let right = 0; right < total; right++) {
    while (notes[right].time - notes[left].time > winBeats) left++;
    const nps = (right - left + 1) / Math.max(0.5, winSec);
    if (nps > peakNps) peakNps = nps;
  }

  // 3. Polyphony & chords (group notes within 0.08 beats)
  const groups = [];
  for (const n of notes) {
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(n.time - prev.time) <= 0.08) {
      prev.notes.push(n);
    } else {
      groups.push({ time: n.time, notes: [n] });
    }
  }
  const maxPolyphony = Math.max(...groups.map((g) => g.notes.length));
  const chordGroups = groups.filter((g) => g.notes.length >= 2).length;
  const chordRatio = chordGroups / Math.max(1, groups.length);

  // 4. Hands & independence
  const hasRight = notes.some((n) => n.hand === 'R');
  const hasLeft = notes.some((n) => n.hand === 'L');
  const hasBothHands = hasRight && hasLeft;
  const bothHandGroups = groups.filter(
    (g) => g.notes.some((n) => n.hand === 'R') && g.notes.some((n) => n.hand === 'L')
  ).length;
  const independenceRatio = hasBothHands ? bothHandGroups / Math.max(1, groups.length) : 0;

  // 5. Pitch range & max leap (within same hand)
  const midis = notes.map((n) => n.midi);
  const rangeSemitones = Math.max(...midis) - Math.min(...midis);
  let maxLeap = 0;
  for (const hand of ['R', 'L']) {
    const handNotes = notes.filter((n) => n.hand === hand);
    for (let i = 1; i < handNotes.length; i++) {
      if (handNotes[i].time - handNotes[i - 1].time > 0.08) {
        const leap = Math.abs(handNotes[i].midi - handNotes[i - 1].midi);
        if (leap > maxLeap) maxLeap = leap;
      }
    }
  }

  // 6. Rhythmic complexity (off-beat / dotted / eighth / sixteenth notes)
  const offBeatCount = notes.filter((n) => {
    const frac = Math.abs((n.time % 1) - Math.round(n.time % 1));
    return frac > 0.09;
  }).length;
  const syncopationRatio = offBeatCount / total;

  // Weighted Piano Difficulty Index (0–100)
  const rawScore =
    Math.min(1, blackKeyRatio / 0.25) * 20 +
    Math.min(1, avgNps / 4.5) * 16 +
    Math.min(1, peakNps / 6.0) * 10 +
    Math.min(1, (maxPolyphony - 1) / 3) * 12 +
    Math.min(1, chordRatio / 0.45) * 10 +
    (hasBothHands ? 11 + Math.min(1, independenceRatio / 0.4) * 5 : 0) +
    Math.min(1, Math.max(0, maxLeap - 4) / 10) * 8 +
    Math.min(1, syncopationRatio / 0.5) * 8;

  const score = Math.max(4, Math.min(100, Math.round(rawScore)));

  let level = 1;
  if (score >= 72) level = 6;
  else if (score >= 55) level = 5;
  else if (score >= 38) level = 4;
  else if (score >= 24) level = 3;
  else if (score >= 13) level = 2;

  const difficulty = level <= 3 ? 'Easy' : level <= 5 ? 'Medium' : 'Hard';

  // Competency keys (used for filter chips) + friendly display tags
  const competencies = [];
  const tags = [];

  if (blackCount === 0) {
    competencies.push('white-keys');
    tags.push('White keys');
  } else {
    competencies.push('black-keys');
    tags.push('Black keys');
  }

  if (hasBothHands) {
    competencies.push('two-hands');
    tags.push('Both hands');
  } else {
    competencies.push('one-hand');
    tags.push(hasLeft ? 'Left hand' : 'Right hand');
  }

  if (maxPolyphony >= 2 && chordRatio >= 0.12) {
    competencies.push('chords');
    tags.push(maxPolyphony >= 3 ? 'Full chords' : 'Dyads');
  }

  if (rangeSemitones <= 7 && !hasBothHands) {
    competencies.push('5-finger');
    tags.push('5-finger');
  } else if (maxLeap >= 8) {
    competencies.push('big-leaps');
    tags.push('Big leaps');
  }

  if (syncopationRatio >= 0.25) {
    competencies.push('rhythm');
    tags.push('Syncopated');
  }

  if (peakNps >= 3.6) {
    competencies.push('fast-runs');
    tags.push('Fast runs');
  }

  return {
    score,
    level,
    difficulty,
    competencies,
    tags: tags.slice(0, 3),
    breakdown: {
      blackKeyPct: Math.round(blackKeyRatio * 100),
      avgNps: Number(avgNps.toFixed(1)),
      peakNps: Number(peakNps.toFixed(1)),
      maxPolyphony,
      chordPct: Math.round(chordRatio * 100),
      hasBothHands,
      maxLeap,
      rangeSemitones,
      syncopationPct: Math.round(syncopationRatio * 100),
    },
  };
}

/**
 * Curated Starter Library: 18 songs across Levels 1–6 (3 per level)
 */
const RAW_SONGS = [
  // ---------- LEVEL 1: FIRST SPARK ----------
  {
    id: 'hot-cross-buns',
    level: 1,
    title: 'Hot Cross Buns',
    composer: 'Traditional',
    category: 'Kids',
    bpm: 92,
    beatsPerMeasure: 4,
    description: 'Your very first melody using just three white keys: E, D, and C.',
    coachIntro: 'Keep your right fingers gently curved over C4, D4, and E4. You barely have to move your hand!',
    notes: compileNotes([
      ['E4', 0, 0.9, 'R'], ['D4', 1, 0.9, 'R'], ['C4', 2, 1.8, 'R'],
      ['E4', 4, 0.9, 'R'], ['D4', 5, 0.9, 'R'], ['C4', 6, 1.8, 'R'],
      ['C4', 8, 0.45, 'R'], ['C4', 8.5, 0.45, 'R'], ['C4', 9, 0.45, 'R'], ['C4', 9.5, 0.45, 'R'],
      ['D4', 10, 0.45, 'R'], ['D4', 10.5, 0.45, 'R'], ['D4', 11, 0.45, 'R'], ['D4', 11.5, 0.45, 'R'],
      ['E4', 12, 0.9, 'R'], ['D4', 13, 0.9, 'R'], ['C4', 14, 1.9, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 55] },
      { time: 4, dur: 4, midi: [48, 55] },
      { time: 8, dur: 4, midi: [43, 50] },
      { time: 12, dur: 4, midi: [48, 55] },
    ],
  },
  {
    id: 'mary-lamb',
    level: 1,
    title: 'Mary Had a Little Lamb',
    composer: 'Traditional',
    category: 'Kids',
    bpm: 100,
    beatsPerMeasure: 4,
    description: 'Four white keys (C through G) with repeated notes to practice clean finger bounce.',
    coachIntro: 'Use finger 3 on E4, 2 on D4, 1 on C4, and 5 on G4. Keep your wrist soft and relaxed!',
    notes: compileNotes([
      ['E4', 0, 0.9, 'R'], ['D4', 1, 0.9, 'R'], ['C4', 2, 0.9, 'R'], ['D4', 3, 0.9, 'R'],
      ['E4', 4, 0.9, 'R'], ['E4', 5, 0.9, 'R'], ['E4', 6, 1.8, 'R'],
      ['D4', 8, 0.9, 'R'], ['D4', 9, 0.9, 'R'], ['D4', 10, 1.8, 'R'],
      ['E4', 12, 0.9, 'R'], ['G4', 13, 0.9, 'R'], ['G4', 14, 1.8, 'R'],
      ['E4', 16, 0.9, 'R'], ['D4', 17, 0.9, 'R'], ['C4', 18, 0.9, 'R'], ['D4', 19, 0.9, 'R'],
      ['E4', 20, 0.9, 'R'], ['E4', 21, 0.9, 'R'], ['E4', 22, 0.9, 'R'], ['E4', 23, 0.9, 'R'],
      ['D4', 24, 0.9, 'R'], ['D4', 25, 0.9, 'R'], ['E4', 26, 0.9, 'R'], ['D4', 27, 0.9, 'R'],
      ['C4', 28, 3.6, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 52, 55] },
      { time: 4, dur: 4, midi: [48, 52, 55] },
      { time: 8, dur: 4, midi: [43, 47, 50] },
      { time: 12, dur: 4, midi: [48, 52, 55] },
      { time: 16, dur: 4, midi: [48, 52, 55] },
      { time: 20, dur: 4, midi: [48, 52, 55] },
      { time: 24, dur: 4, midi: [43, 47, 50] },
      { time: 28, dur: 4, midi: [48, 52, 55] },
    ],
  },
  {
    id: 'ode-to-joy',
    level: 1,
    title: 'Ode to Joy',
    composer: 'L. v. Beethoven',
    category: 'Classical',
    bpm: 100,
    beatsPerMeasure: 4,
    description: 'Start with just five white keys (C through G). Great for building confidence and steady rhythm.',
    coachIntro: 'Rest your right thumb on C4 and let one finger cover each white key up to G4. Keep it relaxed!',
    notes: compileNotes([
      ['E4', 0, 0.9, 'R'], ['E4', 1, 0.9, 'R'], ['F4', 2, 0.9, 'R'], ['G4', 3, 0.9, 'R'],
      ['G4', 4, 0.9, 'R'], ['F4', 5, 0.9, 'R'], ['E4', 6, 0.9, 'R'], ['D4', 7, 0.9, 'R'],
      ['C4', 8, 0.9, 'R'], ['C4', 9, 0.9, 'R'], ['D4', 10, 0.9, 'R'], ['E4', 11, 0.9, 'R'],
      ['E4', 12, 1.4, 'R'], ['D4', 13.5, 0.45, 'R'], ['D4', 14, 1.8, 'R'],
      ['E4', 16, 0.9, 'R'], ['E4', 17, 0.9, 'R'], ['F4', 18, 0.9, 'R'], ['G4', 19, 0.9, 'R'],
      ['G4', 20, 0.9, 'R'], ['F4', 21, 0.9, 'R'], ['E4', 22, 0.9, 'R'], ['D4', 23, 0.9, 'R'],
      ['C4', 24, 0.9, 'R'], ['C4', 25, 0.9, 'R'], ['D4', 26, 0.9, 'R'], ['E4', 27, 0.9, 'R'],
      ['D4', 28, 1.4, 'R'], ['C4', 29.5, 0.45, 'R'], ['C4', 30, 1.9, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 55] },
      { time: 4, dur: 4, midi: [43, 50] },
      { time: 8, dur: 4, midi: [48, 55] },
      { time: 12, dur: 4, midi: [43, 50] },
      { time: 16, dur: 4, midi: [48, 55] },
      { time: 20, dur: 4, midi: [43, 50] },
      { time: 24, dur: 4, midi: [45, 52] },
      { time: 28, dur: 4, midi: [48, 55] },
    ],
  },

  // ---------- LEVEL 2: STARLIGHT TRAIL ----------
  {
    id: 'twinkle',
    level: 2,
    title: 'Twinkle Twinkle',
    composer: 'Traditional',
    category: 'Kids',
    bpm: 96,
    beatsPerMeasure: 4,
    description: 'Practice your first bigger leap from C up to G, and gentle step-downs back home.',
    coachIntro: 'Watch the jump from C4 straight up to G4 in bar 1—aim visually before you press!',
    notes: compileNotes([
      ['C4', 0, 0.9, 'R'], ['C4', 1, 0.9, 'R'], ['G4', 2, 0.9, 'R'], ['G4', 3, 0.9, 'R'],
      ['A4', 4, 0.9, 'R'], ['A4', 5, 0.9, 'R'], ['G4', 6, 1.8, 'R'],
      ['F4', 8, 0.9, 'R'], ['F4', 9, 0.9, 'R'], ['E4', 10, 0.9, 'R'], ['E4', 11, 0.9, 'R'],
      ['D4', 12, 0.9, 'R'], ['D4', 13, 0.9, 'R'], ['C4', 14, 1.8, 'R'],
      ['G4', 16, 0.9, 'R'], ['G4', 17, 0.9, 'R'], ['F4', 18, 0.9, 'R'], ['F4', 19, 0.9, 'R'],
      ['E4', 20, 0.9, 'R'], ['E4', 21, 0.9, 'R'], ['D4', 22, 1.8, 'R'],
      ['G4', 24, 0.9, 'R'], ['G4', 25, 0.9, 'R'], ['F4', 26, 0.9, 'R'], ['F4', 27, 0.9, 'R'],
      ['E4', 28, 0.9, 'R'], ['E4', 29, 0.9, 'R'], ['D4', 30, 1.8, 'R'],
      ['C4', 32, 0.9, 'R'], ['C4', 33, 0.9, 'R'], ['G4', 34, 0.9, 'R'], ['G4', 35, 0.9, 'R'],
      ['A4', 36, 0.9, 'R'], ['A4', 37, 0.9, 'R'], ['G4', 38, 1.8, 'R'],
      ['F4', 40, 0.9, 'R'], ['F4', 41, 0.9, 'R'], ['E4', 42, 0.9, 'R'], ['E4', 43, 0.9, 'R'],
      ['D4', 44, 0.9, 'R'], ['D4', 45, 0.9, 'R'], ['C4', 46, 1.9, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 52, 55] },
      { time: 4, dur: 4, midi: [41, 45, 48] },
      { time: 8, dur: 4, midi: [41, 45, 48] },
      { time: 12, dur: 4, midi: [48, 52, 55] },
      { time: 16, dur: 4, midi: [48, 55] },
      { time: 20, dur: 4, midi: [43, 50] },
      { time: 24, dur: 4, midi: [48, 55] },
      { time: 28, dur: 4, midi: [43, 50] },
      { time: 32, dur: 4, midi: [48, 52, 55] },
      { time: 36, dur: 4, midi: [41, 45, 48] },
      { time: 40, dur: 4, midi: [41, 45, 48] },
      { time: 44, dur: 4, midi: [48, 52, 55] },
    ],
  },
  {
    id: 'frere-jacques',
    level: 2,
    title: 'Frère Jacques',
    composer: 'Traditional French',
    category: 'Folk',
    bpm: 108,
    beatsPerMeasure: 4,
    description: 'A playful round that stretches down to G3 and introduces quick eighth-note pairs.',
    coachIntro: 'Slide your thumb down one notch when the low G3 shows up in the last line!',
    notes: compileNotes([
      ['C4', 0, 0.9, 'R'], ['D4', 1, 0.9, 'R'], ['E4', 2, 0.9, 'R'], ['C4', 3, 0.9, 'R'],
      ['C4', 4, 0.9, 'R'], ['D4', 5, 0.9, 'R'], ['E4', 6, 0.9, 'R'], ['C4', 7, 0.9, 'R'],
      ['E4', 8, 0.9, 'R'], ['F4', 9, 0.9, 'R'], ['G4', 10, 1.8, 'R'],
      ['E4', 12, 0.9, 'R'], ['F4', 13, 0.9, 'R'], ['G4', 14, 1.8, 'R'],
      ['G4', 16, 0.45, 'R'], ['A4', 16.5, 0.45, 'R'], ['G4', 17, 0.45, 'R'], ['F4', 17.5, 0.45, 'R'],
      ['E4', 18, 0.9, 'R'], ['C4', 19, 0.9, 'R'],
      ['G4', 20, 0.45, 'R'], ['A4', 20.5, 0.45, 'R'], ['G4', 21, 0.45, 'R'], ['F4', 21.5, 0.45, 'R'],
      ['E4', 22, 0.9, 'R'], ['C4', 23, 0.9, 'R'],
      ['C4', 24, 0.9, 'R'], ['G3', 25, 0.9, 'R'], ['C4', 26, 1.8, 'R'],
      ['C4', 28, 0.9, 'R'], ['G3', 29, 0.9, 'R'], ['C4', 30, 1.9, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 55] },
      { time: 4, dur: 4, midi: [48, 55] },
      { time: 8, dur: 4, midi: [48, 52, 55] },
      { time: 12, dur: 4, midi: [48, 52, 55] },
      { time: 16, dur: 4, midi: [48, 55] },
      { time: 20, dur: 4, midi: [48, 55] },
      { time: 24, dur: 4, midi: [43, 48] },
      { time: 28, dur: 4, midi: [43, 48] },
    ],
  },
  {
    id: 'jingle-bells',
    level: 2,
    title: 'Jingle Bells (Chorus)',
    composer: 'J. L. Pierpont',
    category: 'Holiday',
    bpm: 118,
    beatsPerMeasure: 4,
    description: 'Bright repeated notes in five-finger position—great for upbeat rhythm control.',
    coachIntro: 'Keep your wrist bouncy on the triple E4s! Count "1-2-3-hold" as you dash through the chorus.',
    notes: compileNotes([
      ['E4', 0, 0.9, 'R'], ['E4', 1, 0.9, 'R'], ['E4', 2, 1.8, 'R'],
      ['E4', 4, 0.9, 'R'], ['E4', 5, 0.9, 'R'], ['E4', 6, 1.8, 'R'],
      ['E4', 8, 0.9, 'R'], ['G4', 9, 0.9, 'R'], ['C4', 10, 1.3, 'R'], ['D4', 11.5, 0.45, 'R'],
      ['E4', 12, 3.4, 'R'],
      ['F4', 16, 0.9, 'R'], ['F4', 17, 0.9, 'R'], ['F4', 18, 1.3, 'R'], ['F4', 19.5, 0.45, 'R'],
      ['F4', 20, 0.9, 'R'], ['E4', 21, 0.9, 'R'], ['E4', 22, 0.9, 'R'], ['E4', 23, 0.45, 'R'], ['E4', 23.5, 0.45, 'R'],
      ['E4', 24, 0.9, 'R'], ['D4', 25, 0.9, 'R'], ['D4', 26, 0.9, 'R'], ['E4', 27, 0.9, 'R'],
      ['D4', 28, 1.8, 'R'], ['G4', 30, 1.8, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 52, 55] },
      { time: 4, dur: 4, midi: [48, 52, 55] },
      { time: 8, dur: 4, midi: [48, 52, 55] },
      { time: 12, dur: 4, midi: [48, 52, 55] },
      { time: 16, dur: 4, midi: [41, 45, 48] },
      { time: 20, dur: 4, midi: [48, 52, 55] },
      { time: 24, dur: 4, midi: [43, 47, 50] },
      { time: 28, dur: 4, midi: [43, 47, 50] },
    ],
  },

  // ---------- LEVEL 3: RHYTHM PULSE ----------
  {
    id: 'mary-groove',
    level: 3,
    title: 'Pop Chord Groove',
    composer: 'KeyQuest Original',
    category: 'Pop',
    bpm: 108,
    beatsPerMeasure: 4,
    description: 'Feel like a band keyboardist with upbeat eighth-note hooks over a classic four-chord progression.',
    coachIntro: 'Try Flow Mode once you nail Wait Mode—tap your foot on beats 1, 2, 3, 4 to lock into the pocket!',
    notes: compileNotes([
      ['E4', 0, 0.9, 'R'], ['G4', 1, 0.9, 'R'], ['E4', 2, 0.9, 'R'], ['C4', 3, 0.9, 'R'],
      ['D4', 4, 0.9, 'R'], ['G4', 5, 0.9, 'R'], ['B4', 6, 0.9, 'R'], ['G4', 7, 0.9, 'R'],
      ['E4', 8, 0.9, 'R'], ['A4', 9, 0.9, 'R'], ['E4', 10, 0.9, 'R'], ['C4', 11, 0.9, 'R'],
      ['C4', 12, 0.9, 'R'], ['F4', 13, 0.9, 'R'], ['A4', 14, 0.9, 'R'], ['G4', 15, 0.9, 'R'],
      ['G4', 16, 0.5, 'R'], ['G4', 16.5, 0.4, 'R'], ['E4', 17, 0.9, 'R'], ['C4', 18, 0.9, 'R'], ['E4', 19, 0.9, 'R'],
      ['F4', 20, 0.5, 'R'], ['F4', 20.5, 0.4, 'R'], ['D4', 21, 0.9, 'R'], ['G4', 22, 1.8, 'R'],
      ['E4', 24, 0.5, 'R'], ['E4', 24.5, 0.4, 'R'], ['A4', 25, 0.9, 'R'], ['G4', 26, 0.9, 'R'], ['E4', 27, 0.9, 'R'],
      ['F4', 28, 0.9, 'R'], ['E4', 29, 0.9, 'R'], ['D4', 30, 0.9, 'R'], ['C4', 31, 1.5, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 52, 55] },
      { time: 4, dur: 4, midi: [43, 47, 50] },
      { time: 8, dur: 4, midi: [45, 48, 52] },
      { time: 12, dur: 4, midi: [41, 45, 48] },
      { time: 16, dur: 4, midi: [48, 52, 55] },
      { time: 20, dur: 4, midi: [43, 47, 50] },
      { time: 24, dur: 4, midi: [45, 48, 52] },
      { time: 28, dur: 4, midi: [48, 52, 55] },
    ],
  },
  {
    id: 'when-saints',
    level: 3,
    title: 'When the Saints',
    composer: 'Traditional Jazz',
    category: 'Folk',
    bpm: 116,
    beatsPerMeasure: 4,
    description: 'Swinging syncopated ties and cheerful leaps up the C major triad.',
    coachIntro: 'Hold the tied G4 notes across the barline so the groove really swings!',
    notes: compileNotes([
      ['C4', 1, 0.9, 'R'], ['E4', 2, 0.9, 'R'], ['F4', 3, 0.9, 'R'], ['G4', 4, 3.2, 'R'],
      ['C4', 9, 0.9, 'R'], ['E4', 10, 0.9, 'R'], ['F4', 11, 0.9, 'R'], ['G4', 12, 3.2, 'R'],
      ['C4', 17, 0.9, 'R'], ['E4', 18, 0.9, 'R'], ['F4', 19, 0.9, 'R'],
      ['G4', 20, 1.8, 'R'], ['E4', 22, 1.8, 'R'],
      ['C4', 24, 1.8, 'R'], ['E4', 26, 1.8, 'R'], ['D4', 28, 3.4, 'R'],
      ['E4', 32, 0.9, 'R'], ['E4', 33, 0.9, 'R'], ['D4', 34, 0.9, 'R'], ['C4', 35, 1.8, 'R'],
      ['E4', 37, 0.9, 'R'], ['G4', 38, 1.8, 'R'], ['G4', 40, 0.9, 'R'], ['F4', 41, 2.5, 'R'],
      ['E4', 44, 0.9, 'R'], ['F4', 45, 0.9, 'R'], ['G4', 46, 1.8, 'R'], ['E4', 48, 1.8, 'R'],
      ['C4', 50, 1.8, 'R'], ['D4', 52, 1.8, 'R'], ['C4', 54, 2.4, 'R'],
    ]),
    backing: [
      { time: 0, dur: 8, midi: [48, 52, 55] },
      { time: 8, dur: 8, midi: [48, 52, 55] },
      { time: 16, dur: 8, midi: [48, 52, 55] },
      { time: 24, dur: 4, midi: [48, 52, 55] },
      { time: 28, dur: 4, midi: [43, 47, 50] },
      { time: 32, dur: 8, midi: [48, 52, 55] },
      { time: 40, dur: 4, midi: [41, 45, 48] },
      { time: 44, dur: 4, midi: [48, 52, 55] },
      { time: 48, dur: 4, midi: [43, 47, 50] },
      { time: 52, dur: 4, midi: [48, 52, 55] },
    ],
  },
  {
    id: 'sunset-arpeggio',
    level: 3,
    title: 'Sunset Arpeggios',
    composer: 'KeyQuest Original',
    category: 'Pop',
    bpm: 112,
    beatsPerMeasure: 4,
    description: 'Flowing white-key eighth-note arpeggios that build smooth hand speed.',
    coachIntro: 'Think of one rolling wave per bar—C–E–G–E, then roll smoothly onto the next chord shape.',
    notes: compileNotes([
      // C
      ['C4', 0, 0.45, 'R'], ['E4', 0.5, 0.45, 'R'], ['G4', 1, 0.45, 'R'], ['E4', 1.5, 0.45, 'R'],
      ['C4', 2, 0.45, 'R'], ['E4', 2.5, 0.45, 'R'], ['G4', 3, 0.9, 'R'],
      // Am
      ['A3', 4, 0.45, 'R'], ['C4', 4.5, 0.45, 'R'], ['E4', 5, 0.45, 'R'], ['C4', 5.5, 0.45, 'R'],
      ['A3', 6, 0.45, 'R'], ['C4', 6.5, 0.45, 'R'], ['E4', 7, 0.9, 'R'],
      // F
      ['F4', 8, 0.45, 'R'], ['A4', 8.5, 0.45, 'R'], ['C5', 9, 0.45, 'R'], ['A4', 9.5, 0.45, 'R'],
      ['F4', 10, 0.45, 'R'], ['A4', 10.5, 0.45, 'R'], ['C5', 11, 0.9, 'R'],
      // G
      ['G4', 12, 0.45, 'R'], ['B4', 12.5, 0.45, 'R'], ['A4', 13, 0.45, 'R'], ['G4', 13.5, 0.45, 'R'],
      ['F4', 14, 0.45, 'R'], ['E4', 14.5, 0.45, 'R'], ['D4', 15, 0.9, 'R'],
      // Resolution
      ['C4', 16, 0.45, 'R'], ['E4', 16.5, 0.45, 'R'], ['G4', 17, 0.45, 'R'], ['C5', 17.5, 0.45, 'R'],
      ['C5', 18, 1.9, 'R'],
    ]),
    backing: [
      { time: 0, dur: 4, midi: [48, 55] },
      { time: 4, dur: 4, midi: [45, 52] },
      { time: 8, dur: 4, midi: [41, 48] },
      { time: 12, dur: 4, midi: [43, 50] },
      { time: 16, dur: 4, midi: [48, 55] },
    ],
  },

  // ---------- LEVEL 4: TWO-HAND HARMONY ----------
  {
    id: 'minuet-c',
    level: 4,
    title: 'Minuet in C',
    composer: 'J. S. Bach (arr.)',
    category: 'Classical',
    bpm: 92,
    beatsPerMeasure: 4,
    description: 'Unlock your left hand! Practice each hand solo first using the Hand Filter, then combine them.',
    coachIntro: 'Use the "Left" toggle once to learn the bass line, then "Both" to hear the magic click!',
    notes: compileNotes([
      ['C3', 0, 1.8, 'L'], ['G4', 0, 0.9, 'R'], ['C4', 1, 0.9, 'R'], ['D4', 2, 0.9, 'R'], ['E4', 3, 0.9, 'R'],
      ['E3', 2, 1.8, 'L'],
      ['F3', 4, 1.8, 'L'], ['F4', 4, 0.9, 'R'], ['G4', 5, 0.9, 'R'], ['C4', 6, 1.8, 'R'],
      ['G3', 6, 1.8, 'L'],
      ['A3', 8, 1.8, 'L'], ['A4', 8, 0.9, 'R'], ['C4', 9, 0.9, 'R'], ['D4', 10, 0.9, 'R'], ['E4', 11, 0.9, 'R'],
      ['F3', 10, 1.8, 'L'],
      ['G3', 12, 1.8, 'L'], ['F4', 12, 0.9, 'R'], ['E4', 13, 0.9, 'R'], ['D4', 14, 1.8, 'R'],
      ['B3', 14, 1.8, 'L'],
      ['C3', 16, 1.8, 'L'], ['E4', 16, 0.9, 'R'], ['F4', 17, 0.9, 'R'], ['G4', 18, 0.9, 'R'], ['A4', 19, 0.9, 'R'],
      ['E3', 18, 1.8, 'L'],
      ['F3', 20, 1.8, 'L'], ['G4', 20, 0.9, 'R'], ['F4', 21, 0.9, 'R'], ['E4', 22, 0.9, 'R'], ['D4', 23, 0.9, 'R'],
      ['G3', 22, 1.8, 'L'],
      ['C3', 24, 3.8, 'L'], ['E4', 24, 0.9, 'R'], ['D4', 25, 0.9, 'R'], ['C4', 26, 2.0, 'R'],
    ]),
    backing: [],
  },
  {
    id: 'amazing-grace',
    level: 4,
    title: 'Amazing Grace',
    composer: 'Traditional Hymn',
    category: 'Folk',
    bpm: 84,
    beatsPerMeasure: 4,
    description: 'Warm, expressive melody supported by gentle long bass notes in the left hand.',
    coachIntro: 'Let the left hand hold quietly like a cello while the right-hand melody sings above it.',
    notes: compileNotes([
      ['G3', 0, 0.9, 'R'],
      ['C3', 1, 3.6, 'L'], ['C4', 1, 1.8, 'R'], ['E4', 3, 0.45, 'R'], ['C4', 3.5, 0.45, 'R'],
      ['C3', 4, 3.6, 'L'], ['E4', 4, 1.8, 'R'], ['D4', 6, 0.9, 'R'],
      ['F3', 7, 3.6, 'L'], ['C4', 7, 1.8, 'R'], ['A3', 9, 0.9, 'R'],
      ['C3', 10, 2.8, 'L'], ['G3', 10, 1.8, 'R'], ['G3', 12, 0.9, 'R'],
      ['C3', 13, 2.8, 'L'], ['C4', 13, 1.8, 'R'], ['E4', 15, 0.45, 'R'], ['C4', 15.5, 0.45, 'R'],
      ['E3', 16, 2.8, 'L'], ['E4', 16, 1.8, 'R'], ['D4', 18, 0.9, 'R'],
      ['G3', 19, 3.6, 'L'], ['G4', 19, 3.4, 'R'],
      ['C3', 23, 3.6, 'L'], ['G3', 23, 3.6, 'L'], ['C4', 23, 3.4, 'R'],
    ]),
    backing: [],
  },
  {
    id: 'scarborough-fair',
    level: 4,
    title: 'Scarborough Fair',
    composer: 'Traditional English',
    category: 'Folk',
    bpm: 90,
    beatsPerMeasure: 4,
    description: 'Haunting Dorian-mode ballad with steady open fifths in the left hand.',
    coachIntro: 'Keep the left-hand fifths (D3–A3) super gentle and even—they set the medieval atmosphere.',
    notes: compileNotes([
      ['D3', 0, 3.6, 'L'], ['D4', 0, 1.8, 'R'], ['D4', 2, 0.9, 'R'], ['A4', 3, 0.9, 'R'],
      ['A3', 4, 3.6, 'L'], ['A4', 4, 0.9, 'R'], ['E4', 5, 0.9, 'R'], ['F4', 6, 0.9, 'R'], ['E4', 7, 0.9, 'R'],
      ['D3', 8, 3.6, 'L'], ['D4', 8, 3.4, 'R'],
      ['F3', 12, 3.6, 'L'], ['A4', 12, 0.9, 'R'], ['C5', 13, 0.9, 'R'], ['D5', 14, 1.8, 'R'],
      ['C3', 16, 3.6, 'L'], ['C5', 16, 0.9, 'R'], ['A4', 17, 0.9, 'R'], ['B4', 18, 0.9, 'R'], ['G4', 19, 0.9, 'R'],
      ['D3', 20, 3.6, 'L'], ['A3', 20, 3.6, 'L'], ['A4', 20, 3.4, 'R'],
    ]),
    backing: [],
  },

  // ---------- LEVEL 5: BLACK KEY MAGIC ----------
  {
    id: 'fur-elise',
    level: 5,
    title: 'Für Elise',
    composer: 'L. v. Beethoven',
    category: 'Classical',
    bpm: 112,
    beatsPerMeasure: 4,
    description: 'The iconic motif—introducing black keys (D#4 and G#3) with clean finger crossovers.',
    coachIntro: 'Keep your wrist floating lightly on the E–D#–E alternation. Think whispering, not hammering!',
    notes: compileNotes([
      ['E4', 0, 0.5, 'R'], ['D#4', 0.5, 0.5, 'R'], ['E4', 1, 0.5, 'R'], ['D#4', 1.5, 0.5, 'R'],
      ['E4', 2, 0.5, 'R'], ['B3', 2.5, 0.5, 'R'], ['D4', 3, 0.5, 'R'], ['C4', 3.5, 0.5, 'R'],
      ['A3', 4, 1.4, 'R'], ['A3', 4, 1.8, 'L'],
      ['C3', 5.5, 0.5, 'L'], ['E3', 6, 0.5, 'L'], ['A3', 6.5, 0.5, 'L'],
      ['B3', 7, 1.4, 'R'], ['E3', 7, 1.4, 'L'],
      ['E3', 8.5, 0.5, 'L'], ['G#3', 9, 0.5, 'L'], ['B3', 9.5, 0.5, 'L'],
      ['C4', 10, 1.4, 'R'], ['A3', 10, 1.8, 'L'],
      ['E4', 12, 0.5, 'R'], ['D#4', 12.5, 0.5, 'R'], ['E4', 13, 0.5, 'R'], ['D#4', 13.5, 0.5, 'R'],
      ['E4', 14, 0.5, 'R'], ['B3', 14.5, 0.5, 'R'], ['D4', 15, 0.5, 'R'], ['C4', 15.5, 0.5, 'R'],
      ['A3', 16, 1.4, 'R'], ['A3', 16, 1.8, 'L'],
      ['C4', 18, 0.5, 'R'], ['B3', 18.5, 0.5, 'R'], ['A3', 19, 1.8, 'R'], ['A3', 19, 1.8, 'L'],
    ]),
    backing: [],
  },
  {
    id: 'greensleeves',
    level: 5,
    title: 'Greensleeves',
    composer: 'Traditional English',
    category: 'Folk',
    bpm: 102,
    beatsPerMeasure: 4,
    description: 'Beautiful minor melody featuring F# and G# leading tones paired with moving bass.',
    coachIntro: 'Notice how the F#4 and G#4 black keys give the ending that classic rising tension!',
    notes: compileNotes([
      ['A3', 0, 0.9, 'R'],
      ['A3', 1, 3.6, 'L'], ['C4', 1, 1.8, 'R'], ['D4', 3, 0.9, 'R'],
      ['C3', 4, 3.6, 'L'], ['E4', 4, 1.4, 'R'], ['F4', 5.5, 0.45, 'R'], ['E4', 6, 0.9, 'R'],
      ['G3', 7, 3.6, 'L'], ['D4', 7, 1.8, 'R'], ['B3', 9, 0.9, 'R'],
      ['G3', 10, 2.8, 'L'], ['G3', 10, 1.4, 'R'], ['A3', 11.5, 0.45, 'R'], ['B3', 12, 0.9, 'R'],
      ['A3', 13, 2.8, 'L'], ['C4', 13, 1.8, 'R'], ['A3', 15, 0.9, 'R'],
      ['E3', 16, 2.8, 'L'], ['A3', 16, 1.4, 'R'], ['G#3', 17.5, 0.45, 'R'], ['A3', 18, 0.9, 'R'],
      ['E3', 19, 3.6, 'L'], ['B3', 19, 1.8, 'R'], ['G#3', 21, 0.9, 'R'],
      ['A3', 22, 3.6, 'L'], ['E3', 22, 3.6, 'L'], ['A3', 22, 3.2, 'R'],
    ]),
    backing: [],
  },
  {
    id: 'moonlight-sketch',
    level: 5,
    title: 'Moonlight Sketch',
    composer: 'L. v. Beethoven (insp.)',
    category: 'Classical',
    bpm: 78,
    beatsPerMeasure: 4,
    description: 'Slow, hypnotic broken chords in C# minor—master black-key finger geometry.',
    coachIntro: 'Let your hand rest high up toward the black keys so you never have to lunge for C# or G#.',
    notes: compileNotes([
      ['C#3', 0, 3.8, 'L'], ['G#3', 0, 0.48, 'R'], ['C#4', 0.5, 0.48, 'R'], ['E4', 1, 0.48, 'R'],
      ['G#3', 1.5, 0.48, 'R'], ['C#4', 2, 0.48, 'R'], ['E4', 2.5, 0.48, 'R'],
      ['G#3', 3, 0.48, 'R'], ['C#4', 3.5, 0.48, 'R'],
      ['E3', 4, 3.8, 'L'], ['G#3', 4, 0.48, 'R'], ['C#4', 4.5, 0.48, 'R'], ['E4', 5, 0.48, 'R'],
      ['G#3', 5.5, 0.48, 'R'], ['C#4', 6, 0.48, 'R'], ['E4', 6.5, 0.48, 'R'],
      ['G#3', 7, 0.48, 'R'], ['C#4', 7.5, 0.48, 'R'],
      ['A3', 8, 3.8, 'L'], ['A3', 8, 0.48, 'R'], ['C#4', 8.5, 0.48, 'R'], ['E4', 9, 0.48, 'R'],
      ['A3', 9.5, 0.48, 'R'], ['D4', 10, 0.48, 'R'], ['F#4', 10.5, 0.48, 'R'],
      ['G#3', 11, 0.48, 'R'], ['C#4', 11.5, 0.48, 'R'],
      ['C#3', 12, 3.8, 'L'], ['G#3', 12, 3.8, 'L'], ['C#4', 12, 3.6, 'R'], ['E4', 12, 3.6, 'R'],
    ]),
    backing: [],
  },

  // ---------- LEVEL 6: BOSS STAGE ----------
  {
    id: 'canon-c',
    level: 6,
    title: 'Canon in C',
    composer: 'J. Pachelbel (arr.)',
    category: 'Classical',
    bpm: 94,
    beatsPerMeasure: 4,
    description: 'Two-hand chords and flowing melody lines. Earn 3 stars here to claim the Maestro crown!',
    coachIntro: 'Hold the left-hand bass notes softly while letting the right-hand melody sing clearly on top.',
    notes: compileNotes([
      ['C3', 0, 1.8, 'L'], ['G3', 0, 1.8, 'L'], ['E4', 0, 1.4, 'R'], ['G4', 1.5, 0.45, 'R'],
      ['G3', 2, 1.8, 'L'], ['D4', 2, 1.4, 'R'], ['G4', 3.5, 0.45, 'R'],
      ['A3', 4, 1.8, 'L'], ['C4', 4, 1.8, 'L'], ['E4', 4, 0.9, 'R'], ['C4', 5, 0.9, 'R'],
      ['E3', 6, 1.8, 'L'], ['B3', 6, 1.8, 'L'], ['G4', 6, 0.9, 'R'], ['B3', 7, 0.9, 'R'],
      ['F3', 8, 1.8, 'L'], ['C4', 8, 1.8, 'L'], ['A4', 8, 0.9, 'R'], ['F4', 9, 0.9, 'R'],
      ['C3', 10, 1.8, 'L'], ['G3', 10, 1.8, 'L'], ['E4', 10, 0.9, 'R'], ['G4', 11, 0.9, 'R'],
      ['F3', 12, 1.8, 'L'], ['C4', 12, 1.8, 'L'], ['F4', 12, 0.9, 'R'], ['A4', 13, 0.9, 'R'],
      ['G3', 14, 1.8, 'L'], ['D4', 14, 1.8, 'L'], ['G4', 14, 0.9, 'R'], ['B4', 15, 0.9, 'R'],
      ['C3', 16, 1.8, 'L'], ['C5', 16, 0.5, 'R'], ['B4', 16.5, 0.5, 'R'], ['C5', 17, 0.9, 'R'],
      ['G3', 18, 1.8, 'L'], ['G4', 18, 0.5, 'R'], ['B4', 18.5, 0.5, 'R'], ['D4', 19, 0.9, 'R'],
      ['A3', 20, 1.8, 'L'], ['E4', 20, 0.5, 'R'], ['A4', 20.5, 0.5, 'R'], ['G4', 21, 0.9, 'R'],
      ['F3', 22, 1.8, 'L'], ['F4', 22, 0.9, 'R'], ['E4', 23, 0.9, 'R'],
      ['C3', 24, 3.8, 'L'], ['G3', 24, 3.8, 'L'], ['C4', 24, 3.8, 'R'], ['E4', 24, 3.8, 'R'], ['G4', 24, 3.8, 'R'],
    ]),
    backing: [],
  },
  {
    id: 'prelude-c',
    level: 6,
    title: 'Prelude in C',
    composer: 'J. S. Bach',
    category: 'Classical',
    bpm: 108,
    beatsPerMeasure: 4,
    description: 'Shimmering Baroque broken chords passing seamlessly between left and right hands.',
    coachIntro: 'Use "Loop Phrase" to memorize each 2-bar harmonic shift—your hands will feel like water!',
    notes: compileNotes([
      // Bar 1: C
      ['C3', 0, 3.8, 'L'], ['E3', 0.5, 3.2, 'L'],
      ['G3', 1, 0.45, 'R'], ['C4', 1.5, 0.45, 'R'], ['E4', 2, 0.45, 'R'],
      ['G3', 2.5, 0.45, 'R'], ['C4', 3, 0.45, 'R'], ['E4', 3.5, 0.45, 'R'],
      // Bar 2: Dm7/C
      ['C3', 4, 3.8, 'L'], ['D3', 4.5, 3.2, 'L'],
      ['A3', 5, 0.45, 'R'], ['D4', 5.5, 0.45, 'R'], ['F4', 6, 0.45, 'R'],
      ['A3', 6.5, 0.45, 'R'], ['D4', 7, 0.45, 'R'], ['F4', 7.5, 0.45, 'R'],
      // Bar 3: G7/B
      ['B3', 8, 3.8, 'L'], ['D3', 8.5, 3.2, 'L'],
      ['G3', 9, 0.45, 'R'], ['D4', 9.5, 0.45, 'R'], ['F4', 10, 0.45, 'R'],
      ['G3', 10.5, 0.45, 'R'], ['D4', 11, 0.45, 'R'], ['F4', 11.5, 0.45, 'R'],
      // Bar 4: C
      ['C3', 12, 3.8, 'L'], ['E3', 12.5, 3.2, 'L'],
      ['G3', 13, 0.45, 'R'], ['C4', 13.5, 0.45, 'R'], ['E4', 14, 0.45, 'R'],
      ['G3', 14.5, 0.45, 'R'], ['C4', 15, 0.45, 'R'], ['E4', 15.5, 0.45, 'R'],
      // Final chord
      ['C3', 16, 3.8, 'L'], ['G3', 16, 3.8, 'L'], ['C4', 16, 3.8, 'R'], ['E4', 16, 3.8, 'R'],
    ]),
    backing: [],
  },
  {
    id: 'turkish-march',
    level: 6,
    title: 'Turkish March',
    composer: 'W. A. Mozart (arr.)',
    category: 'Classical',
    bpm: 122,
    beatsPerMeasure: 4,
    description: 'Fast crisp sixteenth-style runs with sharp accidentals and punchy left-hand hits.',
    coachIntro: 'Start at 70% tempo in Wait Mode—keep your fingers close to the keys for crisp Mozart speed!',
    notes: compileNotes([
      ['B3', 0, 0.4, 'R'], ['A3', 0.5, 0.4, 'R'], ['G#3', 1, 0.4, 'R'], ['A3', 1.5, 0.4, 'R'],
      ['A3', 2, 1.4, 'L'], ['C4', 2, 1.6, 'R'],
      ['D4', 4, 0.4, 'R'], ['C4', 4.5, 0.4, 'R'], ['B3', 5, 0.4, 'R'], ['C4', 5.5, 0.4, 'R'],
      ['A3', 6, 1.4, 'L'], ['E4', 6, 1.6, 'R'],
      ['F4', 8, 0.4, 'R'], ['E4', 8.5, 0.4, 'R'], ['D#4', 9, 0.4, 'R'], ['E4', 9.5, 0.4, 'R'],
      ['B4', 10, 0.4, 'R'], ['A4', 10.5, 0.4, 'R'], ['G#4', 11, 0.4, 'R'], ['A4', 11.5, 0.4, 'R'],
      ['B4', 12, 0.4, 'R'], ['A4', 12.5, 0.4, 'R'], ['G#4', 13, 0.4, 'R'], ['A4', 13.5, 0.4, 'R'],
      ['A3', 14, 1.8, 'L'], ['E3', 14, 1.8, 'L'], ['C5', 14, 1.8, 'R'],
      ['A4', 16, 0.9, 'R'], ['C5', 17, 0.9, 'R'], ['B4', 18, 0.45, 'R'], ['A4', 18.5, 0.45, 'R'],
      ['G#4', 19, 0.9, 'R'], ['A3', 20, 3.6, 'L'], ['E3', 20, 3.6, 'L'], ['A4', 20, 3.4, 'R'],
    ]),
    backing: [],
  },
];

// Enrich every built-in song with live computed difficulty score & competencies
export const SONGS = RAW_SONGS.map((song) => {
  const analysis = analyzeSongDifficulty(song.notes, song.bpm);
  const meta = LEVEL_META[song.level] || LEVEL_META[analysis.level];
  return {
    ...song,
    badge: `${meta.label} · ${meta.name}`,
    difficulty: meta.difficulty,
    autoLevel: analysis.level,
    autoScore: analysis.score,
    competencies: analysis.competencies,
    tags: analysis.tags,
    analysis,
  };
});

export function getSongDurationBeats(song) {
  let maxBeat = 0;
  for (const n of song.notes) {
    if (n.time + n.dur > maxBeat) maxBeat = n.time + n.dur;
  }
  return Math.max(8, Math.ceil(maxBeat / song.beatsPerMeasure) * song.beatsPerMeasure);
}

/**
 * Pure-JS lightweight Standard MIDI File (.mid) parser.
 * Automatically runs analyzeSongDifficulty() to detect Level 1–6, Score (0–100), and competencies.
 */
export function parseMidiFile(arrayBuffer, fileName = 'Imported Song') {
  const data = new DataView(arrayBuffer);
  let pos = 0;

  const readStr = (len) => {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(data.getUint8(pos++));
    return s;
  };
  const readU32 = () => {
    const v = data.getUint32(pos);
    pos += 4;
    return v;
  };
  const readU16 = () => {
    const v = data.getUint16(pos);
    pos += 2;
    return v;
  };
  const readVarLen = () => {
    let value = 0;
    let byte;
    do {
      byte = data.getUint8(pos++);
      value = (value << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    return value;
  };

  if (readStr(4) !== 'MThd') throw new Error('Not a valid MIDI file');
  const headerLen = readU32();
  readU16(); // format
  const trackCount = readU16();
  const division = readU16();
  const ticksPerBeat = division & 0x7fff || 480;
  pos = 8 + headerLen;

  let bpm = 110;
  const noteEvents = [];

  for (let t = 0; t < trackCount; t++) {
    if (pos >= data.byteLength) break;
    const chunkId = readStr(4);
    const chunkLen = readU32();
    const trackEnd = pos + chunkLen;
    if (chunkId !== 'MTrk') {
      pos = trackEnd;
      continue;
    }

    let ticks = 0;
    let runningStatus = 0;
    const activeNotes = new Map();

    while (pos < trackEnd) {
      const delta = readVarLen();
      ticks += delta;
      let status = data.getUint8(pos);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        runningStatus = status;
      }

      const type = status & 0xf0;
      if (status === 0xff) {
        const metaType = data.getUint8(pos++);
        const len = readVarLen();
        if (metaType === 0x51 && len === 3) {
          const mpqn = (data.getUint8(pos) << 16) | (data.getUint8(pos + 1) << 8) | data.getUint8(pos + 2);
          bpm = Math.max(40, Math.min(220, Math.round(60000000 / mpqn)));
        }
        pos += len;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen();
        pos += len;
      } else if (type === 0x90) {
        const note = data.getUint8(pos++);
        const vel = data.getUint8(pos++);
        if (vel > 0) {
          activeNotes.set(note, ticks);
        } else if (activeNotes.has(note)) {
          const startTick = activeNotes.get(note);
          activeNotes.delete(note);
          noteEvents.push({ midi: note, startTick, endTick: ticks });
        }
      } else if (type === 0x80) {
        const note = data.getUint8(pos++);
        pos++;
        if (activeNotes.has(note)) {
          const startTick = activeNotes.get(note);
          activeNotes.delete(note);
          noteEvents.push({ midi: note, startTick, endTick: ticks });
        }
      } else if (type === 0xc0 || type === 0xd0) {
        pos += 1;
      } else {
        pos += 2;
      }
    }
    pos = trackEnd;
  }

  const compiled = noteEvents
    .filter((e) => e.endTick > e.startTick)
    .slice(0, 400)
    .map((e, idx) => {
      let m = e.midi;
      while (m < 48) m += 12;
      while (m > 72) m -= 12;
      const time = Number((e.startTick / ticksPerBeat).toFixed(3));
      const dur = Math.max(0.25, Number(((e.endTick - e.startTick) / ticksPerBeat).toFixed(3)));
      return {
        id: `midi-${idx}-${m}-${time}`,
        midi: m,
        name: midiToNoteName(m),
        time,
        dur,
        hand: m >= 60 ? 'R' : 'L',
      };
    })
    .sort((a, b) => a.time - b.time || a.midi - b.midi);

  if (compiled.length === 0) {
    throw new Error('No playable notes found in this MIDI file.');
  }

  const firstTime = compiled[0].time;
  for (const n of compiled) n.time = Number((n.time - firstTime).toFixed(3));

  const analysis = analyzeSongDifficulty(compiled, bpm);
  const meta = LEVEL_META[analysis.level];
  const cleanTitle = fileName.replace(/\.(mid|midi)$/i, '').replace(/[_-]+/g, ' ').trim();

  return {
    id: `custom-${Date.now()}`,
    level: analysis.level,
    autoLevel: analysis.level,
    autoScore: analysis.score,
    competencies: [...analysis.competencies, 'uploaded'],
    analysis,
    badge: `Uploaded · ${meta.label}`,
    title: cleanTitle || 'Custom Track',
    composer: 'Your MIDI File',
    category: 'Uploaded',
    difficulty: analysis.difficulty,
    tags: analysis.tags,
    bpm,
    beatsPerMeasure: 4,
    description: `Auto-detected as ${meta.label} (${analysis.score}/100) · ${analysis.breakdown.blackKeyPct}% black keys, ${analysis.breakdown.avgNps} notes/sec, max chord ${analysis.breakdown.maxPolyphony}.`,
    coachIntro: `Auto-graded at Level ${analysis.level} (${analysis.score}/100). Start in Wait Mode at 80% tempo to map out the trickiest phrases first!`,
    notes: compiled,
    backing: [],
    isCustom: true,
  };
}
