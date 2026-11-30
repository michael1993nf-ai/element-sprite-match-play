// Easing, helpers and a time-based Clock (tweens, waits, behaviours).
// All motion is delta-time based (PERF-6). Adapted from 世界什么样 src/core.js (studio code reuse).

export const Ease = {
  linear: t => t,
  inQuad: t => t * t,
  outQuad: t => 1 - (1 - t) * (1 - t),
  inOutQuad: t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: t => t * t * t,
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  inBack: t => { const c1 = 1.70158; return (c1 + 1) * t * t * t - c1 * t * t; },
  outElastic: t => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1),
  outBounce: t => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

const clampV = (v, a, b) => (a > b ? (a + b) / 2 : v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = arr => arr[(Math.random() * arr.length) | 0];

// ---------------------------------------------------------------- Clock ----
// A clock owns tweens, timed waits and per-frame behaviours. The stage and the
// UI each own one so the UI keeps breathing while a reaction plays.
export class Clock {
  constructor() { this.t = 0; this.tweens = []; this.waits = []; this.behaviours = []; }

  tween(target, to, dur = 0.3, ease = Ease.outQuad, delay = 0) {
    return new Promise(resolve => {
      this.tweens.push({ target, to, from: null, dur: Math.max(dur, 1e-4), ease, delay, el: 0, resolve });
    });
  }
  wait(sec) { return new Promise(resolve => this.waits.push({ at: this.t + sec, resolve })); }
  // fn(dt, age) returns true when finished.
  every(fn) { const b = { fn, age: 0 }; this.behaviours.push(b); return () => { b.dead = true; }; }
  killTweensOf(target) { this.tweens = this.tweens.filter(tw => tw.target !== target); }
  clear() { this.tweens.length = 0; this.waits.length = 0; this.behaviours.length = 0; }
  get busy() { return this.tweens.length > 0 || this.waits.length > 0; }

  update(dt) {
    this.t += dt;
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i];
      if (tw.delay > 0) { tw.delay -= dt; if (tw.delay > 0) continue; }
      if (!tw.from) { tw.from = {}; for (const k in tw.to) tw.from[k] = tw.target[k]; }
      tw.el += dt;
      const p = Math.min(tw.el / tw.dur, 1), e = tw.ease(p);
      for (const k in tw.to) tw.target[k] = tw.from[k] + (tw.to[k] - tw.from[k]) * e;
      if (p >= 1) { this.tweens.splice(i, 1); tw.resolve(); }
    }
    for (let i = this.waits.length - 1; i >= 0; i--) {
      if (this.t >= this.waits[i].at) { const w = this.waits[i]; this.waits.splice(i, 1); w.resolve(); }
    }
    for (let i = this.behaviours.length - 1; i >= 0; i--) {
      const b = this.behaviours[i];
      if (b.dead) { this.behaviours.splice(i, 1); continue; }
      b.age += dt;
      if (b.fn(dt, b.age)) this.behaviours.splice(i, 1);
    }
  }
}
