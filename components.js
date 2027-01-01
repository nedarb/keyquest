/**
 * KeyQuest Web Components powered by Lit 3 (no-build ESM via CDN, Light DOM for shared styles)
 * - <kq-level-card>
 * - <kq-piano-keyboard>
 * - <kq-coach-strip>
 * - <kq-results-modal>
 */

import { LitElement, html } from 'https://cdn.jsdelivr.net/gh/lit/dist@3/core/lit-core.min.js';
import { midiToNoteName, isBlackKey } from './songs.js';

/**
 * <kq-level-card>
 * Displays a song level card with stars, difficulty chip, stats, and emits 'play-level'.
 */
export class KqLevelCard extends LitElement {
  static properties = {
    song: { type: Object },
    progress: { type: Object },
  };

  constructor() {
    super();
    this.song = null;
    this.progress = {};
  }

  createRenderRoot() {
    return this;
  }

  set data({ song, progress }) {
    this.song = song;
    this.progress = progress || {};
  }

  connectedCallback() {
    super.connectedCallback();
    this.classList.add('level-card');
    this.setAttribute('role', 'button');
    this.setAttribute('tabindex', '0');
    this._onHostClick = () => {
      if (!this.song) return;
      this.dispatchEvent(new CustomEvent('play-level', {
        detail: { song: this.song },
        bubbles: true,
      }));
    };
    this._onHostKeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._onHostClick();
      }
    };
    this.addEventListener('click', this._onHostClick);
    this.addEventListener('keydown', this._onHostKeydown);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this._onHostClick);
    this.removeEventListener('keydown', this._onHostKeydown);
    super.disconnectedCallback();
  }

  _onDelete(e) {
    e.stopPropagation();
    if (!this.song) return;
    this.dispatchEvent(new CustomEvent('delete-song', {
      detail: { songId: this.song.id },
      bubbles: true,
    }));
  }

  render() {
    const song = this.song;
    if (!song) return '';
    const p = this.progress || {};
    const stars = p.stars || 0;
    const diffClass = (song.difficulty || '').toLowerCase();
    const scoreText = typeof song.autoScore === 'number' ? ` · ${song.autoScore}/100` : '';

    return html`
      <div>
        <div class="level-card-top">
          <div>
            <div class="level-badge">${song.badge}${scoreText}</div>
            <h3>${song.title}</h3>
            <div class="level-composer">${song.composer} · ${song.bpm} BPM</div>
          </div>
          <div class="level-card-top-right">
            <div class="level-stars" aria-label="${stars} of 3 stars">
              <span class="${stars >= 1 ? 'earned' : ''}">★</span>
              <span class="${stars >= 2 ? 'earned' : ''}">★</span>
              <span class="${stars >= 3 ? 'earned' : ''}">★</span>
            </div>
            ${song.isCustom
              ? html`<button
                  class="delete-mini"
                  type="button"
                  title="Remove uploaded song"
                  aria-label="Remove ${song.title}"
                  @click=${this._onDelete}
                >✕</button>`
              : ''}
          </div>
        </div>
        <p class="level-desc" style="margin-top: 10px;">${song.description}</p>
        <div class="level-tags" style="margin-top: 12px;">
          <span class="tag-chip ${diffClass}">${song.difficulty}</span>
          ${(song.tags || []).map((t) => html`<span class="tag-chip">${t}</span>`)}
        </div>
      </div>
      <div class="level-card-foot">
        <span class="level-stats">${p.bestAcc ? `Best ${p.bestAcc}% · ${p.bestScore || 0} pts` : `${song.notes.length} notes`}</span>
        <button class="play-mini" type="button">${stars > 0 ? 'Replay' : 'Play Level'}</button>
      </div>
    `;
  }
}

/**
 * <kq-piano-keyboard start="48" end="72">
 * Multi-touch interactive piano keyboard emitting 'note-on' and 'note-off'.
 */
export class KqPianoKeyboard extends LitElement {
  static properties = {
    start: { type: Number },
    end: { type: Number },
    pcLabels: { attribute: false },
  };

  constructor() {
    super();
    this.start = 48;
    this.end = 72;
    this.pcLabels = {};
    this.keyElements = new Map();
    this.activePointers = new Map(); // pointerId -> midi (multi-touch chord support)
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.classList.add('piano-keyboard');
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', 'Interactive piano keyboard C3 to C5');
  }

  updated() {
    this.keyElements.clear();
    this.querySelectorAll('[data-midi]').forEach((node) => {
      this.keyElements.set(parseInt(node.dataset.midi, 10), node);
    });
  }

  setPcLabels(map) {
    this.pcLabels = map || {};
  }

  setLabelsVisible(visible) {
    this.classList.toggle('hide-labels', !visible);
  }

  setPressed(midi, pressed) {
    const el = this.keyElements.get(midi);
    if (el) el.classList.toggle('pressed', pressed);
  }

  flashKey(midi, cls) {
    const el = this.keyElements.get(midi);
    if (!el) return;
    el.classList.remove('hit-flash', 'wrong-flash');
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 220);
  }

  setTargetHighlights(targets) {
    for (const node of this.keyElements.values()) {
      node.classList.remove('target-rh', 'target-lh');
    }
    for (const n of targets) {
      const node = this.keyElements.get(n.midi);
      if (node) node.classList.add(n.hand === 'L' ? 'target-lh' : 'target-rh');
    }
  }

  getKeyGeometry() {
    const pianoRect = this.getBoundingClientRect();
    const geometry = new Map();
    for (const [midi, node] of this.keyElements.entries()) {
      const kRect = node.getBoundingClientRect();
      geometry.set(midi, {
        x: kRect.left - pianoRect.left,
        w: kRect.width,
        isBlack: isBlackKey(midi),
      });
    }
    return geometry;
  }

  emitNoteOn(midi, velocity = 0.88) {
    this.dispatchEvent(new CustomEvent('note-on', {
      detail: { midi, velocity, source: 'pointer' },
      bubbles: true,
    }));
  }

  emitNoteOff(midi) {
    this.dispatchEvent(new CustomEvent('note-off', {
      detail: { midi, source: 'pointer' },
      bubbles: true,
    }));
  }

  _onPointerDown(ev, midi) {
    ev.preventDefault();
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (_) {}
    this.activePointers.set(ev.pointerId, midi);
    this.emitNoteOn(midi, 0.88);
  }

  _onPointerRelease(ev) {
    const activeMidi = this.activePointers.get(ev.pointerId);
    if (activeMidi !== undefined) {
      this.activePointers.delete(ev.pointerId);
      this.emitNoteOff(activeMidi);
    }
  }

  render() {
    const startMidi = this.start;
    const endMidi = this.end;
    const whiteKeys = [];
    for (let m = startMidi; m <= endMidi; m++) {
      if (!isBlackKey(m)) whiteKeys.push(m);
    }
    const whitePct = 100 / whiteKeys.length;

    const blackKeys = [];
    let whiteIdx = 0;
    for (let m = startMidi; m <= endMidi; m++) {
      if (!isBlackKey(m)) {
        whiteIdx++;
        continue;
      }
      const widthPct = whitePct * 0.62;
      const leftPct = whiteIdx * whitePct - widthPct / 2;
      blackKeys.push({ midi: m, widthPct, leftPct });
    }

    return html`
      ${whiteKeys.map((midi) => html`
        <div
          class="white-key"
          data-midi=${midi}
          role="button"
          aria-label=${midiToNoteName(midi)}
          @pointerdown=${(ev) => this._onPointerDown(ev, midi)}
          @pointerup=${(ev) => this._onPointerRelease(ev)}
          @pointercancel=${(ev) => this._onPointerRelease(ev)}
        >
          <span class="key-note-lbl">${midiToNoteName(midi)}</span>
          ${this.pcLabels[midi] ? html`<span class="key-pc-lbl">${this.pcLabels[midi]}</span>` : ''}
        </div>
      `)}
      ${blackKeys.map(({ midi, widthPct, leftPct }) => html`
        <div
          class="black-key"
          data-midi=${midi}
          role="button"
          aria-label=${midiToNoteName(midi)}
          style="width:${widthPct}%;left:${leftPct}%;"
          @pointerdown=${(ev) => this._onPointerDown(ev, midi)}
          @pointerup=${(ev) => this._onPointerRelease(ev)}
          @pointercancel=${(ev) => this._onPointerRelease(ev)}
        >
          <span class="key-note-lbl">${midiToNoteName(midi).replace(/\d/, '')}</span>
          ${this.pcLabels[midi] ? html`<span class="key-pc-lbl">${this.pcLabels[midi]}</span>` : ''}
        </div>
      `)}
    `;
  }
}

/**
 * <kq-coach-strip>
 * Adaptive practice tutor bar emitting 'coach-slow' and 'coach-demo'.
 */
export class KqCoachStrip extends LitElement {
  static properties = {
    message: { type: String },
  };

  constructor() {
    super();
    this.message = 'Rest your right thumb on C4 and let one finger cover each white key up to G4. Keep it relaxed!';
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.classList.add('coach-strip');
    this.setAttribute('aria-label', 'KeyCoach adaptive tips');
  }

  setMessage(msg) {
    this.message = msg;
  }

  render() {
    return html`
      <div class="coach-avatar" aria-hidden="true">KQ</div>
      <div class="coach-body">
        <strong class="coach-name">KeyCoach</strong>
        <p id="coach-message">${this.message}</p>
      </div>
      <div class="coach-actions">
        <button class="chip-btn" data-action="slow" type="button" @click=${() => this.dispatchEvent(new CustomEvent('coach-slow', { bubbles: true }))}>Slow to 75%</button>
        <button class="chip-btn" data-action="demo" type="button" @click=${() => this.dispatchEvent(new CustomEvent('coach-demo', { bubbles: true }))}>Hear Demo</button>
      </div>
    `;
  }
}

/**
 * <kq-results-modal>
 * Level completion modal emitting 'replay' and 'next-level'.
 */
export class KqResultsModal extends LitElement {
  static properties = {
    open: { type: Boolean },
    stars: { type: Number },
    title: { type: String },
    subtitle: { type: String },
    score: { type: Number },
    accuracy: { type: Number },
    combo: { type: Number },
    xpEarned: { type: Number },
    tip: { type: String },
    hasNext: { type: Boolean },
  };

  constructor() {
    super();
    this.open = false;
    this.stars = 0;
    this.title = 'Level Cleared!';
    this.subtitle = '';
    this.score = 0;
    this.accuracy = 100;
    this.combo = 0;
    this.xpEarned = 0;
    this.tip = '';
    this.hasNext = true;
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.className = this.open ? 'modal-backdrop' : 'modal-backdrop hidden';
    this.setAttribute('role', 'dialog');
    this.setAttribute('aria-modal', 'true');
    this.setAttribute('aria-labelledby', 'results-title');
  }

  updated(changed) {
    if (changed.has('open')) {
      this.classList.toggle('hidden', !this.open);
    }
  }

  show({ stars, title, subtitle, score, accuracy, combo, xpEarned, tip, hasNext }) {
    this.stars = stars;
    this.title = title;
    this.subtitle = subtitle;
    this.score = score;
    this.accuracy = accuracy;
    this.combo = combo;
    this.xpEarned = xpEarned;
    this.tip = tip;
    this.hasNext = Boolean(hasNext);
    this.open = true;
  }

  hide() {
    this.open = false;
  }

  render() {
    return html`
      <div class="modal-card">
        <div class="modal-stars" id="results-stars" aria-label="Stars earned">
          ${[1, 2, 3].map((i) => html`<span class="${i <= this.stars ? 'earned' : ''}">★</span>`)}
        </div>
        <h2 id="results-title">${this.title}</h2>
        <p class="modal-sub" id="results-song">${this.subtitle}</p>

        <div class="modal-stats">
          <div><strong id="res-score">${this.score}</strong><span>Score</span></div>
          <div><strong id="res-acc">${this.accuracy}%</strong><span>Accuracy</span></div>
          <div><strong id="res-combo">${this.combo}×</strong><span>Best Combo</span></div>
          <div><strong id="res-xp">+${this.xpEarned}</strong><span>XP Earned</span></div>
        </div>

        <p class="modal-tip" id="results-tip">${this.tip}</p>

        <div class="modal-actions">
          <button class="btn-secondary" data-action="replay" type="button" @click=${() => this.dispatchEvent(new CustomEvent('replay', { bubbles: true }))}>Replay</button>
          ${this.hasNext
            ? html`<button class="btn-primary" data-action="next" type="button" @click=${() => this.dispatchEvent(new CustomEvent('next-level', { bubbles: true }))}>Next Level</button>`
            : ''}
        </div>
      </div>
    `;
  }
}

export function registerComponents() {
  if (!customElements.get('kq-level-card')) {
    customElements.define('kq-level-card', KqLevelCard);
  }
  if (!customElements.get('kq-piano-keyboard')) {
    customElements.define('kq-piano-keyboard', KqPianoKeyboard);
  }
  if (!customElements.get('kq-coach-strip')) {
    customElements.define('kq-coach-strip', KqCoachStrip);
  }
  if (!customElements.get('kq-results-modal')) {
    customElements.define('kq-results-modal', KqResultsModal);
  }
}

// Auto-register when imported
registerComponents();
