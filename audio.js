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

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      // Gentle compressor for clean chords
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Warm piano tone synthesizer: fundamental triangle + soft sine/overtone + subtle hammer thump
   */
  playNote(midi, velocity = 0.8, autoStopSec = null, isBacking = false) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const freq = midiToFreq(midi);

    // Avoid stacking identical manual notes
    if (!isBacking && this.activeVoices.has(midi)) {
      this.stopNote(midi);
    }

    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isBacking ? 900 : Math.min(4800, freq * 6.5), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.1), now + 1.1);

    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = isBacking ? 0.08 : 0.16;

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, now);
    const osc3Gain = ctx.createGain();
    osc3Gain.gain.value = isBacking ? 0.02 : 0.05;

    const peak = (isBacking ? 0.11 : 0.34) * Math.max(0.25, Math.min(1, velocity));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(peak * 0.42, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (autoStopSec ? autoStopSec + 0.25 : 2.6));

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    osc3.connect(osc3Gain);
    osc3Gain.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);

    const stopAll = (delay = 0.08) => {
      try {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + delay);
        osc1.stop(t + delay + 0.02);
        osc2.stop(t + delay + 0.02);
        osc3.stop(t + delay + 0.02);
      } catch (_) {}
    };

    if (autoStopSec !== null) {
      const stopAt = now + autoStopSec + 0.28;
      osc1.stop(stopAt);
      osc2.stop(stopAt);
      osc3.stop(stopAt);
    } else {
      this.activeVoices.set(midi, { stopAll });
    }
  }

  stopNote(midi) {
    const voice = this.activeVoices.get(midi);
    if (voice) {
      voice.stopAll(0.14);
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
