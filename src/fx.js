// Visual effects: sprite FX, particles, energy orbs, floating numbers. Glows are pre-rendered once (PERF-8).
import { rand } from './core.js';

export const COLORS = {
  fire: ['#FF6A2B', '#FFB347'], water: ['#2FA8FF', '#8FE3FF'], wood: ['#4CC94A', '#B6F06A'],
  earth: ['#D69A3C', '#F2C66B'], heart: ['#FF5C9A', '#FFC2DA'], gold: ['#F5C451', '#FFF1B8'], white: ['#FFFFFF', '#FFFFFF'],
};
export const INK = '#2B2148';

const glowCache = new Map();
export function glow(color, size = 64) {
  const key = color + size;
  if (glowCache.has(key)) return glowCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.18, color); gr.addColorStop(0.5, color + '66'); gr.addColorStop(1, color + '00');
  x.fillStyle = gr; x.fillRect(0, 0, size, size);
  glowCache.set(key, c);
  return c;
}

// Draw an image centred on (ax, ay) of itself. o: {sc, sx, sy, rot, a, add, flip, ax, ay}
export function drawImg(ctx, img, x, y, o = {}) {
  if (!img) return;
  const sc = o.sc ?? 1, w = img.width * sc * (o.sx ?? 1), h = img.height * sc * (o.sy ?? 1);
  ctx.save();
  ctx.globalAlpha *= o.a ?? 1;
  if (o.add || img.meta?.blend === 'add') ctx.globalCompositeOperation = 'lighter';
  ctx.translate(x, y);
  if (o.rot) ctx.rotate(o.rot);
  if (o.flip) ctx.scale(-1, 1);
  ctx.drawImage(img, -(o.ax ?? 0.5) * w, -(o.ay ?? 0.5) * h, w, h);
  ctx.restore();
}

export class FxSprite {
  constructor(img, o) { Object.assign(this, { img, x: 0, y: 0, sc: 1, sx: 1, sy: 1, rot: 0, a: 1, ax: 0.5, ay: 0.5, flip: false, spin: 0, z: 0 }, o); }
  update(dt) { this.rot += this.spin * dt; return !this.dead; }
  draw(ctx) { drawImg(ctx, this.img, this.x, this.y, this); }
}

export class Particles {
  constructor() { this.list = []; }
  burst(x, y, color, n = 12, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), sp = rand(o.min ?? 150, o.max ?? 520);
      this.list.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (o.up ?? 120), life: rand(0.35, o.life ?? 0.8), age: 0,
        size: rand(o.s0 ?? 14, o.s1 ?? 34), color, grav: o.grav ?? 700, drag: o.drag ?? 1.8 });
    }
  }
  add(p) { this.list.push(Object.assign({ age: 0, grav: 0, drag: 0, vx: 0, vy: 0 }, p)); }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i]; p.age += dt;
      if (p.age >= p.life) { L.splice(i, 1); continue; }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k + p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    }
  }
  draw(ctx) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const p of this.list) {
      const f = 1 - p.age / p.life, s = p.size * (0.4 + 0.6 * f) * 2.4;
      ctx.globalAlpha = Math.min(1, f * 1.6);
      ctx.drawImage(glow(p.color), p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.restore();
  }
}

// Energy orb flying from a board cell to the hero along a curve; calls onArrive at the end.
export class Orb {
  constructor(o) { Object.assign(this, o, { t: 0, trail: [] }); this.cx = (this.x0 + this.x1) / 2 + rand(-260, 260); this.cy = Math.min(this.y0, this.y1) - rand(80, 260); }
  update(dt) {
    this.t += dt / this.dur;
    const t = Math.min(1, this.t), e = t * t * (3 - 2 * t), u = 1 - e;
    this.x = u * u * this.x0 + 2 * u * e * this.cx + e * e * this.x1;
    this.y = u * u * this.y0 + 2 * u * e * this.cy + e * e * this.y1;
    // trail samples every 1/60 s of game time, so it looks the same at 30, 60 and 120 Hz (Codex audit P2)
    this.acc = (this.acc || 0) + dt;
    while (this.acc >= 1 / 60) { this.acc -= 1 / 60; this.trail.push(this.x, this.y); if (this.trail.length > 16) this.trail.splice(0, 2); }
    if (t >= 1) { this.onArrive && this.onArrive(); return false; }
    return true;
  }
  draw(ctx) {
    const col = COLORS[this.el][0];
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const n = this.trail.length / 2;
    for (let i = 0; i < n; i++) {
      const s = (18 + 34 * (i / n)) * (this.big ? 1.4 : 1);
      ctx.globalAlpha = 0.15 + 0.5 * (i / n);
      ctx.drawImage(glow(col), this.trail[i * 2] - s / 2, this.trail[i * 2 + 1] - s / 2, s, s);
    }
    ctx.globalAlpha = 1; const s = this.big ? 110 : 74;
    ctx.drawImage(glow(col), this.x - s / 2, this.y - s / 2, s, s);
    ctx.restore();
  }
}

export class FloatText {
  constructor(o) { Object.assign(this, { age: 0, life: 1.1, size: 64, color: '#fff', vy: -120 }, o); }
  update(dt) { this.age += dt; this.y += this.vy * dt; this.vy *= Math.exp(-2.5 * dt); return this.age < this.life; }
  draw(ctx) {
    const f = this.age / this.life, pop = f < 0.12 ? 0.6 + 0.4 * (f / 0.12) * 1.25 : 1;
    ctx.save(); ctx.globalAlpha = f > 0.7 ? (1 - f) / 0.3 : 1;
    ctx.translate(this.x, this.y); ctx.scale(pop, pop);
    ctx.font = `900 ${this.size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = this.size * 0.2; ctx.strokeStyle = INK; ctx.strokeText(this.text, 0, 0);
    ctx.fillStyle = this.color; ctx.fillText(this.text, 0, 0);
    ctx.restore();
  }
}

// Font stack per language. Order matters: the Japanese and Chinese UI fonts also carry full-width Latin/Cyrillic
// glyphs, so putting them first spread Russian out letter by letter (2026-11-30). ES modules export live bindings,
// so text drawn after setFontFor() uses the new stack everywhere.
const LATIN = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const STACKS = {
  ja: 'ui-rounded, "Hiragino Maru Gothic ProN", "Hiragino Sans", "Yu Gothic", Meiryo, "Noto Sans CJK JP", sans-serif',
  'zh-Hans': 'ui-rounded, "SF Pro Rounded", "PingFang SC", "Hiragino Maru Gothic ProN", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif',
  'zh-Hant': 'ui-rounded, "SF Pro Rounded", "PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC", system-ui, sans-serif',
  ko: 'ui-rounded, "SF Pro Rounded", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", system-ui, sans-serif',
};
export let FONT = STACKS['zh-Hans'];
export function setFontFor(lang) { FONT = STACKS[lang] || LATIN; }

// Solid cartoon star (fill + ink outline + highlight), cached per colour. Opaque on purpose: additive glows
// vanish on the dark board, solid stars read at phone size (2026-11-28 clear-feedback rework).
const starCache = new Map();
export function starSprite(color, size = 96) {
  const key = color + size;
  if (starCache.has(key)) return starCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), R = size * 0.44, r = R * 0.5;
  x.translate(size / 2, size / 2 + size * 0.03); x.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r : R; x.lineTo(Math.cos(a) * q, Math.sin(a) * q); }
  x.closePath(); x.lineJoin = 'round'; x.lineWidth = size * 0.07; x.strokeStyle = INK; x.stroke(); x.fillStyle = color; x.fill();
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.beginPath(); x.ellipse(-R * 0.18, -R * 0.3, R * 0.16, R * 0.09, -0.6, 0, 6.283); x.fill();
  starCache.set(key, c); return c;
}

// Opaque flying bits (stars, tile fragments) with spin and gravity; they pop in, then shrink out.
export class Debris {
  constructor() { this.list = []; }
  add(p) { this.list.push(Object.assign({ age: 0, grav: 1600, drag: 0.6, rot: 0, vr: 0, sw: 0 }, p)); }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i]; p.age += dt;
      if (p.age >= p.life) { L.splice(i, 1); continue; }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k + p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    }
  }
  draw(ctx) {
    for (const p of this.list) {
      const u = p.age / p.life, s = p.size * (u < 0.12 ? 0.5 + u / 0.24 : u > 0.6 ? 1 - (u - 0.6) / 0.4 : 1);
      if (s <= 0.5) continue;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      if (p.sw) ctx.drawImage(p.img, p.sx, p.sy, p.sw, p.sh, -s / 2, -s / 2, s, s);
      else ctx.drawImage(p.img, -s / 2, -s / 2, s, s);
      ctx.restore();
    }
  }
}

// Code-drawn magic piece, used only while the generated tile_magic image is missing.
export function magicTileFallback(size = 192) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), m = size / 2, R = size * 0.42;
  x.beginPath(); x.arc(m, m, R, 0, 6.283);
  if (x.createConicGradient) {
    const g = x.createConicGradient(0, m, m);
    ['#FF6A2B', '#F2C66B', '#4CC94A', '#2FA8FF', '#FF5C9A', '#FF6A2B'].forEach((col, i, a) => g.addColorStop(i / (a.length - 1), col));
    x.fillStyle = g;
  } else x.fillStyle = '#B98CFF';
  x.fill();
  const w = x.createRadialGradient(m - R * 0.25, m - R * 0.3, 0, m, m, R);
  w.addColorStop(0, 'rgba(255,255,255,0.95)'); w.addColorStop(0.45, 'rgba(255,255,255,0.25)'); w.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = w; x.fill();
  x.lineWidth = size * 0.045; x.strokeStyle = INK; x.stroke();
  x.drawImage(starSprite('#FFFFFF', 96), m - R * 0.55, m - R * 0.55, R * 1.1, R * 1.1);
  return c;
}
