/**
 * KeyQuest Native Web Components (Light DOM for clean shared styling & zero bloat)
 * - <kq-level-card>
 * - <kq-piano-keyboard>
 * - <kq-coach-strip>
 * - <kq-results-modal>
 */

import { midiToNoteName, isBlackKey } from './songs.js';

/**
 * <kq-level-card>
 * Displays a song level card with stars, difficulty chip, stats, and emits 'play-level'.
 */
export class KqLevelCard extends HTMLElement {
  set data({ song, progress }) {
    this._song = song;
    this._progress = progress || {};
    this.render();
  }

  render() {
    const song = this._song;
    if (!song) return;
    const p = this._progress;
    const stars = p.stars || 0;
    const diffClass = song.difficulty.toLowerCase();

    const scoreText = typeof song.autoScore === 'number' ? ` · ${song.autoScore}/100` : '';
    const deleteBtn = song.isCustom
      ? `<button class="delete-mini" type="button" title="Remove uploaded song" aria-label="Remove ${song.title}">✕</button>`
      : '';

    this.className = 'level-card';
    this.setAttribute('role', 'button');
    this.setAttribute('tabindex', '0');
    this.innerHTML = `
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
            ${deleteBtn}
          </div>
        </div>
        <p class="level-desc" style="margin-top: 10px;">${song.description}</p>
        <div class="level-tags" style="margin-top: 12px;">
          <span class="tag-chip ${diffClass}">${song.difficulty}</span>
          ${song.tags.map((t) => `<span class="tag-chip">${t}</span>`).join('')}
        </div>
      </div>
      <div class="level-card-foot">
        <span class="level-stats">${p.bestAcc ? `Best ${p.bestAcc}% · ${p.bestScore || 0} pts` : `${song.notes.length} notes`}</span>
        <button class="play-mini" type="button">${stars > 0 ? 'Replay' : 'Play Level'}</button>
      </div>
    `;

    const delEl = this.querySelector('.delete-mini');
    if (delEl) {
      delEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dispatchEvent(new CustomEvent('delete-song', {
          detail: { songId: song.id },
          bubbles: true,
        }));
      });
    }

    this.onclick = () => {
      this.dispatchEvent(new CustomEvent('play-level', {
        detail: { song },
        bubbles: true,
      }));
    };
    this.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.onclick();
      }
    };
  }
}

/**
 * <kq-piano-keyboard start="48" end="72">
 * Multi-touch interactive piano keyboard emitting 'note-on' and 'note-off'.
 */
export class KqPianoKeyboard extends HTMLElement {
  constructor() {
    super();
    this.keyElements = new Map();
    this.activePointers = new Map(); // pointerId -> midi (multi-touch chord support)
    this.pcLabels = {};
  }

  connectedCallback() {
    this.startMidi = parseInt(this.getAttribute('start') || '48', 10);
    this.endMidi = parseInt(this.getAttribute('end') || '72', 10);
    this.classList.add('piano-keyboard');
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', 'Interactive piano keyboard C3 to C5');
    this.render();
  }

  setPcLabels(map) {
    this.pcLabels = map || {};
    if (this.isConnected) this.render();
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

  render() {
    this.innerHTML = '';
    this.keyElements.clear();

    const whiteKeys = [];
    for (let m = this.startMidi; m <= this.endMidi; m++) {
      if (!isBlackKey(m)) whiteKeys.push(m);
    }
    const whitePct = 100 / whiteKeys.length;

    const createKey = (midi, isBlack, extraStyle = '') => {
      const btn = document.createElement('div');
      btn.className = isBlack ? 'black-key' : 'white-key';
      btn.dataset.midi = midi;
      btn.setAttribute('role', 'button');
      btn.setAttribute('aria-label', midiToNoteName(midi));
      if (extraStyle) btn.style.cssText = extraStyle;

      const noteLbl = document.createElement('span');
      noteLbl.className = 'key-note-lbl';
      noteLbl.textContent = isBlack
        ? midiToNoteName(midi).replace(/\d/, '')
        : midiToNoteName(midi);
      btn.appendChild(noteLbl);

      if (this.pcLabels[midi]) {
        const pcLbl = document.createElement('span');
        pcLbl.className = 'key-pc-lbl';
        pcLbl.textContent = this.pcLabels[midi];
        btn.appendChild(pcLbl);
      }

      // Multi-touch friendly pointer handling for iPad & iPhone
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        try { btn.setPointerCapture(ev.pointerId); } catch (_) {}
        this.activePointers.set(ev.pointerId, midi);
        this.emitNoteOn(midi, 0.88);
      });

      const release = (ev) => {
        const activeMidi = this.activePointers.get(ev.pointerId);
        if (activeMidi !== undefined) {
          this.activePointers.delete(ev.pointerId);
          this.emitNoteOff(activeMidi);
        }
      };

      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);

      this.appendChild(btn);
      this.keyElements.set(midi, btn);
    };

    whiteKeys.forEach((midi) => createKey(midi, false));

    let whiteIdx = 0;
    for (let m = this.startMidi; m <= this.endMidi; m++) {
      if (!isBlackKey(m)) {
        whiteIdx++;
        continue;
      }
      const widthPct = whitePct * 0.62;
      const leftPct = whiteIdx * whitePct - widthPct / 2;
      createKey(m, true, `width:${widthPct}%;left:${leftPct}%;`);
    }
  }
}

/**
 * <kq-coach-strip>
 * Adaptive practice tutor bar emitting 'coach-slow' and 'coach-demo'.
 */
export class KqCoachStrip extends HTMLElement {
  connectedCallback() {
    this.classList.add('coach-strip');
    this.setAttribute('aria-label', 'KeyCoach adaptive tips');
    this.innerHTML = `
      <div class="coach-avatar" aria-hidden="true">KQ</div>
      <div class="coach-body">
        <strong class="coach-name">KeyCoach</strong>
        <p id="coach-message">Rest your right thumb on C4 and let one finger cover each white key up to G4. Keep it relaxed!</p>
      </div>
      <div class="coach-actions">
        <button class="chip-btn" data-action="slow" type="button">Slow to 75%</button>
        <button class="chip-btn" data-action="demo" type="button">Hear Demo</button>
      </div>
    `;
    this.querySelector('[data-action="slow"]').addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('coach-slow', { bubbles: true }));
    });
    this.querySelector('[data-action="demo"]').addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('coach-demo', { bubbles: true }));
    });
  }

  setMessage(msg) {
    const p = this.querySelector('#coach-message');
    if (p) p.textContent = msg;
  }
}

/**
 * <kq-results-modal>
 * Level completion modal emitting 'replay' and 'next-level'.
 */
export class KqResultsModal extends HTMLElement {
  connectedCallback() {
    this.className = 'modal-backdrop hidden';
    this.setAttribute('role', 'dialog');
    this.setAttribute('aria-modal', 'true');
    this.setAttribute('aria-labelledby', 'results-title');
    this.innerHTML = `
      <div class="modal-card">
        <div class="modal-stars" id="results-stars" aria-label="Stars earned">
          <span>★</span><span>★</span><span>★</span>
        </div>
        <h2 id="results-title">Level Cleared!</h2>
        <p class="modal-sub" id="results-song"></p>

        <div class="modal-stats">
          <div><strong id="res-score">0</strong><span>Score</span></div>
          <div><strong id="res-acc">100%</strong><span>Accuracy</span></div>
          <div><strong id="res-combo">0×</strong><span>Best Combo</span></div>
          <div><strong id="res-xp">+0</strong><span>XP Earned</span></div>
        </div>

        <p class="modal-tip" id="results-tip"></p>

        <div class="modal-actions">
          <button class="btn-secondary" data-action="replay" type="button">Replay</button>
          <button class="btn-primary" data-action="next" type="button">Next Level</button>
        </div>
      </div>
    `;

    this.querySelector('[data-action="replay"]').addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('replay', { bubbles: true }));
    });
    this.querySelector('[data-action="next"]').addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('next-level', { bubbles: true }));
    });
  }

  show({ stars, title, subtitle, score, accuracy, combo, xpEarned, tip, hasNext }) {
    this.querySelector('#results-stars').innerHTML = [1, 2, 3]
      .map((i) => `<span class="${i <= stars ? 'earned' : ''}">★</span>`)
      .join('');
    this.querySelector('#results-title').textContent = title;
    this.querySelector('#results-song').textContent = subtitle;
    this.querySelector('#res-score').textContent = score;
    this.querySelector('#res-acc').textContent = `${accuracy}%`;
    this.querySelector('#res-combo').textContent = `${combo}×`;
    this.querySelector('#res-xp').textContent = `+${xpEarned}`;
    this.querySelector('#results-tip').textContent = tip;
    this.querySelector('[data-action="next"]').style.display = hasNext ? 'inline-flex' : 'none';
    this.classList.remove('hidden');
  }

  hide() {
    this.classList.add('hidden');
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
