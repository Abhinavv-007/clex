// The theme switch, as an attack.
//
// Press the switch and ink comes out of it alive: it feels its way across
// whatever part of the page is on screen, takes hold of the things it finds
// there, tears them off the sheet and reels them in, and floods the rest.
// Where it has been, the page is in the other theme.
//
// The page underneath is the real one, already switched. What is on top is a
// picture of how it looked a moment ago, being eaten.
import { Goo, MAX_SEGS } from './goo.js';
import { take, warm as warmPicture } from './snapshot.js';
import { Voice } from './sound.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const outExpo = (t) => (t >= 1 ? 1 : 1 - 2 ** (-9 * t));
const pull = (u) => u * u * (0.45 + 0.55 * u);          // the same curve the scraps fly on

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/* ---- What to grab ---- */

const THINGS = 'img,video,canvas,svg,picture,h1,h2,h3,h4,p,li,button,a,blockquote,pre,code,figure,figcaption,input,textarea,label,dt,dd,td,th,summary,span,b,strong,em';

function prey(x, y, unit, count, ignore, random) {
  const w = innerWidth, h = innerHeight;
  const found = [];
  const maxW = Math.min(360 * unit, w * 0.56), maxH = Math.min(170 * unit, h * 0.24);
  for (const el of document.body.querySelectorAll(THINGS)) {
    if (ignore && el.closest(ignore)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 14 || r.height < 11 || r.bottom < 12 || r.top > h - 12 || r.right < 12 || r.left > w - 12) continue;
    const picture = /^(img|video|canvas|svg|picture)$/i.test(el.tagName);
    if (!picture && !el.textContent.trim()) continue;
    let L = Math.max(4, r.left), T = Math.max(4, r.top), R = Math.min(w - 4, r.right), B = Math.min(h - 4, r.bottom);
    // Text rarely fills its box. Take the part with words in it.
    if (!picture) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const t = range.getBoundingClientRect();
      if (t.width && t.height) { L = Math.max(L, t.left); T = Math.max(T, t.top); R = Math.min(R, t.right); B = Math.min(B, t.bottom); }
    }
    if (R - L < 14 || B - T < 9) continue;
    // Too big to lift: tear a piece out of it.
    let pw = R - L, ph = B - T;
    if (pw > maxW) { const n = maxW * (0.72 + random() * 0.28); L += (pw - n) * random(); pw = n; }
    if (ph > maxH) { const n = maxH * (0.7 + random() * 0.3); T += (ph - n) * random(); ph = n; }
    const cx = L + pw / 2, cy = T + ph / 2, d = Math.hypot(cx - x, cy - y);
    if (d < 120 * unit) continue;
    const top = document.elementFromPoint(clamp(cx, 1, w - 2), clamp(cy, 1, h - 2));
    if (!top || !(top === el || el.contains(top) || top.contains(el))) continue;
    const size = Math.sqrt(pw * ph);
    const worth = (picture ? 1.5 : /^H[1-4]$/.test(el.tagName) ? 1.45 : 1) * Math.min(1, size / (90 * unit)) * (0.6 + random() * 0.7);
    found.push({ rect: [L - 5, T - 5, pw + 10, ph + 10], cx, cy, d, worth, size });
  }
  // The best of each neighbourhood, so it takes from all over the screen.
  found.sort((a, b) => b.worth - a.worth);
  const out = [];
  const near = Math.sqrt(w * h / count) * 0.62;
  for (const gap of [near, near * 0.62]) {
    for (const f of found) {
      if (out.length >= count) break;
      if (out.includes(f) || out.some((o) => Math.hypot(o.cx - f.cx, (o.cy - f.cy) * 1.3) < gap || overlap(o.rect, f.rect))) continue;
      out.push(f);
    }
  }
  // Nothing much on this screen? The sheet itself will do.
  for (let i = 0; out.length < Math.min(4, count) && i < 30; i++) {
    const pw = (120 + random() * 130) * unit, ph = (70 + random() * 70) * unit;
    const L = 10 + random() * (w - pw - 20), T = 10 + random() * (h - ph - 20);
    const f = { rect: [L, T, pw, ph], cx: L + pw / 2, cy: T + ph / 2, size: 100 };
    f.d = Math.hypot(f.cx - x, f.cy - y);
    if (f.d > 150 * unit && !out.some((o) => overlap(o.rect, f.rect))) out.push(f);
  }
  return out.sort((a, b) => a.d - b.d);
}
const overlap = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/* ---- How it moves ---- */

class Attack {
  constructor(goo, { x, y, unit, seed, small, sound }) {
    Object.assign(this, { goo, x, y, unit, small, sound });
    this.random = rng(seed * 1e6 | 0);
    this.w = innerWidth; this.h = innerHeight;
    this.n = 0;
    this.far = Math.max(...[[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]].map(([a, b]) => Math.hypot(a - x, b - y)));
    this.span = small ? 1.12 : 1.28;
    this.end = this.span + 1.02;
    this.grabs = [];
    this.feelers = this.sprout();
    this.drops = [];
    this.cues = [];
  }

  hunt(things) {
    const { random, unit, x, y } = this;
    this.grabs = things.map((f, i) => {
      const [L, T, W, H] = f.rect;
      // It takes hold on the side nearest to it, but well into the sheet.
      const dx = x - f.cx, dy = y - f.cy, dl = Math.hypot(dx, dy) || 1;
      const grip = [clamp(f.cx + dx / dl * W * 0.2 + (random() - 0.5) * W * 0.22, L + 6, L + W - 6), clamp(f.cy + dy / dl * H * 0.2 + (random() - 0.5) * H * 0.2, T + 5, T + H - 5)];
      const side = i % 2 ? 1 : -1, bow = (0.1 + random() * 0.16) * dl * side;
      const nx = -dy / dl, ny = dx / dl;
      const reach = f.d / this.far;
      const hit = 0.2 + reach * this.span * 0.62 + random() * 0.1;
      return {
        rect: f.rect, grip, seed: random() * 10, hit,
        reachFor: 0.16 + reach * 0.2,
        rip: hit + 0.13 + random() * 0.07,
        dur: 0.46 + reach * 0.32 + random() * 0.08,
        lag: Math.min(0.26, 0.1 + f.size / (900 * unit)),
        spin: (random() - 0.5) * 2.2,
        bow: [nx * bow, ny * bow],
        ctl: [mix(grip[0], x, 0.42) + nx * bow * 1.1, mix(grip[1], y, 0.42) + ny * bow * 1.1],
        thick: (5.5 + Math.min(7, f.size / (30 * unit))) * unit * (this.small ? 1.18 : 1),
        claw: clamp(f.size * (this.small ? 0.44 : 0.36), 18 * unit, 64 * unit),
        fingers: Array.from({ length: 6 }, (_, k) => ({ a: (k + random() * 0.7) / 6 * 6.283, l: 0.62 + random() * 0.6, c: (random() < 0.5 ? -1 : 1) * (0.5 + random() * 0.8) })),
        cords: Array.from({ length: this.small ? 2 : 3 }, () => ({ p: random() * 6.28, o: random() - 0.5, k: 0.35 + random() * 0.5 })),
        age: -1, size: f.size
      };
    });
  }

  // The first burst: branching feelers thrown out in every direction.
  sprout() {
    const { random, unit } = this;
    const out = [];
    const grow = (x, y, a, len, r, t0, depth) => {
      const pts = [[x, y]];
      const n = 7;
      let ang = a, bend = (random() - 0.5) * 0.34;
      for (let i = 1; i <= n; i++) {
        ang += bend + (random() - 0.5) * 0.42;
        x += Math.cos(ang) * len / n; y += Math.sin(ang) * len / n;
        pts.push([x, y]);
        if (depth < 2 && i > 1 && random() < (depth ? 0.34 : 0.6)) grow(x, y, ang + (random() < 0.5 ? -1 : 1) * (0.5 + random() * 0.7), len * (0.3 + random() * 0.3), r * (1 - i / (n + 2)) * 0.62, t0 + 0.2 * i / n, depth + 1);
      }
      out.push({ pts, r, t0, d: 0.2 + 0.08 * depth, hair: depth === 2 || r < 2.2 * unit, p: random() * 6.28 });
    };
    const n = this.small ? 16 : 21;
    for (let i = 0; i < n; i++) {
      const a = (i + random() * 0.8) / n * 6.283;
      // Not worth growing one straight off the edge of the screen.
      const ex = this.x + Math.cos(a) * 90 * unit, ey = this.y + Math.sin(a) * 90 * unit;
      const outside = ex < -20 || ey < -20 || ex > this.w + 20 || ey > this.h + 20;
      if (outside && random() < 0.7) continue;
      grow(this.x, this.y, a, (180 + random() * 220) * unit, (9 + random() * 10) * unit, 0.01 + random() * 0.08, 0);
    }
    return out;
  }

  seg(ax, ay, bx, by, ra, rb, z = 0, life = 1) {
    if (this.n >= MAX_SEGS || life <= 0.01) return;
    this.goo.segs.set([ax, ay, bx, by, ra, rb, z, life], this.n++ * 8);
  }

  tip(g, t) {
    if (t < g.rip) return g.grip;
    const e = pull(clamp((t - g.rip) / g.dur));
    const { x, y } = this;
    const a = mix(g.grip[0], g.ctl[0], e), b = mix(g.grip[1], g.ctl[1], e);
    return [mix(a, mix(g.ctl[0], x, e), e), mix(b, mix(g.ctl[1], y, e), e)];
  }

  cue(id, take, o) {
    if (this.cues.includes(id)) return;
    this.cues.push(id);
    this.sound?.play(take, o);
  }

  /** @param {number} t seconds since the ink broke the surface */
  step(t, dt) {
    const { unit, x, y, random } = this;
    this.n = 0;
    const tugs = [];
    let shake = 0;

    // The nest it all comes from: swells, breathes, and is swallowed again.
    const nest = outExpo(t / 0.25) * (1 - smooth(this.end - 0.52, this.end - 0.12, t));
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4 + t * (i % 2 ? 1.1 : -0.9), d = (8 + (i % 5) * 9 + 6 * Math.sin(t * 7 + i * 2)) * unit * nest;
      const l = (22 + (i % 4) * 15) * unit * nest, b = a + 0.5 * Math.sin(t * 5 + i);
      const X = x + Math.cos(a) * d, Y = y + Math.sin(a) * d;
      this.seg(X, Y, X + Math.cos(b) * l, Y + Math.sin(b) * l, (9 + 4 * Math.sin(t * 9 + i)) * unit * nest, 1.5 * unit * nest, 1 + (i % 3) * 2, Math.min(1, nest * 3));
    }

    // Feelers.
    const wilt = 1 - smooth(0.5, 0.95, t);
    if (wilt > 0) {
      for (const f of this.feelers) {
        const g = outExpo((t - f.t0) / f.d);
        if (t < f.t0) continue;
        const n = f.pts.length - 1, reach = g * n;
        let px = 0, py = 0, pr = 0;
        for (let i = 0; i <= n && i <= reach + 1; i++) {
          const k = Math.min(i, reach), j = Math.min(n - 1, Math.floor(k)), q = k - j;
          const sway = Math.sin(t * 11 + f.p + k * 0.9) * 3.4 * unit * (k / n);
          const X = mix(f.pts[j][0], f.pts[j + 1][0], q) + sway, Y = mix(f.pts[j][1], f.pts[j + 1][1], q) + sway * 0.6;
          const r = Math.max(0.25, f.r * (1 - k / Math.max(0.6, reach)) ** 0.85) * wilt;
          if (i) {
            this.seg(px, py, X, Y, pr, r, 0, Math.min(1, wilt * 5));
            // Barbs.
            if (!f.hair && i % 2) { const a = Math.atan2(Y - py, X - px) + (i % 4 === 1 ? 1.25 : -1.25); const L = (6 + pr * 1.7) * g; this.seg(X, Y, X + Math.cos(a) * L, Y + Math.sin(a) * L, r * 0.75, 0.15, 0, Math.min(1, wilt * 5)); }
          }
          px = X; py = Y; pr = r;
        }
      }
    }

    // The ones with something in mind.
    this.grabs.forEach((g, id) => {
      const from = g.hit - g.reachFor;
      g.age = t - g.rip;
      if (t < from) return;
      const over = g.rip + g.dur;
      const pan = (g.grip[0] / this.w) * 1.5 - 0.75;
      const heft = clamp(g.size / (150 * unit), 0.45, 1);
      if (t > from) this.cue(`w${id}`, `whip${id % 3}`, { pan: pan * 0.5, rate: 0.9 + random() * 0.35, gain: 0.26 * heft + 0.04 });
      if (t > g.hit) this.cue(`s${id}`, `slap${id % 3}`, { pan, rate: 0.82 + random() * 0.4, gain: 0.6 * heft + 0.1 });
      if (t > g.rip - 0.03) this.cue(`r${id}`, `rip${id % 3}`, { pan, rate: 0.85 + random() * 0.4, gain: 1.45 * heft + 0.25 });
      if (t > over - 0.05) this.cue(`g${id}`, `gulp${id % 2}`, { pan: this.x / this.w * 1.2 - 0.6, rate: 0.85 + random() * 0.4, gain: 0.22 * heft });

      const out = clamp((t - from) / g.reachFor);
      const reach = 1 - (1 - out) ** 2.4;
      const life = 1 - smooth(over + 0.02, over + 0.16, t);
      if (life <= 0) return;
      const end = this.tip(g, t);
      const held = t > g.hit;
      const taut = held ? smooth(g.hit, g.rip, t) : 0;
      const home = smooth(g.rip + g.dur * 0.35, over, t);

      // While it still belongs to the page, the page comes with it. Let go,
      // it springs back past where it was.
      const dx = x - g.grip[0], dy = y - g.grip[1], dl = Math.hypot(dx, dy) || 1;
      const strain = held ? (g.age < 0 ? taut * taut * 26 : 26 * Math.exp(-g.age * 7) * Math.cos(g.age * 24)) * unit * heft : 0;
      if (Math.abs(strain) > 0.4) tugs.push([g.grip[0], g.grip[1], dx / dl * strain, dy / dl * strain]);
      if (g.age > 0 && g.age < 0.2) shake += (1 - g.age / 0.2) * 2.6 * heft;
      const pre = held && g.age < 0 ? strain * 0.9 : 0;
      const ex = end[0] + dx / dl * pre, ey = end[1] + dy / dl * pre;

      // Cords wound round each other, slack while reaching, straight under load.
      const N = this.small ? 15 : 17;
      const cx = mix(x, ex, 0.5) + g.bow[0] * (1 - taut * 0.72) * (1 - home), cy = mix(y, ey, 0.5) + g.bow[1] * (1 - taut * 0.72) * (1 - home);
      const len = Math.hypot(ex - x, ey - y);
      const nx = -(ey - y) / (len || 1), ny = (ex - x) / (len || 1);
      g.cords.forEach((c, ci) => {
        let px = 0, py = 0, pr = 0;
        const stop = reach * N;
        for (let i = 0; i <= N && i <= stop + 1; i++) {
          const k = Math.min(i, stop) / N;
          const slack = Math.sin(k * 3.1416);
          const wave = Math.sin(k * 9 - t * 15 + c.p) * (1 - taut) * 13 * unit * slack + (ci ? Math.sin(k * 15 + c.p + t * 3) * 7.5 * unit * slack * (0.55 + 0.45 * (1 - taut)) : 0) + (held && g.age < 0 ? Math.sin(t * 90 + k * 20) * 1.6 * unit * slack : 0);
          const X = (1 - k) ** 2 * x + 2 * k * (1 - k) * cx + k * k * ex + nx * wave;
          const Y = (1 - k) ** 2 * y + 2 * k * (1 - k) * cy + k * k * ey + ny * wave;
          // Thick where it is rooted, thin through the middle, flared at the hand.
          const body = (1.55 * (1 - k) ** 2.2 + 0.36 + 0.42 * k ** 6) * (1 - 0.34 * taut * slack);
          const r = Math.max(0.3, g.thick * body * (ci ? c.k : 0.86) * (held ? 1 : 1 - 0.75 * k / Math.max(0.2, reach)) * (1 - home * 0.45));
          if (i) {
            this.seg(px, py, X, Y, pr, r, ci * 1.5, life);
            if (!ci && i > 1 && i < N - 1 && (i + id) % 2) {
              // Barbs bristle on the outstroke and lie flat under load.
              const s = (i + id) % 4 === 1 ? 1 : -1, a = Math.atan2(Y - py, X - px) + s * (1.9 - taut * 0.5);
              const L = (r * 1.4 + (5 + 9 * Math.abs(Math.sin(i * 7.7 + c.p))) * unit) * (1 - home);
              this.seg(X, Y, X + Math.cos(a) * L, Y + Math.sin(a) * L, r * 0.9, 0.15, 0, life);
            }
            // Slack loops of it sag and drip.
            if (!ci && held && home < 0.4 && (i * 5 + id) % 7 === 0) {
              const L = (14 + 26 * Math.abs(Math.sin(i + c.p))) * unit * smooth(g.hit, g.hit + 0.3, t);
              this.seg(X, Y, X + 2 * unit, Y + L, r * 0.62, 0.9 * unit, 0, life);
              this.seg(X + 2 * unit, Y + L, X + 2 * unit, Y + L + 3 * unit, 0.9 * unit, 2.7 * unit, 0, life);
            }
          }
          px = X; py = Y; pr = r;
        }
      });

      // The hand.
      if (held) {
        const open = outExpo((t - g.hit) / 0.12), shut = smooth(g.hit + 0.05, g.rip + 0.12, t);
        const size = g.claw * open * (1 - home * 0.8);
        this.seg(ex, ey, ex, ey, g.thick * 0.95 * (1 - home * 0.6), g.thick * 0.95 * (1 - home * 0.6), 4, life);
        for (const f of g.fingers) {
          let a = f.a + g.spin * 0.6 * home, X = ex, Y = ey;
          const L = size * f.l * (1 - shut * 0.16) / 5;
          let r = g.thick * 0.52 * (1 - home * 0.5);
          for (let i = 0; i < 5; i++) {
            a += f.c * (0.1 + shut * 0.34);
            const X2 = X + Math.cos(a) * L, Y2 = Y + Math.sin(a) * L, r2 = i === 4 ? 0.15 : r * 0.72;
            this.seg(X, Y, X2, Y2, r, r2, 3, life);
            X = X2; Y = Y2; r = r2;
          }
        }
      }

      // Tearing free throws ink.
      if (g.age > 0 && !g.thrown) {
        g.thrown = true;
        const n = this.small ? 7 : 8;
        for (let i = 0; i < n; i++) {
          const a = Math.atan2(dy, dx) + (random() - 0.5) * 4.4, v = (120 + random() * 420) * unit;
          this.drops.push({ x: g.grip[0] + (random() - 0.5) * g.rect[2] * 0.6, y: g.grip[1] + (random() - 0.5) * g.rect[3] * 0.6, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90 * unit, r: (1.3 + random() ** 2 * 6) * unit, t: 0, life: 0.35 + random() * 0.4 });
        }
      }
    });

    // And the last of it goes back where it came from.
    if (t > this.end - 0.5) this.cue('shut', 'gulp0', { pan: this.x / this.w * 1.2 - 0.6, rate: 0.62, gain: 0.8 });

    for (const d of this.drops) {
      d.t += dt;
      if (d.t > d.life) continue;
      d.vy += 1500 * unit * dt; d.vx *= 0.985;
      d.x += d.vx * dt; d.y += d.vy * dt;
      const r = d.r * (1 - (d.t / d.life) ** 3);
      this.seg(d.x, d.y, d.x - d.vx * 0.022, d.y - d.vy * 0.022, r, r * 0.25, 0, 1);
    }
    this.drops = this.drops.filter((d) => d.t < d.life);

    const s = Math.min(5, shake) * unit;
    return {
      t, span: this.span, segs: this.n, scraps: this.grabs, tugs,
      full: smooth(this.span * 0.94, this.span + 0.42, t),
      drain: smooth(this.end - 0.62, this.end - 0.2, t),
      gone: smooth(this.end - 0.42, this.end - 0.04, t),
      shake: [Math.sin(t * 97) * s, Math.cos(t * 83) * s]
    };
  }
}

/* ---- Running it ---- */

/**
 * @param {{
 *   sprite?: import('./sound.js').Sprite,
 *   looks: { dark: object, light: object },
 *   ignore?: string,
 *   hold?: () => void,
 *   release?: () => void
 * }} options
 */
export function createSymbiote({ sprite, looks, ignore = '', hold, release }) {
  const voice = sprite ? new Voice(sprite) : null;
  let goo = null, canvas = null, broken = false, busy = null, early = null;

  function stage() {
    if (goo && !goo.lost) return goo;
    canvas = document.createElement('canvas');
    canvas.className = 'symbiote';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;max-width:none;margin:0;display:none;contain:strict';
    goo = new Goo(canvas);
    return goo;
  }

  const skip = `.symbiote${ignore ? `,${ignore}` : ''}`;
  const snap = () => take({ ignore: skip });

  /** The slow parts, done while the reader is still reading. */
  function warm() {
    warmPicture();
    voice?.warm();
    try { stage(); } catch { broken = true; }
  }

  /** A finger is on the switch: the picture can be ready before it lifts. */
  function brace() {
    if (busy || broken) return;
    early = { at: performance.now(), y: window.scrollY, w: innerWidth, shot: snap() };
  }

  const block = (e) => { if (e.cancelable) e.preventDefault(); };
  const keys = (e) => { if (/^(Arrow|Page|Home|End| )/.test(e.key)) e.preventDefault(); };

  /**
   * @param {{ x: number, y: number, to: 'dark' | 'light', commit: () => void }} o
   * @returns {Promise<boolean>} false if the ink could not run and the theme was simply switched
   */
  function run({ x, y, to, commit }) {
    if (busy) return busy;
    let done = false;
    const swap = () => { if (!done) { done = true; commit(); } };
    busy = (async () => {
      if (broken) { swap(); return false; }
      const html = document.documentElement;
      const listen = { passive: false, capture: true };
      hold?.();
      addEventListener('wheel', block, listen);
      addEventListener('touchmove', block, listen);
      addEventListener('keydown', keys, true);
      let raf = 0;
      try {
        const opening = voice?.open();
        const look = looks[to];
        const g = stage();
        const w = html.clientWidth, h = innerHeight;
        const small = Math.min(w, h) < 620;
        const unit = clamp(Math.min(w / 1280, h / 800) * 1.02, 0.62, 1.35);

        const kept = early && performance.now() - early.at < 1500 && early.y === window.scrollY && early.w === innerWidth ? early.shot : null;
        early = null;
        html.classList.add('is-charging');
        const started = performance.now();
        opening?.then(() => { if (performance.now() - started < 500) voice.play('wake', { gain: 0.8 }); });
        const shot = await Promise.race([kept || snap(), new Promise((r) => setTimeout(r, 1600, null))]);
        // Long enough for the switch to be seen drawing breath.
        const wait = 170 - (performance.now() - started);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));

        const cap = small ? 3.1e6 : 4.4e6;
        let ratio = Math.min(devicePixelRatio || 1, small ? 2 : 1.75, Math.sqrt(cap / (w * h)));
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        canvas.style.display = 'block';
        document.body.appendChild(canvas);
        g.size(w, h, ratio);
        const seed = 1 + Math.random() * 40;
        const act = new Attack(g, { x, y, unit, seed, small, sound: voice });
        act.hunt(shot ? prey(x, y, unit, small ? 8 : 11, skip, act.random) : []);
        g.picture(shot && shot.canvas);
        g.begin({ x, y, unit, seed, far: act.far, look });
        html.classList.remove('is-charging');

        const bed = to === 'dark' ? 'surge' : 'rinse';
        voice?.play('burst', { gain: 1, pan: x / w - 0.5 });
        voice?.play(bed, { gain: 0.5 });

        await new Promise((resolve) => {
          let t = 0, last = 0, slow = 0, frames = 0, begun = 0;
          const tick = (now) => {
            // A dropped frame slows the ink down instead of skipping it.
            // On a machine that drops most of them it has to keep up after a
            // while, because the page does not scroll until it is over.
            if (!begun) begun = now;
            const dt = last ? Math.min(now - begun > 3000 ? 0.15 : 0.034, (now - last) / 1000) : 0.016;
            if (last) { frames++; if (now - last > 27) slow++; }
            last = now;
            t += dt;
            if (g.lost) { swap(); resolve(); return; }
            if (frames === 14 && slow > 7 && ratio > 0.8) { ratio = Math.max(0.75, ratio * 0.62); g.size(w, h, ratio); }
            const f = act.step(t, dt);
            g.frame(f);
            // The picture is on the glass: the page behind it can change now.
            // Without a picture, wait until the ink has covered everything.
            if (shot ? frames >= 0 : f.full > 0.96) swap();
            if (!shot && f.full <= 0.96) f.gone = 0;
            if (t < act.end) raf = requestAnimationFrame(tick);
            else resolve();
          };
          raf = requestAnimationFrame(tick);
        });
        return true;
      } catch (error) {
        console.warn('symbiote:', error);
        broken = true;
        return false;
      } finally {
        cancelAnimationFrame(raf);
        swap();
        html.classList.remove('is-charging');
        if (canvas) { canvas.style.display = 'none'; canvas.remove(); }
        goo?.picture(null);
        removeEventListener('wheel', block, listen);
        removeEventListener('touchmove', block, listen);
        removeEventListener('keydown', keys, true);
        voice?.rest();
        release?.();
        busy = null;
      }
    })();
    return busy;
  }

  return { warm, brace, run, get busy() { return !!busy; }, get broken() { return broken; } };
}
