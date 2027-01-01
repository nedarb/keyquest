/**
 * KeyQuest Audio Engine
 * - Warm synthesized felt/electric piano (Web Audio API)
 * - Real-time Microphone Pitch Detection (Autocorrelation with noise gate & hysteresis)
 * - Digital Piano Web MIDI Input (hot-plug capable)
 * - Metronome & gentle error-bump cues
 */

import { midiToFreq, midiToNoteName } from './songs.js';

export class AudioEngine {
  constructor({ onNoteOn, onNoteOff, onPitchReadout, onMidiStatus }) {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.noiseBuffer = null;
    this.activeVoices = new Map();

    // Callbacks
    this.onNoteOn = onNoteOn || (() => {});
    this.onNoteOff = onNoteOff || (() => {});
    this.onPitchReadout = onPitchReadout || (() => {});
    this.onMidiStatus = onMidiStatus || (() => {});

    // Microphone state
    this.micStream = null;
    this.micAnalyser = null;
    this.micSource = null;
    this.micBuffer = null;
    this.micRunning = false;
    this.micRaf = null;
    this.micSensNormalized = 0.65;
    this.micSensitivity = 0.0054; // RMS threshold (lower = more sensitive)
    this.setMicSensitivity(0.65);
    this.lastDetectedMidi = null;
    this.lastDetectedAt = 0;
    this.stableCount = 0;
    this.candidateMidi = null;

    // MIDI state
    this.midiAccess = null;
    this.midiConnectedNames = [];
  }

  createNoiseBuffer(ctx, durationSec = 0.08) {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  createPianoReverbImpulse(ctx, durationSec = 1.45) {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Fast early decay + warm lingering tail
        const env = Math.pow(1 - t, 2.8) * (1 - Math.exp(-i / (ctx.sampleRate * 0.008)));
        const raw = (Math.random() * 2 - 1) * env;
        // Gentle lowpass smoothing for wooden room character
        lp = lp * 0.62 + raw * 0.38;
        data[i] = lp;
      }
    }
    return impulse;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.78;

      // Subtle soundboard body warmth & silky top-end rolloff
      const bodyEq = this.ctx.createBiquadFilter();
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 220;
      bodyEq.Q.value = 0.85;
      bodyEq.gain.value = 2.2;

      const airShelf = this.ctx.createBiquadFilter();
      airShelf.type = 'highshelf';
      airShelf.frequency.value = 5200;
      airShelf.gain.value = -3.0;

      // Gentle compressor for clean chords
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 20;
      comp.ratio.value = 3.2;

      // Dry + procedural wooden room / soundboard reverb
      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.86;
      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.17;
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this.createPianoReverbImpulse(this.ctx, 1.45);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.08);

      this.masterGain.connect(bodyEq);
      bodyEq.connect(airShelf);
      airShelf.connect(this.dryGain);
      airShelf.connect(this.convolver);
      this.convolver.connect(this.wetGain);
      this.dryGain.connect(comp);
      this.wetGain.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Acoustic-inspired piano synthesizer (pure Web Audio, offline-ready):
   * - Inharmonic string partials with unison detune shimmer
   * - Faster decay on higher harmonics (real felt-hammer string physics)
   * - Velocity-sensitive filter envelope & soft felt hammer noise transient
   * - Pitch-dependent sustain length & warm wooden room resonance
   */
  playNote(midi, velocity = 0.8, autoStopSec = null, isBacking = false) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const freq = midiToFreq(midi);
    const vel = Math.max(0.2, Math.min(1, velocity));

    // Avoid stacking identical manual notes
    if (!isBacking && this.activeVoices.has(midi)) {
      this.stopNote(midi);
    }

    // Bass strings ring longer than treble strings
    const pitchNorm = Math.max(0, Math.min(1, (midi - 36) / 48)); // 0=C2, 1=C6
    const naturalDecay = isBacking ? 1.6 : (3.3 - pitchNorm * 1.55);
    const totalDur = autoStopSec !== null ? Math.min(naturalDecay + 0.4, autoStopSec + 0.35) : naturalDecay;

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(1, now);

    // Dynamic velocity-sensitive lowpass filter (brighter attack, warm sustain)
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.6;
    const attackCutoff = isBacking
      ? Math.min(1600, freq * 3.8)
      : Math.min(7200, freq * (5.2 + vel * 4.8));
    const sustainCutoff = isBacking
      ? Math.max(360, freq * 1.8)
      : Math.max(420, freq * (1.9 + vel * 0.9));
    filter.frequency.setValueAtTime(attackCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(sustainCutoff, now + 0.42 + (1 - pitchNorm) * 0.45);

    const oscs = [];
    const gainNodes = [];

    // Slight piano string stiffness inharmonicity coefficient (stronger on bass notes)
    const B = 0.00018 + (1 - pitchNorm) * 0.00028;

    // Harmonic recipe: [partialNumber, relativeAmp, decayFactor, detuneCents]
    const partials = isBacking
      ? [
          [1, 0.72, 1.0, 0],
          [1, 0.22, 0.95, 1.3],
          [2, 0.26, 0.68, 0],
          [3, 0.09, 0.42, 0],
        ]
      : [
          [1, 0.64, 1.0, 0],
          [1, 0.26, 0.96, 1.4],   // slightly sharp unison string
          [1, 0.24, 0.96, -1.3],  // slightly flat unison string
          [2, 0.30 * (0.7 + vel * 0.4), 0.68, 0.4],
          [3, 0.14 * (0.6 + vel * 0.5), 0.46, -0.3],
          [4, 0.07 * vel, 0.32, 0.2],
          [5, 0.032 * vel, 0.22, 0],
          [6, 0.016 * vel, 0.16, 0],
        ];

    const peakScale = isBacking ? 0.11 : 0.30 * (0.55 + vel * 0.55);

    for (const [n, amp, decayFactor, detune] of partials) {
      const osc = ctx.createOscillator();
      // Subtle triangle warmth only on primary fundamental; pure sines on upper partials
      osc.type = n === 1 && detune === 0 ? 'triangle' : 'sine';
      const inharmonicFreq = freq * n * Math.sqrt(1 + B * n * n);
      if (inharmonicFreq >= ctx.sampleRate * 0.44) continue;

      osc.frequency.setValueAtTime(inharmonicFreq, now);
      if (detune) osc.detune.setValueAtTime(detune, now);

      const g = ctx.createGain();
      const partialPeak = peakScale * amp;
      const partialDecay = Math.max(0.18, totalDur * decayFactor);
      const attackSec = n === 1 ? 0.006 : 0.004;

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(partialPeak, now + attackSec);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0001, partialPeak * 0.38), now + Math.min(0.28, partialDecay * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, now + partialDecay);

      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      osc.stop(now + (autoStopSec !== null ? Math.min(partialDecay, autoStopSec + 0.35) : partialDecay) + 0.04);

      oscs.push(osc);
      gainNodes.push(g);
    }

    // Soft felt hammer strike transient (subtle woody click on key attack)
    if (!isBacking && this.noiseBuffer) {
      const hammer = ctx.createBufferSource();
      hammer.buffer = this.noiseBuffer;

      const hammerFilter = ctx.createBiquadFilter();
      hammerFilter.type = 'bandpass';
      hammerFilter.frequency.setValueAtTime(Math.min(2800, 520 + freq * 2.1), now);
      hammerFilter.Q.value = 1.4;

      const hammerGain = ctx.createGain();
      const hPeak = 0.065 * vel;
      hammerGain.gain.setValueAtTime(0.0001, now);
      hammerGain.gain.linearRampToValueAtTime(hPeak, now + 0.002);
      hammerGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      hammer.connect(hammerFilter);
      hammerFilter.connect(hammerGain);
      hammerGain.connect(voiceGain);
      hammer.start(now);
      hammer.stop(now + 0.04);
      oscs.push(hammer);
    }

    filter.connect(voiceGain);
    voiceGain.connect(this.masterGain);

    const stopAll = (delay = 0.14) => {
      try {
        const t = ctx.currentTime;
        voiceGain.gain.cancelScheduledValues(t);
        voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), t);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, t + delay);
        for (const o of oscs) {
          try { o.stop(t + delay + 0.03); } catch (_) {}
        }
      } catch (_) {}
    };

    if (autoStopSec === null) {
      this.activeVoices.set(midi, { stopAll });
    }
  }

  stopNote(midi) {
    const voice = this.activeVoices.get(midi);
    if (voice) {
      voice.stopAll(0.16);
      this.activeVoices.delete(midi);
    }
  }

  playMetronome(isAccent = false) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1180 : 860, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.035);
    gain.gain.setValueAtTime(isAccent ? 0.16 : 0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playSuccessChime() {
    const notes = [60, 64, 67, 72];
    notes.forEach((m, i) => {
      setTimeout(() => this.playNote(m, 0.55, 0.65, true), i * 85);
    });
  }

  playSoftError() {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.linearRampToValueAtTime(132, now + 0.12);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  /**
   * Microphone pitch detection via normalized autocorrelation
   */
  async toggleMic() {
    if (this.micRunning) {
      this.stopMic();
      return false;
    }
    this.ensureContext();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone access is not supported in this browser.');
    }
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    // iOS Safari can suspend/interrupt AudioContext while the permission prompt is open
    if (this.ctx.state !== 'running') {
      await this.ctx.resume().catch(() => {});
    }
    this.micSource = this.ctx.createMediaStreamSource(this.micStream);
    this.micAnalyser = this.ctx.createAnalyser();
    this.micAnalyser.fftSize = 4096;
    this.micBuffer = new Float32Array(this.micAnalyser.fftSize);
    this.micSource.connect(this.micAnalyser);
    this.micRunning = true;
    this.loopMic();
    return true;
  }

  stopMic() {
    this.micRunning = false;
    if (this.micRaf) cancelAnimationFrame(this.micRaf);
    this.micRaf = null;
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micSource) {
      try { this.micSource.disconnect(); } catch (_) {}
      this.micSource = null;
    }
    if (this.lastDetectedMidi !== null) {
      this.onNoteOff(this.lastDetectedMidi, 'mic');
      this.lastDetectedMidi = null;
    }
    this.onPitchReadout({ active: false, rms: 0, gate: this.micSensitivity, note: '--', freq: 0, cents: 0 });
  }

  setMicSensitivity(value) {
    const v = Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0.65));
    this.micSensNormalized = v;
    // Logarithmic RMS threshold: 0.06 (v=0, strict) -> 0.0015 (v=1, very sensitive)
    this.micSensitivity = 0.06 * Math.pow(0.0015 / 0.06, v);
  }

  loopMic() {
    if (!this.micRunning) return;
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
    this.micAnalyser.getFloatTimeDomainData(this.micBuffer);
    const result = this.detectPitch(this.micBuffer, this.ctx.sampleRate);

    if (result.freq > 0) {
      const midiFloat = 69 + 12 * Math.log2(result.freq / 440);
      const midi = Math.round(midiFloat);
      const cents = Math.round((midiFloat - midi) * 100);

      this.onPitchReadout({
        active: true,
        rms: result.rms,
        gate: this.micSensitivity,
        freq: result.freq,
        midi,
        note: midiToNoteName(midi),
        cents,
      });

      // Debounce across 2 frames for fast, stable real-piano detection
      if (midi === this.candidateMidi) {
        this.stableCount++;
      } else {
        this.candidateMidi = midi;
        this.stableCount = 1;
      }

      const now = performance.now();
      if (this.stableCount >= 2 && midi >= 36 && midi <= 96) {
        const isNewNote = midi !== this.lastDetectedMidi;
        const isRepeat = now - this.lastDetectedAt > 420 && result.rms > this.micSensitivity * 1.6;
        if (isNewNote || isRepeat) {
          if (this.lastDetectedMidi !== null && this.lastDetectedMidi !== midi) {
            this.onNoteOff(this.lastDetectedMidi, 'mic');
          }
          this.lastDetectedMidi = midi;
          this.lastDetectedAt = now;
          this.onNoteOn(midi, Math.min(1, result.rms * 6), 'mic');
        }
      }
    } else {
      this.candidateMidi = null;
      this.stableCount = 0;
      if (this.lastDetectedMidi !== null && performance.now() - this.lastDetectedAt > 200) {
        this.onNoteOff(this.lastDetectedMidi, 'mic');
        this.lastDetectedMidi = null;
      }
      this.onPitchReadout({
        active: true,
        rms: result.rms,
        gate: this.micSensitivity,
        freq: 0,
        midi: null,
        note: '--',
        cents: 0,
      });
    }

    this.micRaf = requestAnimationFrame(() => this.loopMic());
  }

  /**
   * Normalized autocorrelation pitch detector tuned for acoustic & digital piano (80Hz–1400Hz)
   */
  detectPitch(buf, sampleRate) {
    const size = buf.length;
    let rms = 0;
    for (let i = 0; i < size; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / size);

    if (rms < this.micSensitivity) {
      return { freq: -1, rms };
    }

    const n = size;
    const minLag = Math.floor(sampleRate / 1400);
    const maxLag = Math.min(n - 2, Math.floor(sampleRate / 80));
    const corrThreshold = 0.58;

    let bestLag = -1;
    let bestCorr = 0;
    let lastCorr = 1;
    let foundDip = false;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      let normA = 0;
      let normB = 0;
      const limit = n - lag;
      for (let i = 0; i < limit; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        sum += a * b;
        normA += a * a;
        normB += b * b;
      }
      const corr = sum / (Math.sqrt(normA * normB) + 1e-9);
      if (corr < 0.35) foundDip = true;
      if (foundDip && corr > corrThreshold && corr > bestCorr && corr >= lastCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
      lastCorr = corr;
    }

    if (bestLag === -1 || bestCorr < corrThreshold) {
      return { freq: -1, rms };
    }

    return { freq: sampleRate / bestLag, rms };
  }

  /**
   * Web MIDI API setup for USB / Bluetooth digital pianos
   */
  async connectMidi() {
    if (!navigator.requestMIDIAccess) {
      this.onMidiStatus({ supported: false, connected: false, devices: [] });
      return { supported: false, devices: [] };
    }
    const access = await navigator.requestMIDIAccess();
    this.midiAccess = access;
    this.bindMidiInputs();
    access.onstatechange = () => this.bindMidiInputs();
    return { supported: true, devices: this.midiConnectedNames };
  }

  bindMidiInputs() {
    if (!this.midiAccess) return;
    const names = [];
    for (const input of this.midiAccess.inputs.values()) {
      names.push(input.name || 'MIDI Piano');
      input.onmidimessage = (msg) => {
        const [status, note, velocity] = msg.data;
        const cmd = status & 0xf0;
        if (cmd === 0x90 && velocity > 0) {
          this.onNoteOn(note, velocity / 127, 'midi');
        } else if (cmd === 0x80 || (cmd === 0x90 && velocity === 0)) {
          this.onNoteOff(note, 'midi');
        }
      };
    }
    this.midiConnectedNames = names;
    this.onMidiStatus({
      supported: true,
      connected: names.length > 0,
      devices: names,
    });
  }
}
