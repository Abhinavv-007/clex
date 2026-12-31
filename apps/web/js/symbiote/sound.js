// The noises it makes. One sprite, cut into takes; each is thrown at the
// moment the picture asks for it, from the side of the screen it happens on.

/** @typedef {{ src: string, takes: Record<string, [number, number]>, level?: number }} Sprite */

export class Voice {
  /** @param {Sprite} sprite */
  constructor(sprite) {
    this.sprite = sprite;
    this.raw = null;
    this.buffer = null;
    this.ctx = null;
    this.live = new Set();
  }

  /** Fetch only: an audio context has to wait for a press. */
  warm() {
    if (!this.raw) this.raw = fetch(this.sprite.src).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    return this.raw;
  }

  /** Call inside the press itself, or phones keep it silent. */
  async open() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) {
        this.ctx = new AC();
        const lim = this.ctx.createDynamicsCompressor();
        lim.threshold.value = -9; lim.ratio.value = 6; lim.attack.value = 0.002; lim.release.value = 0.16;
        this.out = this.ctx.createGain();
        this.out.gain.value = this.sprite.level ?? 0.8;
        this.out.connect(lim).connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if (!this.buffer) {
        const raw = await this.warm();
        if (raw) this.buffer = await this.ctx.decodeAudioData(raw.slice(0));
      }
    } catch { /* silence is fine */ }
  }

  /** @param {string} take @param {{ pan?: number, rate?: number, gain?: number, late?: number }} [o] */
  play(take, { pan = 0, rate = 1, gain = 1, late = 0 } = {}) {
    const cut = this.sprite.takes[take];
    if (!this.buffer || !cut || this.ctx.state !== 'running') return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    let tail = src.connect(g);
    if (pan && this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-0.9, Math.min(0.9, pan)); tail = tail.connect(p); }
    tail.connect(this.out);
    src.start(this.ctx.currentTime, cut[0] + late * rate, Math.max(0, cut[1] - late * rate));
    this.live.add(src);
    src.onended = () => this.live.delete(src);
  }

  /** Let the audio hardware go once the last tail has died away. */
  rest() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.ctx && !this.live.size) this.ctx.suspend().catch(() => {}); }, 2500);
  }
}
