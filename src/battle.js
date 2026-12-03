// One boss fight: match-3 board below, real-time battle above.
// Flow: clear tiles -> energy orbs fly into Lumi -> after the cascade, one cast per element (merged, chain bonus)
// -> skill hits the boss on its impact frame (PS-03). The boss charges and attacks on its own clock and drops hazards.
import { Clock, Ease, rand, clamp } from './core.js';
import { Board, TYPES } from './board.js';
import { COLORS, FxSprite, Particles, Debris, Orb, FloatText, drawImg, glow, starSprite, INK, FONT } from './fx.js';
import { rr, panel, button, hit, icon, star, bar, text } from './ui.js';
import { t } from './i18n.js';
import { platform } from './platform.js';

import { LEVELS } from './levels.js';
export { LEVELS };
const BEATS = { water: 'fire', fire: 'wood', wood: 'earth', earth: 'water' };
export const strongVs = el => Object.keys(BEATS).find(k => BEATS[k] === el);
export const weakVs = el => BEATS[el];
const elemMult = (el, bossEl) => (BEATS[el] === bossEl ? 1.5 : BEATS[bossEl] === el ? 0.75 : 1);
const TIER_MULT = [1, 1.5, 2.2];
// Praise words stay English in every language (user decision 2026-11-28), like the genre's familiar call-outs.
const PRAISE = ['Good!', 'Great!', 'Excellent!', 'Amazing!', 'Unbelievable!'];
const N = 7, CELL = 140;
const MAX_HZ = 6, HZ_LIFE = 20;   // hazards on the board at most; seconds before a rock/vine/bubble crumbles
// one flat-colour copy of an image's silhouette (cached), used for the elite boss's rim; weak, so released boss art
// takes its copy with it (a Map kept every elite pose ever drawn alive)
const tintCache = new WeakMap();
function tinted(img, color) {
  const key = img; let c = tintCache.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  tintCache.set(key, c); return c;
}

export class Battle {
  constructor(game, li, boss = LEVELS[li].boss) {
    this.game = game; this.li = li; this.L = boss === LEVELS[li].boss ? LEVELS[li] : { ...LEVELS[li], boss }; this.img = game.img; this.sfx = game.sfx;
    this.clock = new Clock();
    this.board = new Board(N); this.board.fill();
    this.parts = new Particles(); this.debris = new Debris(); this.fx = []; this.topFx = []; this.orbs = []; this.texts = [];
    this.hero = { hp: 100, max: 100, ghost: 1, shield: 0, pose: 'idle', poseT: 0, x: 270, y: 0, sc: 0.58, sx: 1, sy: 1, ox: 0, oy: 0, flash: 0, glow: 0, glowEl: 'fire' };
    this.boss = { hp: this.L.hp, max: this.L.hp, ghost: 1, pose: 'idle', poseT: 0, x: 800, y: 0, sc: 0.6, sx: 1, sy: 1, ox: 600, oy: 0, flash: 0 };
    this.charge = 0; this.period = this.L.period; this.tele = false; this.attacking = false; this.enraged = false;
    this.state = 'intro'; this.busy = true; this.casting = false; this.castQueue = [];
    this.sel = null; this.drag = null; this.lastInput = 0; this.hint = null; this.guide = null;
    this.freeze = 0; this.slow = 1; this.shakeA = 0; this.flash = 0; this.flashColor = '#fff'; this.tint = 0; this.alarm = 0;
    this.result = null; this.paused = false; this.buttons = {};
    this.layout(game.DH, game.safeTop, game.safeBottom);
    this.sfx.music('battle');
    this.intro();
  }

  // ------------------------------------------------------------------ layout ----
  layout(DH, safeTop = 0, safeBottom = 0) {
    this.DH = DH; this.safeTop = safeTop; this.DW = this.game.DW || 1080; this.land = !!this.game.landscape;
    if (this.land) {
      // Landscape (desktop / Poki 16:9): board on the right, battle stage on the left. The stage art keeps its portrait
      // composition (hero spot ~25 %, boss ledge ~74 % of the art) and is scaled up until it fills the full height.
      const S = N * CELL;
      this.bx = this.DW - 60 - S; this.by = Math.max(40, (DH - S) / 2);
      // the floor sits at most 240 above the bottom: the art turns dark under ~40 % of its height (that part sits behind
      // the portrait board), and a taller-than-16:9 window (iPad / 4:3) used to show a dark band under the stage
      const pw = this.bx - 40, floor = DH - Math.min(DH * 0.22, 240);
      const bw = Math.max(pw * 1.28, (floor / 0.335) * 0.5625), bh = bw / 0.5625;
      this.stage = { w: pw, cx: pw / 2 };
      this.bg = { x: pw / 2 - bw / 2, y: floor - bh * 0.335, w: bw, h: bh };
      this.hero.x = Math.max(this.bg.x + bw * 0.25, 190); this.boss.x = Math.min(this.bg.x + bw * 0.74, pw - 170);
      this.hero.y = floor; this.boss.y = this.bg.y + bh * 0.30;
      this.hudK = Math.min(1, pw / 1080); this.hudX = (pw - 1080 * this.hudK) / 2;
      this.hudY = safeTop + 24;
    } else {
      this.bx = 50; this.by = DH - 50 - safeBottom - N * CELL;
      let H = (this.by + 30) / 0.42, W = H * 0.5625;
      if (W < 1080) { W = 1080; H = 1920; }
      this.bg = { x: (1080 - W) / 2, y: 0, w: W, h: H };
      this.stage = { w: 1080, cx: 540 };
      this.hero.x = 270; this.boss.x = 800;
      this.hero.y = H * 0.335; this.boss.y = H * 0.30;
      const top = Math.min(this.hero.y - 380, 120);
      this.hudY = Math.max(safeTop + 24, top < 120 ? 24 + safeTop : 24);
      this.hudK = 1; this.hudX = 0;
    }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const tl = this.board.g[r][c];
      if (tl && !tl.anim) { tl.x = this.cx(c); tl.y = this.cy(r); }
    }
    if (this.paused) this.placePauseButtons();
    if (this.result) this.placeResultButtons();
    // the pause button is drawn inside the (possibly scaled) HUD, but hit-tested in design space
    const bw = 104;
    this.pauseHud = { x: 540 - bw / 2, y: this.hudY - 6, w: bw, h: bw, icon: 'pause' };
    const k = this.hudK;
    this.buttons.pause = { x: this.hudX + this.pauseHud.x * k, y: this.hudY - 6, w: bw * k, h: bw * k, icon: 'pause' };
  }
  cx(c) { return this.bx + c * CELL + CELL / 2; }
  cy(r) { return this.by + r * CELL + CELL / 2; }
  cellAt(x, y) {
    const c = Math.floor((x - this.bx) / CELL), r = Math.floor((y - this.by) / CELL);
    return r >= 0 && c >= 0 && r < N && c < N ? { r, c } : null;
  }
  heroCore() { return { x: this.hero.x + 10, y: this.hero.y - 150 }; }
  bossCore() { return { x: this.boss.x + this.boss.ox, y: this.boss.y - 170 }; }

  // ------------------------------------------------------------------ flow ----
  async intro() {
    const ck = this.clock;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const tl = this.board.g[r][c];
      tl.x = this.cx(c); tl.y = this.cy(r) - 1100; tl.anim = true;
      ck.tween(tl, { y: this.cy(r) }, 0.45, Ease.outBack, 0.05 + (N - 1 - r) * 0.05 + c * 0.02).then(() => { tl.anim = false; this.snap(tl, r, c); });
    }
    ck.tween(this.boss, { ox: 0 }, 0.7, Ease.outBack, 0.2);
    this.banner = { text: t('boss_' + this.L.boss), sub: t('level', { n: this.li + 1 }), a: 0, y: 0 };
    ck.tween(this.banner, { a: 1 }, 0.25, Ease.outQuad, 0.5);
    await ck.wait(1.7);
    ck.tween(this.banner, { a: 0 }, 0.3);
    this.state = 'play'; this.busy = false; this.lastInput = ck.t;
    if (!this.game.tutSeen('swap')) this.startGuide('swap');
    platform.start();
  }

  input(type, x, y) {
    if (type === 'cancel') { this.drag = null; this.sel = null; return; }
    if (this.result) { if (type === 'down') this.resultTap(x, y); return; }
    if (this.paused) { if (type === 'down') this.pauseTap(x, y); return; }
    if (type === 'down' && hit(this.buttons.pause, x, y) && this.state === 'play') { this.sfx.play('ui'); this.setPaused(true); return; }
    if (this.state !== 'play') return;
    if (type === 'down') {
      const p = this.cellAt(x, y);
      this.lastInput = this.clock.t; this.hint = null;
      if (!p) { this.sel = null; return; }
      this.drag = { p, x, y, done: false };
    } else if (type === 'move' && this.drag && !this.drag.done) {
      const dx = x - this.drag.x, dy = y - this.drag.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 42) {
        const d = Math.abs(dx) > Math.abs(dy) ? { r: 0, c: Math.sign(dx) } : { r: Math.sign(dy), c: 0 };
        const q = { r: this.drag.p.r + d.r, c: this.drag.p.c + d.c };
        this.drag.done = true; this.sel = null;
        if (q.r >= 0 && q.c >= 0 && q.r < N && q.c < N) this.trySwap(this.drag.p, q);
      }
    } else if (type === 'up' && this.drag) {
      if (!this.drag.done) {
        const p = this.drag.p, s = this.sel;
        if (s && Math.abs(s.r - p.r) + Math.abs(s.c - p.c) === 1) { this.sel = null; this.trySwap(s, p); }
        else if (s && s.r === p.r && s.c === p.c) this.sel = null;
        else { this.sel = p; this.sfx.play('swap'); }
      }
      this.drag = null;
    }
  }

  async trySwap(a, b) {
    if (this.busy) return;
    const B = this.board, ta = B.get(a.r, a.c), tb = B.get(b.r, b.c);
    if (!B.movable(a) || !B.movable(b)) {          // PS-08: the hazard tile itself reacts
      const bad = !B.movable(a) ? ta : tb;
      this.wiggle(bad); this.sfx.play('nope'); return;
    }
    this.busy = true; this.sfx.play('swap');
    const ck = this.clock;
    await Promise.all([ck.tween(ta, { x: this.cx(b.c), y: this.cy(b.r) }, 0.13, Ease.inOutQuad), ck.tween(tb, { x: this.cx(a.c), y: this.cy(a.r) }, 0.13, Ease.inOutQuad)]);
    B.swap(a, b); this.snap(ta, b.r, b.c); this.snap(tb, a.r, a.c);
    const seeds = this.comboSeeds(a, b);
    if (!seeds && !B.findGroups().length) {
      B.swap(a, b); this.sfx.play('nope');
      await Promise.all([ck.tween(ta, { x: this.cx(a.c), y: this.cy(a.r) }, 0.2, Ease.outBack), ck.tween(tb, { x: this.cx(b.c), y: this.cy(b.r) }, 0.2, Ease.outBack)]);
      this.snap(ta, a.r, a.c); this.snap(tb, b.r, b.c);
      this.busy = false; return;
    }
    if (this.guide?.k === 'swap') this.endGuide(true);
    await this.resolve({ a, b }, seeds);
    this.busy = false;
  }

  // Swapping a magic piece, or two special pieces, sets off a combo where the pieces meet (after the swap).
  comboSeeds(a, b) {
    const B = this.board, A = B.get(a.r, a.c), Z = B.get(b.r, b.c);
    if (!B.isCombo(a, b)) return null;
    if (A.t === 'magic' && Z.t === 'magic') return [{ r: b.r, c: b.c, kind: 'all', also: [a] }];
    if (A.t === 'magic' || Z.t === 'magic') {
      const m = A.t === 'magic' ? a : b, o = A.t === 'magic' ? Z : A;
      return [{ r: m.r, c: m.c, kind: o.sp ? 'convert' : 'color', type: o.t, sp: o.sp }];
    }
    const line = x => x === 'row' || x === 'col';
    const kind = line(A.sp) && line(Z.sp) ? 'cross' : A.sp === 'bomb' && Z.sp === 'bomb' ? 'bomb2' : 'big3';
    return [{ r: b.r, c: b.c, kind, el: A.t, also: [a] }];
  }

  wiggle(tl) {
    if (!tl) return;
    const x0 = tl.x; this.clock.every((dt, age) => { tl.x = x0 + Math.sin(age * 60) * 10 * (1 - age / 0.3); if (age >= 0.3) { tl.x = x0; return true; } });
  }

  // One player move: clear groups, create special pieces, set off blasts (which chain into other specials),
  // drop and refill, repeat for the cascade. Every cleared gem becomes an energy orb for Lumi.
  async resolve(swap = null, seeds = null) {
    const B = this.board, ck = this.clock, acc = {};
    let chain = 0;
    for (;;) {
      const groups = B.findGroups();
      if ((!groups.length && !seeds) || this.state !== 'play') break;
      chain++;
      const rm = new Map(), born = new Set(), fired = new Set(), queue = [];
      const key = (r, c) => r * N + c;
      let bestTier = 1, bigX = this.bx + N * CELL / 2, bigY = this.by + 300, blastLevel = 0, endAt = 0.2;
      const mark = (r, c, at, o = {}) => {
        const k = key(r, c);
        if (born.has(k) || rm.has(k) || !B.get(r, c)) return;
        rm.set(k, Object.assign({ r, c, at }, o)); queue.push(k);
      };
      const detonate = (r, c, kind, o, at) => {
        const cells = this.blastCells(r, c, kind, o);
        ck.wait(at).then(() => this.blastFx(r, c, kind, o, cells));
        for (const p of cells) {
          if (kind === 'convert') {      // magic + special: every gem of that colour turns into the special, then goes off
            const tl = B.get(p.r, p.c); tl.sp = o.sp === 'bomb' ? 'bomb' : Math.random() < 0.5 ? 'row' : 'col';
            ck.wait(at + p.d).then(() => { tl.flash = 1; this.ring(tl.x, tl.y, '#FFFFFF', 1, 100, 0.25, 8); });
            mark(p.r, p.c, at + p.d + 0.35);
          } else mark(p.r, p.c, at + p.d);
        }
        blastLevel = Math.max(blastLevel, { row: 2, col: 2, bomb: 3, color: 4, cross: 4, big3: 5, bomb2: 5, convert: 5, all: 5 }[kind] || 2);
      };

      // 1. matched groups (Happy Elements convention: the group swells together, then bursts on one beat)
      groups.forEach((g, gi) => {
        const a = acc[g.t] || (acc[g.t] = { n: 0, tier: 1 });
        a.tier = Math.max(a.tier, g.tier);
        const tiles = g.cells.map(p => B.get(p.r, p.c));
        // user 2026-11-28: the magic piece was too strong, so every 5+ match (straight, L or T) makes a bomb and a
        // 4-match makes no piece (it still casts the stronger tier-2 skill). Line and magic pieces are no longer created.
        const make = g.cells.length >= 5 ? 'bomb' : null;
        let mx = tiles.reduce((s, tl) => s + tl.x, 0) / tiles.length, my = tiles.reduce((s, tl) => s + tl.y, 0) / tiles.length;
        let spawn = null;
        if (make) {
          const free = g.cells.filter(p => !B.get(p.r, p.c).sp);
          spawn = (swap && free.find(p => (p.r === swap.a.r && p.c === swap.a.c) || (p.r === swap.b.r && p.c === swap.b.c))) ||
                  free.sort((u, v) => Math.hypot(this.cx(u.c) - mx, this.cy(u.r) - my) - Math.hypot(this.cx(v.c) - mx, this.cy(v.r) - my))[0] || null;
          if (spawn) { mx = this.cx(spawn.c); my = this.cy(spawn.r); born.add(key(spawn.r, spawn.c)); }
        }
        const big = g.tier >= 2, gather = big ? 0.14 + (g.tier - 2) * 0.06 : 0, base = gi * 0.05, swell = big ? 0.05 : 0.08, boom = base + gather + swell;
        if (big) {
          bestTier = Math.max(bestTier, g.tier); bigX = mx; bigY = my;
          for (const tl of tiles) {
            ck.tween(tl, { x: tl.x + (mx - tl.x) * 0.22, y: tl.y + (my - tl.y) * 0.22, s: 0.86 }, gather, Ease.inQuad, base);
            tl.flash = 0; ck.tween(tl, { flash: 0.8 }, gather, Ease.inQuad, base);
          }
          this.sfx.play('gather', { tier: g.tier });
          ck.wait(boom).then(() => this.bigBurst(mx, my, g.t, g.tier));
        }
        ck.wait(boom).then(() => this.sfx.play('match', { el: g.t, chain, n: tiles.length }));
        if (spawn) {
          const st = B.get(spawn.r, spawn.c);
          a.n++;                                  // the cell that becomes the bomb still counts as energy (5 match = 5)
          ck.wait(boom).then(() => { this.makeSpecial(st, make); this.spawnOrb(g.t, st.x, st.y, big, false); });
        }
        g.cells.forEach((p, i) => {
          if (spawn && p.r === spawn.r && p.c === spawn.c) return;
          mark(p.r, p.c, boom + i * 0.01, { swell, big, last: i === g.cells.length - 1 });
        });
      });

      // 2. a combo swap
      if (seeds) {
        for (const sd of seeds) {
          for (const p of [sd, ...(sd.also || [])]) { const tl = B.get(p.r, p.c); fired.add(tl.id); mark(p.r, p.c, 0.05); }
          detonate(sd.r, sd.c, sd.kind, sd, 0.12);
        }
        seeds = null;
      }

      // 3. specials caught in a clear or a blast go off too (chain reactions)
      while (queue.length) {
        const m = rm.get(queue.shift()), tl = B.get(m.r, m.c);
        if (fired.has(tl.id) || (!tl.sp && tl.t !== 'magic')) continue;
        fired.add(tl.id);
        if (tl.t === 'magic') detonate(m.r, m.c, 'color', { type: this.commonType() }, m.at + 0.06);
        else detonate(m.r, m.c, tl.sp, { el: tl.t }, m.at + 0.06);
      }

      // 4. play the clears
      const removed = [];
      for (const m of rm.values()) {
        const tl = B.get(m.r, m.c); removed.push({ r: m.r, c: m.c });
        endAt = Math.max(endAt, m.at + 0.2);
        if (TYPES.includes(tl.t)) (acc[tl.t] || (acc[tl.t] = { n: 0, tier: 1 })).n++;
        if (m.swell) ck.wait(Math.max(0, m.at - m.swell)).then(() => { tl.rot = rand(-0.1, 0.1); ck.tween(tl, { s: m.big ? 1.05 : 1.22, flash: 0.55 }, m.swell, Ease.outQuad); });
        else ck.wait(Math.max(0, m.at - 0.05)).then(() => { ck.tween(tl, { s: 1.15, flash: 0.9 }, 0.05, Ease.outQuad); });
        ck.wait(m.at).then(() => {
          tl.s = 0; tl.a = 0; tl.flash = 0;
          if (tl.hz) this.clearHazard(tl, true);
          this.tileBurst(tl, m.big, rm.size > 20);   // lite: huge clears would put hundreds of bits on screen (PERF-5)
          if (TYPES.includes(tl.t)) ck.wait(0.05).then(() => this.spawnOrb(tl.t, tl.x, tl.y, m.big, m.last));
        });
      }
      for (const p of removed) for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const tl = B.get(p.r + dr, p.c + dc);
        if (tl && tl.hz && !rm.has(key(p.r + dr, p.c + dc))) this.clearHazard(tl, true);
      }
      // praise callout: the bigger the match, the blast or the cascade, the bigger the word; after the burst, above it
      const level = Math.max(bestTier === 3 ? 4 : bestTier === 2 ? 2 : 0, chain >= 5 ? 5 : chain >= 4 ? 4 : chain >= 3 ? 3 : chain >= 2 ? 1 : 0, blastLevel);
      if (level) ck.wait(bestTier > 1 || blastLevel ? 0.32 : 0.12).then(() => this.praise(level, bestTier > 1 ? bigX : this.bx + N * CELL / 2, bestTier > 1 ? bigY - 190 : this.by + 330));
      await ck.wait(endAt);
      const moves = B.collapse(removed);
      let longest = 0;
      for (const m of moves) {
        const tl = m.tile, dist = m.toRow - m.fromRow, dur = 0.1 + 0.045 * dist;
        tl.x = this.cx(m.c); tl.y = this.cy(m.fromRow); tl.s = 1; tl.a = 1; tl.rot = 0; tl.flash = 0; tl.anim = true;
        longest = Math.max(longest, dur);
        ck.tween(tl, { y: this.cy(m.toRow) }, dur, Ease.inQuad).then(() => { tl.anim = false; this.snap(tl, m.toRow, m.c); this.squash(tl); });
      }
      await ck.wait(longest + 0.06);
      swap = null;
    }
    if (this.state === 'play' && !B.findMove()) await this.reshuffle();
    if (chain > 0) {
      const ready = ck.t + 0.35;
      for (const el of TYPES) {
        const a = acc[el]; if (!a || !a.n) continue;
        let tier = a.tier;
        if (a.n >= 9) tier = 3; else if (a.n >= 6) tier = Math.max(tier, 2);
        this.castQueue.push({ el, n: a.n, tier, chain, ready });
      }
    }
  }

  commonType() {
    const n = {}; for (const tl of this.board.g.flat()) if (TYPES.includes(tl.t)) n[tl.t] = (n[tl.t] || 0) + 1;
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || 'fire';
  }

  // Cells hit by a blast, each with a delay (d) so the clear travels outward from the source.
  blastCells(r, c, kind, o) {
    const B = this.board, out = [], add = (rr, cc, d) => { if (B.get(rr, cc) && !(rr === r && cc === c)) out.push({ r: rr, c: cc, d }); };
    const row = (R, k = 0) => { for (let cc = 0; cc < N; cc++) add(R, cc, Math.abs(cc - c) * 0.035 + k); };
    const col = (C, k = 0) => { for (let rr = 0; rr < N; rr++) add(rr, C, Math.abs(rr - r) * 0.035 + k); };
    const diamond = R => { for (let rr = 0; rr < N; rr++) for (let cc = 0; cc < N; cc++) { const d = Math.abs(rr - r) + Math.abs(cc - c); if (d <= R) add(rr, cc, d * 0.04); } };
    if (kind === 'row') row(r);
    else if (kind === 'col') col(c);
    else if (kind === 'bomb') diamond(2);
    else if (kind === 'bomb2') diamond(4);
    else if (kind === 'cross') { row(r); col(c); }
    else if (kind === 'big3') { for (const k of [-1, 0, 1]) { if (r + k >= 0 && r + k < N) row(r + k); if (c + k >= 0 && c + k < N) col(c + k); } }
    else if (kind === 'all') diamond(99);
    else {   // color / convert: every gem of one colour, struck one after another
      const list = [];
      for (let rr = 0; rr < N; rr++) for (let cc = 0; cc < N; cc++) { const tl = B.get(rr, cc); if (tl && tl.t === o.type && !(rr === r && cc === c)) list.push({ r: rr, c: cc }); }
      list.sort((u, v) => Math.hypot(u.r - r, u.c - c) - Math.hypot(v.r - r, v.c - c));
      list.forEach((p, i) => out.push({ r: p.r, c: p.c, d: 0.1 + i * 0.045 }));
    }
    const seen = new Set();
    return out.filter(p => { const k = p.r * N + p.c; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  blastFx(r, c, kind, o, cells) {
    const x = this.cx(c), y = this.cy(r), col = COLORS[o.el] || COLORS[o.type] || COLORS.gold;
    if (kind === 'row' || kind === 'col') this.beam(x, y, kind, col, 1);
    else if (kind === 'cross') { this.beam(x, y, 'row', col, 1.25); this.beam(x, y, 'col', col, 1.25); }
    else if (kind === 'big3') {
      for (const k of [-1, 0, 1]) { if (r + k >= 0 && r + k < N) this.beam(x, y + k * CELL, 'row', col, 1.3); if (c + k >= 0 && c + k < N) this.beam(x + k * CELL, y, 'col', col, 1.3); }
    } else if (kind === 'bomb' || kind === 'bomb2') this.bombFx(x, y, col, kind === 'bomb2' ? 1.8 : 1);
    else this.magicFx(x, y, cells, col, kind);
  }

  // Line piece: a beam shoots both ways along the row/column, a bright head racing to each edge.
  beam(x, y, dir, col, w = 1) {
    const b = { p: 0, a: 1 }, S = N * CELL, H = 44 * w, horiz = dir === 'row';
    this.topFx.push({ update: () => b.a > 0.01, draw: ctx => {
      ctx.save(); ctx.beginPath(); ctx.rect(this.bx, this.by, S, S); ctx.clip();
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = b.a;
      ctx.translate(x, y); if (!horiz) ctx.rotate(Math.PI / 2);
      const ext = S * b.p, gr = ctx.createLinearGradient(0, -H, 0, H);
      gr.addColorStop(0, col[0] + '00'); gr.addColorStop(0.3, col[0] + 'AA'); gr.addColorStop(0.45, '#FFFFFF'); gr.addColorStop(0.55, '#FFFFFF');
      gr.addColorStop(0.7, col[0] + 'AA'); gr.addColorStop(1, col[0] + '00');
      ctx.fillStyle = gr; ctx.fillRect(-ext, -H, ext * 2, H * 2);
      const hs = 120 * w; for (const sx of [-ext, ext]) ctx.drawImage(glow('#FFFFFF', 128), sx - hs / 2, -hs / 2, hs, hs);
      ctx.restore(); } });
    this.clock.tween(b, { p: 1 }, 0.26, Ease.outQuad);
    this.clock.tween(b, { a: 0 }, 0.22, Ease.inQuad, 0.2);
    this.shake(9 * w); this.sfx.play('line'); this.sfx.duck(-5, 0.3);
  }

  // Bomb piece: hit-stop, a fat shockwave that covers the blast area, centre light, sparks, shake.
  bombFx(x, y, col, k) {
    if (!this.game.tutSeen('bomb')) { this.game.tutMark('bomb'); if (this.guide?.k === 'bomb') this.guide = null; }
    this.freeze = Math.max(this.freeze, 0.05 * k);
    this.shake(16 * k);
    this.ring(x, y, col[1], 2, 330 * k, 0.4, 34); this.clock.wait(0.06).then(() => this.ring(x, y, '#FFFFFF', 1, 260 * k, 0.35, 16));
    const L = { r: 200 * k, a: 1 };
    this.topFx.push({ update: () => L.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = L.a;
      ctx.drawImage(glow(col[1], 128), x - L.r, y - L.r, L.r * 2, L.r * 2);
      ctx.drawImage(glow('#FFFFFF', 128), x - L.r * 0.5, y - L.r * 0.5, L.r, L.r); ctx.restore(); } });
    this.clock.tween(L, { r: L.r * 1.6, a: 0 }, 0.35, Ease.outQuad);
    this.parts.burst(x, y, col[0], 30, { max: 1000 * k, life: 0.7, s0: 16, s1: 34, up: 120 });
    for (let i = 0; i < 8; i++) {
      const a = i * 0.785 + rand(-0.2, 0.2), sp = rand(600, 900) * k;
      this.debris.add({ img: starSprite(i % 2 ? '#FFF1B8' : col[1]), x, y, size: rand(56, 80), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 300, vr: rand(-10, 10), life: 0.8, grav: 1500, drag: 1.4 });
    }
    this.sfx.play('bomb', { k }); this.sfx.duck(-9, 0.6);
  }

  // Magic piece: lightning from the piece to every gem of the chosen colour, one after another.
  magicFx(x, y, cells, col, kind) {
    const ck = this.clock, g0 = { a: 1, r: 150 };
    this.topFx.push({ update: () => g0.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = g0.a;
      const T = ck.t * 4;
      ['fire', 'water', 'wood', 'earth', 'heart'].forEach((e, i) => { const a = T + i * 1.257, d = 30; ctx.drawImage(glow(COLORS[e][1], 128), x + Math.cos(a) * d - g0.r / 2, y + Math.sin(a) * d - g0.r / 2, g0.r, g0.r); });
      ctx.drawImage(glow('#FFFFFF', 128), x - 70, y - 70, 140, 140); ctx.restore(); } });
    const last = cells.length ? cells[cells.length - 1].d : 0.2;
    ck.tween(g0, { r: 240 }, 0.2, Ease.outQuad); ck.tween(g0, { a: 0 }, 0.3, Ease.inQuad, last + 0.1);
    if (kind === 'all') { this.flash = 0.6; this.flashColor = '#FFFFFF'; this.shake(24); }
    this.sfx.play('magic'); this.sfx.duck(-8, last + 0.4);
    for (const p of cells) ck.wait(Math.max(0, p.d - 0.07)).then(() => {
      const tx = this.cx(p.c), ty = this.cy(p.r), pts = [];
      for (let i = 0; i <= 8; i++) { const u = i / 8, j = i === 0 || i === 8 ? 0 : rand(-26, 26); pts.push([x + (tx - x) * u + j * (ty - y) / Math.hypot(tx - x, ty - y || 1), y + (ty - y) * u - j * (tx - x) / Math.hypot(tx - x || 1, ty - y)]); }
      const b = { a: 1 };
      this.topFx.push({ update: () => b.a > 0.01, draw: ctx => {
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = b.a; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (const [w, cl] of [[22, col[0] + '88'], [9, col[1]], [4, '#FFFFFF']]) {
          ctx.strokeStyle = cl; ctx.lineWidth = w; ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke();
        }
        ctx.restore(); } });
      ck.tween(b, { a: 0 }, 0.28, Ease.inQuad, 0.05);
      this.sfx.play('zap');
    });
  }

  // A new special piece pops into place where the match was made.
  makeSpecial(tl, kind) {
    if (kind === 'magic') { tl.t = 'magic'; tl.sp = null; } else tl.sp = kind;
    tl.s = 0.3; tl.a = 1; tl.flash = 1; tl.rot = 0;
    this.clock.tween(tl, { s: 1.3 }, 0.12, Ease.outQuad).then(() => this.clock.tween(tl, { s: 1, flash: 0 }, 0.25, Ease.outBack));
    this.ring(tl.x, tl.y, '#FFFFFF', 1, 150, 0.35, 12);
    this.sparkle(tl.x, tl.y, '#FFF1B8', 1.6);
    this.sfx.play('special', { kind });
    if (kind === 'bomb' && !this.guide && !this.game.tutSeen('bomb')) this.startGuide('bomb', [tl]);
  }

  snap(tl, r, c) { if (this.board.get(r, c) === tl) { tl.x = this.cx(c); tl.y = this.cy(r); } }
  squash(tl) { const ck = this.clock; tl.sy = 0.86; tl.sx = 1.1; ck.tween(tl, { sy: 1, sx: 1 }, 0.18, Ease.outBack); }

  // Shuffle until there is a move. Hazards stay put while shuffling, so if they lock the board too tightly a hazard
  // is cleared (one at a time) and it shuffles again: the board can never stay without a move (Codex audit P1).
  async reshuffle() {
    const ck = this.clock, B = this.board;
    this.hint = null;
    await Promise.all(B.g.flat().map(tl => (tl.hz ? null : ck.tween(tl, { s: 0 }, 0.18, Ease.inBack))));
    let ok = B.shuffle();
    for (let guard = 0; !ok && guard < 60; guard++) {
      const locked = B.g.flat().filter(tl => tl.hz);
      if (locked.length) this.clearHazard(locked[(Math.random() * locked.length) | 0]);
      ok = B.shuffle();
    }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const tl = B.g[r][c]; tl.x = this.cx(c); tl.y = this.cy(r); tl.s = tl.hz ? 1 : 0; tl.a = 1; }
    await Promise.all(B.g.flat().map(tl => (tl.hz ? null : ck.tween(tl, { s: 1 }, 0.25, Ease.outBack))));
  }
  // Called when the board may have lost its last move outside a player's turn (a hazard just landed).
  async ensureMove() {
    if (this.state !== 'play' || this.busy || this.board.findMove()) return;
    this.busy = true;
    await this.reshuffle();
    this.busy = false; this.lastInput = this.clock.t;
  }

  // Energy flies into Lumi. Each orb gives her a small bump; the last orb of a 4/5 match is a power-up:
  // squash-and-stretch, an aura ring and a sparkle shower so the player sees the big match land in her.
  spawnOrb(el, x, y, big = false, last = false) {
    const h = this.heroCore(), H = this.hero;
    this.orbs.push(new Orb({ el, big, x0: x, y0: y, x1: h.x + rand(-30, 30), y1: h.y + rand(-30, 30), dur: rand(0.46, 0.58),
      onArrive: () => {
        if (this.state !== 'play') return;
        this.sfx.play('absorb');
        H.glow = 1; H.glowEl = el;
        H.sx = 1.06; H.sy = 0.95; this.clock.tween(H, { sx: 1, sy: 1 }, 0.22, Ease.outBack);
        this.parts.burst(h.x, h.y, COLORS[el][1], big ? 6 : 3, { max: big ? 420 : 240, life: 0.45, grav: 0 });
        if (big && last) {
          H.sx = 1.28; H.sy = 0.8; this.clock.tween(H, { sx: 1, sy: 1 }, 0.45, Ease.outElastic);
          this.ring(h.x, h.y, COLORS[el][0], 2); this.ring(h.x, h.y, '#FFFFFF', 1);
          this.sparkle(h.x, h.y, '#FFFFFF', 2.2);
          for (let i = 0; i < 18; i++) this.parts.add({ x: h.x + rand(-90, 90), y: h.y + rand(-60, 90), vx: rand(-40, 40), vy: rand(-380, -160), life: rand(0.5, 0.9), size: rand(14, 26), color: COLORS[el][i % 2], drag: 1.2 });
          this.sfx.play('charge'); this.sfx.vocal('cat_charge', { gap: 1.5 });
        }
      } }));
  }

  // One tile breaking: white flash disc larger than the cell, a coloured ring, the tile image split into four
  // spinning pieces, and solid stars thrown out and falling. Opaque pieces read on the dark board at phone size.
  tileBurst(tl, big, lite = false) {
    const c = COLORS[tl.t] || COLORS.gold, im = this.img['tile_' + tl.t], k = big ? 1.2 : 1, x = tl.x, y = tl.y, ck = this.clock;
    const f = { r: 48 * k, a: 1 };
    this.topFx.push({ update: () => f.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = f.a;
      const g = f.r * 2.4, w = f.r * 1.5;
      ctx.drawImage(glow(c[1], 128), x - g, y - g, g * 2, g * 2);
      ctx.drawImage(glow('#FFFFFF', 128), x - w, y - w, w * 2, w * 2);
      ctx.restore(); } });
    ck.tween(f, { r: 80 * k, a: 0 }, 0.18, Ease.outQuad);
    if (!lite) this.ring(x, y, c[1], 1, 112 * k, 0.28, 12);
    if (im) {
      const W = im.width / 2, H = im.height / 2, sz = 118 / 2 * 1.15;
      for (let q = 0; q < 4; q++) {
        const dx = q % 2 ? 1 : -1, dy = q < 2 ? -1 : 1;
        this.debris.add({ img: im, sx: (q % 2) * W, sy: (q >> 1) * H, sw: W, sh: H, x: x + dx * 22, y: y + dy * 22, size: sz,
          vx: dx * rand(200, 340) * k, vy: dy * rand(120, 240) - rand(380, 520) * k, vr: dx * rand(5, 10), rot: 0, life: rand(0.5, 0.62), grav: 2300 });
      }
    }
    const n = lite ? 2 : big ? 6 : 4, a0 = rand(0, 6.283);
    for (let i = 0; i < n; i++) {
      const a = a0 + i * 6.283 / n + rand(-0.3, 0.3), sp = rand(380, 620) * k;
      this.debris.add({ img: starSprite(i % 2 ? '#FFF1B8' : c[1]), x, y, size: rand(46, 66) * k, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 260,
        vr: rand(-9, 9), rot: rand(0, 6), life: rand(0.55, 0.75), grav: 1500, drag: 1.2 });
    }
    this.parts.burst(x, y, c[1], 5, { max: 380, life: 0.45, s0: 14, s1: 26, up: 60 });
  }

  // 4-point star sparkle (additive), grows and spins out.
  sparkle(x, y, color, k = 1) {
    const s = { x, y, sz: 20 * k, a: 1, rot: rand(0, 1) };
    this.topFx.push({ update: () => s.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = s.a; ctx.translate(s.x, s.y); ctx.rotate(s.rot);
      for (const [w, col] of [[s.sz * 0.28, color], [s.sz * 0.12, '#FFFFFF']]) {
        ctx.fillStyle = col; ctx.beginPath();
        for (let i = 0; i < 8; i++) { const r = i % 2 ? w : s.sz, an = i * Math.PI / 4; ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r); }
        ctx.closePath(); ctx.fill();
      }
      ctx.restore(); } });
    this.clock.tween(s, { sz: 95 * k, a: 0, rot: s.rot + 1.2 }, 0.38, Ease.outCubic);
  }

  // The moment a 4/5 match goes off: hit-stop, light rays, double shockwave, flash on the board, shake.
  bigBurst(x, y, el, tier) {
    const c = COLORS[el];
    this.freeze = Math.max(this.freeze, tier === 3 ? 0.09 : 0.05);
    this.shake(tier === 3 ? 22 : 12);
    this.ring(x, y, c[1], tier); this.clock.wait(0.07).then(() => this.ring(x, y, '#FFFFFF', tier - 1));
    this.sparkle(x, y, c[1], tier === 3 ? 3.2 : 2.2);
    this.parts.burst(x, y, c[0], tier === 3 ? 40 : 24, { max: tier === 3 ? 1100 : 800, life: 0.8, s0: 16, s1: 36, up: 150 });
    this.parts.burst(x, y, '#FFFFFF', 10, { max: 500, life: 0.4 });
    // light comes from the burst point; a whole-board tint read as a dull wash during the hit-stop
    this.boardFlash = { a: tier === 3 ? 0.16 : 0.1, color: c[1] };
    this.clock.tween(this.boardFlash, { a: 0 }, 0.22, Ease.outQuad);
    const L = { r: tier === 3 ? 260 : 190, a: 1 };
    this.topFx.push({ update: () => L.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = L.a;
      ctx.drawImage(glow(c[1], 128), x - L.r, y - L.r, L.r * 2, L.r * 2);
      ctx.drawImage(glow('#FFFFFF', 128), x - L.r * 0.5, y - L.r * 0.5, L.r, L.r); ctx.restore(); } });
    this.clock.tween(L, { r: L.r * 1.5, a: 0 }, 0.3, Ease.outQuad);
    const r = { x, y, a: 1, len: 120, rot: rand(0, 1), n: tier === 3 ? 14 : 10, color: c[1] };
    this.topFx.push({ update: () => r.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = r.a * 0.85; ctx.translate(r.x, r.y); ctx.rotate(r.rot);
      for (let i = 0; i < r.n; i++) {
        const an = (i / r.n) * Math.PI * 2, w = 0.09 + (i % 2) * 0.05, L = r.len * (i % 2 ? 0.75 : 1);
        const g = ctx.createLinearGradient(0, 0, Math.cos(an) * L, Math.sin(an) * L);
        g.addColorStop(0, '#FFFFFF'); g.addColorStop(0.3, r.color); g.addColorStop(1, r.color + '00');
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(an - w) * L, Math.sin(an - w) * L); ctx.lineTo(Math.cos(an + w) * L, Math.sin(an + w) * L); ctx.closePath(); ctx.fill();
      }
      ctx.restore(); } });
    this.clock.tween(r, { len: tier === 3 ? 560 : 400, rot: r.rot + 0.5 }, 0.5, Ease.outCubic);
    this.clock.tween(r, { a: 0 }, 0.3, Ease.inQuad, 0.25);
    this.sfx.play('bigpop', { tier }); this.sfx.duck(-7, 0.5);
  }

  // Big bouncy praise word (Good / Great / Excellent / Amazing / Unbelievable).
  praise(level, x, y) {
    const p = { text: PRAISE[level - 1], x: clamp(x, 300, 780), y: clamp(y, this.by + 120, this.by + N * CELL - 120), s: 0, a: 1, rot: -0.12, lvl: level };
    this.praiseFx = p;
    this.clock.tween(p, { s: 1.25, rot: 0.04 }, 0.16, Ease.outBack).then(() => this.clock.tween(p, { s: 1, rot: 0 }, 0.18, Ease.outQuad));
    this.clock.tween(p, { y: p.y - 70, a: 0 }, 0.35, Ease.inQuad, 0.75);
    this.sfx.play('praise', { level });
    // Lumi reacts herself (user: feedback from the sprite, no words): a hop, and from level 3 a victory pose
    const H = this.hero;
    if (level >= 2) this.sfx.vocal('cat_cheer' + level, { gap: level >= 4 ? 0.4 : 0.9 });
    if (this.state === 'play' && !H.aura) {
      const hop = 30 + level * 12;
      this.clock.tween(H, { oy: -hop }, 0.14, Ease.outQuad).then(() => this.clock.tween(H, { oy: 0 }, 0.3, Ease.outBounce));
      H.sx = 0.9; H.sy = 1.12; this.clock.tween(H, { sx: 1, sy: 1 }, 0.4, Ease.outElastic);
      if (level >= 3 && H.pose === 'idle') this.setPose(H, 'victory', 0.55);
    }
  }

  ring(x, y, color, tier, to = 140 + tier * 60, dur = 0.45, w = 18 + tier * 4) {
    const r = { x, y, rad: 30, a: 1, color, w };
    this.topFx.push({ update: () => r.a > 0.01, draw: ctx => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = r.a; ctx.strokeStyle = r.color; ctx.lineWidth = r.w;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.rad, 0, 6.283); ctx.stroke(); ctx.restore(); } });
    this.clock.tween(r, { rad: to, a: 0, w: 2 }, dur, Ease.outCubic);
  }

  // ------------------------------------------------------------------ casting ----
  // Tiered wind-up (studio method from Dream Bestiary, user-approved): every cast spotlights Lumi;
  // tier 2 adds a horizontal cut-in strip, tier 3 a diagonal half-screen cut-in. The stage dims until impact.
  async cast(c) {
    const H = this.hero, ck = this.clock, img = this.img;
    this.setPose(H, 'cast', 9); H.glow = 1; H.glowEl = c.el; H.aura = c.tier;
    const hc = this.heroCore();
    this.sfx.play('cast');
    ck.tween(H, { ox: 30 + c.tier * 12, zoom: 1 + 0.08 * c.tier }, 0.18, Ease.outBack);
    if (c.tier >= 2) ck.tween(this, { tint: c.tier === 3 ? 0.5 : 0.3 }, 0.18);
    // energy converges into Lumi before she releases it
    for (let i = 0; i < 10 + c.tier * 8; i++) {
      const an = rand(0, 6.283), d = rand(160, 300);
      this.parts.add({ x: hc.x + Math.cos(an) * d, y: hc.y + Math.sin(an) * d, vx: -Math.cos(an) * d * 3, vy: -Math.sin(an) * d * 3, life: 0.3, size: rand(14, 26), color: COLORS[c.el][i % 2], drag: 3 });
    }
    if (c.tier >= 2 && c.el !== 'heart') { this.sfx.vocal('cat_cast', { force: c.tier === 3 }); await this.cutIn(c.el, c.tier); }
    else await ck.wait(0.24);
    if (this.state !== 'play') { this.endCast(); return; }      // the fight ended during the wind-up
    this.parts.burst(hc.x, hc.y, COLORS[c.el][0], 8 + c.tier * 8, { max: 300 + c.tier * 160, grav: -200, life: 0.6 });
    if (c.el === 'heart') { this.heal(c); this.endCast(); return; }
    this.setPose(H, 'attack', 0.6);
    const total = Math.round(9 * c.n * TIER_MULT[c.tier - 1] * Math.min(2, 1 + 0.25 * (c.chain - 1)) * elemMult(c.el, this.L.el));
    const mult = elemMult(c.el, this.L.el);
    // Once the fight is decided, a skill still in flight (multi-hit wood/water, a fireball on its way) goes quiet:
    // no more hits, sounds, shakes or effects, and it never touches Lumi's pose (Codex audit P1).
    await SKILLS[c.el][c.tier - 1](this.liveView(), img, frac => { if (this.state !== 'play') return; this.endCast(); this.damage(Math.max(1, Math.round(total * frac)), c, mult); });
    this.endCast();
  }
  // What a skill sees as "the battle": the real one while the fight is on; afterwards a stand-in whose effect calls do
  // nothing (the clock is still real, so the skill's awaits finish and it simply ends).
  liveView() {
    const self = this, quiet = { play() {}, vocal() {}, duck() {} }, noop = () => ({ dead: true }), sink = { burst() {}, add() {} };
    return new Proxy(this, { get(t, k) {
      if (t.state === 'play') { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; }
      if (k === 'sfx') return quiet;
      if (k === 'parts' || k === 'debris') return sink;
      if (k === 'fx' || k === 'topFx' || k === 'texts' || k === 'orbs') return [];
      if (['shake', 'puff', 'ring', 'sparkle', 'beam', 'setPose', 'heal', 'damage'].includes(k)) return noop;
      const v = t[k]; return typeof v === 'function' ? v.bind(self) : v;
    } });
  }
  endCast() {
    const H = this.hero;
    if (this.state !== 'play') { H.aura = 0; return; }   // after the KO the end screens own Lumi's pose
    if (H.aura) { H.aura = 0; this.clock.tween(H, { ox: 0, zoom: 1 }, 0.3, Ease.outQuad); }
    if (this.tint > 0 && !this.tintHold) this.clock.tween(this, { tint: 0 }, 0.3, Ease.outQuad);
    if (H.pose === 'cast') this.setPose(H, 'attack', 0.4);
  }

  async cutIn(el, tier) {
    const ci = { el, tier, k: 0, band: 0, slide: 0 };
    this.cutin = ci; this.sfx.play('cutin', { tier });
    const ck = this.clock, dur = tier === 3 ? 0.62 : 0.46;
    ck.tween(ci, { band: 1 }, 0.12, Ease.outBack);
    ck.tween(ci, { slide: 1 }, dur, Ease.outCubic);
    await ck.wait(dur - 0.12);
    await ck.tween(ci, { band: 0 }, 0.12, Ease.inQuad);
    if (this.cutin === ci) this.cutin = null;
  }

  drawCutin(ctx, ci, T) {
    const c = COLORS[ci.el], tier = ci.tier, cy = this.land ? this.hero.y - 300 : Math.min(this.hero.y - 170, this.by - 260);
    const h = (tier === 3 ? 440 : 250) * ci.band;
    if (h < 2) return;
    ctx.save();
    ctx.translate(this.stage.cx, cy); ctx.rotate(tier === 3 ? -0.2 : 0);
    ctx.fillStyle = 'rgba(15,8,35,0.82)'; ctx.fillRect(-900, -h / 2, 1800, h);
    const g = ctx.createLinearGradient(-700, 0, 700, 0);
    g.addColorStop(0, c[0] + 'cc'); g.addColorStop(0.5, c[1] + '55'); g.addColorStop(1, c[0] + 'cc');
    ctx.fillStyle = g; ctx.fillRect(-900, -h / 2, 1800, h);
    ctx.save(); ctx.beginPath(); ctx.rect(-900, -h / 2, 1800, h); ctx.clip();
    ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < 26; i++) {           // speed lines
      const yy = ((i * 97) % 100) / 100 * h - h / 2, xx = (((i * 211) % 1800) - 900 + T * 2600) % 1800 - 900;
      ctx.lineWidth = 3 + (i % 3) * 3; ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx - 160 - (i % 4) * 60, yy); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    const im = this.img.lumi_cast, sc = (tier === 3 ? 520 : 320) / im.height;
    drawImg(ctx, im, -560 + ci.slide * 520, 30, { sc, ay: 0.5 });
    drawImg(ctx, this.img['tile_' + ci.el], 260 + ci.slide * 60, 0, { sc: (tier === 3 ? 260 : 170) / 192, rot: Math.sin(T * 6) * 0.08 });
    ctx.restore();
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(-900, -h / 2 - 8, 1800, 8); ctx.fillRect(-900, h / 2, 1800, 8);
    ctx.restore();
  }

  drawPraise(ctx, p) {
    const size = 92 + p.lvl * 10;
    ctx.save(); ctx.globalAlpha = p.a; ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(p.s, p.s);
    ctx.font = `900 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const w = ctx.measureText(p.text).width; if (w > 900) ctx.scale(900 / w, 900 / w);
    ctx.lineWidth = size * 0.34; ctx.strokeStyle = INK; ctx.strokeText(p.text, 0, 6);
    ctx.lineWidth = size * 0.16; ctx.strokeStyle = '#FFFFFF'; ctx.strokeText(p.text, 0, 0);
    const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
    const cols = [['#FFF7C2', '#FFB02E'], ['#FFF7C2', '#FFB02E'], ['#E9FFF0', '#3FCB6A'], ['#E6F7FF', '#2FA8FF'], ['#FFE6F7', '#FF4FA0'], ['#FFF1D6', '#FF5A2B']][p.lvl];
    g.addColorStop(0, cols[0]); g.addColorStop(1, cols[1]); ctx.fillStyle = g; ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }

  heal(c) {
    if (this.state !== 'play') return;
    if (!this.game.tutSeen('heart')) { this.game.tutMark('heart'); if (this.guide?.k === 'heart') this.guide = null; }
    const H = this.hero, want = Math.round(c.n * 3 * TIER_MULT[c.tier - 1]), before = H.hp;
    H.hp = Math.min(H.max, H.hp + want);
    const amt = Math.round(H.hp - before);           // show what was really healed (98 HP + 9 shows +2)
    if (c.tier >= 2) { H.shield = Math.min(40, H.shield + 10 * (c.tier - 1)); this.sfx.play('shield'); }
    this.sfx.play('heal');
    const hc = this.heroCore();
    for (let i = 0; i < 14 + c.tier * 6; i++) this.parts.add({ x: hc.x + rand(-110, 110), y: hc.y + rand(-40, 120), vy: rand(-260, -120), vx: rand(-30, 30), life: rand(0.6, 1.1), size: rand(14, 26), color: COLORS.heart[0], drag: 0.5 });
    this.texts.push(new FloatText({ text: `+${amt}`, x: hc.x, y: hc.y - 120, size: 64, color: '#B8FFB0' }));
  }

  damage(amt, c, mult) {
    const B = this.boss;
    if (this.state !== 'play') return;
    B.hp = Math.max(0, B.hp - amt);
    this.setPose(B, 'hurt', 0.35 + c.tier * 0.1); B.flash = 1;
    B.ox = 26 + c.tier * 16; this.clock.tween(B, { ox: 0 }, 0.35 + c.tier * 0.08, Ease.outBack);
    B.sx = 1 + 0.06 * c.tier; B.sy = 1 - 0.06 * c.tier; this.clock.tween(B, { sx: 1, sy: 1 }, 0.4, Ease.outElastic);
    this.hpShake = 6 + c.tier * 6;
    const bc = this.bossCore();
    this.texts.push(new FloatText({ text: String(amt), x: bc.x + rand(-40, 40), y: bc.y - 90 + rand(-20, 20), size: 60 + c.tier * 26, color: COLORS[c.el][1], life: 1 + c.tier * 0.15 }));
    if (mult !== 1 && !this.game.tutSeen('counter')) { this.game.tutMark('counter'); this.adviceCue = { t: 3.2, up: mult > 1 }; }
    if (mult !== 1) this.texts.push(new FloatText({ text: mult > 1 ? '×1.5' : '×0.75', x: bc.x + 120, y: bc.y - 160, size: 40, color: mult > 1 ? '#FFE066' : '#B9B4D6', life: 0.9 }));
    if (B.hp <= 0) this.win();   // user 2026-11-28: the fight ends at the KO, queued attacks are dropped
  }

  // ------------------------------------------------------------------ boss ----
  updateBoss(dt) {
    if (this.state !== 'play' || this.attacking) return;
    if (this.guide?.k === 'swap') return;              // the first move is learnt without the clock running
    const idle = this.clock.t - this.lastInput > 4;     // user decision: casual pace, boss slows while the player thinks
    this.charge += (dt * (idle ? 0.5 : 1)) / this.period;
    if (!this.tele && this.charge >= 1 - 1.6 / this.period) {
      this.tele = true; this.setPose(this.boss, 'windup', 99); this.sfx.play('warn');
    }
    if (this.charge >= 1) this.bossAttack();
  }

  async bossAttack() {
    this.attacking = true;
    const ck = this.clock, B = this.boss, L = this.L, img = this.img;
    this.setPose(B, 'attack', 0.6); this.sfx.play('boss_throw');
    const bc = this.bossCore(), hc = this.heroCore();
    const projImg = { lava: img.fx_lava_blob, vines: img.fx_leaf_blade, bubble: img.fx_water_bullet, rock: img.fx_stone }[L.hz];
    const proj = new FxSprite(projImg, { x: bc.x - 80, y: bc.y + 20, sc: L.hz === 'lava' ? 0.3 : L.hz === 'rock' ? 0.24 : 0.4, flip: L.hz === 'bubble', spin: L.hz === 'vines' ? 14 : L.hz === 'rock' ? 8 : 0 });
    this.fx.push(proj);
    const arc = { k: 0 };
    ck.every(() => { proj.x = bc.x - 80 + (hc.x - bc.x + 80) * arc.k; proj.y = bc.y + 20 + (hc.y - bc.y - 20) * arc.k - Math.sin(arc.k * Math.PI) * 140; return arc.k >= 1; });
    // hazards fly to the board at the same time
    // Fair hazards (user 2026-11-30: "boss扔土会把所有能连的都封上，只能等死"): at most MAX_HZ on the board, and
    // throws aim at cells that are not part of any current move whenever there are such cells.
    const BD = this.board, onBoard = BD.g.flat().filter(tl => tl.hz).length;
    const want = Math.min(L.hzN + (this.enraged ? 1 : 0), Math.max(0, MAX_HZ - onBoard));
    const busyCells = BD.moveCells().cells, free = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const tl = BD.g[r][c]; if (!tl.hz) free.push({ tl, safe: !busyCells.has(r * N + c) }); }
    free.sort(() => Math.random() - 0.5); free.sort((a, b) => b.safe - a.safe);
    for (let i = 0; i < want && i < free.length; i++) this.throwHazard(free[i].tl, bc, i * 0.12);
    await ck.tween(arc, { k: 1 }, 0.42, Ease.inQuad);
    proj.dead = true;
    this.heroHit(L.dmg, hc);
    await ck.wait(0.35);
    this.charge = 0; this.tele = false; this.attacking = false;
    if (!this.enraged && B.hp < B.max * 0.5) { this.enraged = true; this.period *= 0.85; }
    if (B.pose === 'windup') this.setPose(B, 'idle', 0);
  }

  heroHit(dmg, at) {
    if (this.state !== 'play') return;
    const H = this.hero;
    let d = dmg;
    if (H.shield > 0) { const s = Math.min(H.shield, d); H.shield -= s; d -= s; this.sfx.play('shield'); }
    H.hp = Math.max(0, H.hp - d);
    this.setPose(H, 'hurt', 0.45); H.flash = 1; H.ox = -30; this.clock.tween(H, { ox: 0 }, 0.4, Ease.outBack);
    this.sfx.play('hurt'); this.sfx.vocal('cat_hurt', { force: true }); this.shake(14);
    const burst = { lava: 'fx_fire_burst', vines: 'fx_leaf_burst', bubble: 'fx_splash', rock: 'fx_dust_burst' }[this.L.hz];
    this.puff(this.img[burst], at.x, at.y, 0.25, 0.5, 0.4);
    this.texts.push(new FloatText({ text: d > 0 ? `-${d}` : '0', x: at.x, y: at.y - 120, size: 64, color: '#FF8A8A' }));
    if (H.hp <= 0) this.lose();
  }

  throwHazard(tl, from, delay) {
    const ck = this.clock, kind = this.L.hz;
    const img = kind === 'lava' ? this.img.fx_lava_blob : kind === 'vines' ? this.img.hz_vines : kind === 'rock' ? this.img.hz_rock : null;
    const s = { x: from.x, y: from.y, k: 0, a: 1 };
    const fx = { update: () => !s.dead, draw: ctx => {
      if (img) drawImg(ctx, img, s.x, s.y, { sc: 0.16, rot: s.k * 6 });
      else drawBubble(ctx, s.x, s.y, 50, 1);
    } };
    ck.wait(delay).then(async () => {
      this.topFx.push(fx);
      const x0 = from.x, y0 = from.y;
      ck.every(() => { s.x = x0 + (tl.x - x0) * s.k; s.y = y0 + (tl.y - y0) * s.k - Math.sin(s.k * Math.PI) * 260; return s.k >= 1 || s.dead; });
      await ck.tween(s, { k: 1 }, 0.55, Ease.inOutQuad);
      s.dead = true;
      if (!this.board.g.flat().includes(tl) || this.state !== 'play') return;
      tl.hz = { k: kind, t: kind === 'lava' ? 10 : 0, s: 0, age: 0 };
      // never seal the board: if this landing would leave fewer than 2 moves, the hazard shatters on impact instead
      if (this.board.moveCells(2).n < 2) {
        tl.hz = null; this.sfx.play('splat'); this.parts.burst(tl.x, tl.y, COLORS[this.L.el][1], 10, { max: 320, life: 0.45 });
        this.puff(this.img.fx_dust_burst, tl.x, tl.y, 0.12, 0.3, 0.3, { top: true });
        return;
      }
      ck.tween(tl.hz, { s: 1 }, 0.3, Ease.outBack);
      if (this.guide?.k === 'hazard') this.guide.tiles.push(tl);
      else if (!this.guide && !this.game.tutSeen('hazard')) this.startGuide('hazard', [tl]);
      this.hint = null;                       // the hint may point at the cell that was just locked
      ck.wait(0.35).then(() => this.ensureMove());
      this.sfx.play('splat'); this.squash(tl);
      this.parts.burst(tl.x, tl.y, kind === 'lava' ? COLORS.fire[0] : kind === 'vines' ? COLORS.wood[0] : kind === 'rock' ? COLORS.earth[0] : COLORS.water[1], 8, { max: 260, life: 0.4 });
    });
  }

  clearHazard(tl, byMatch = false) {
    const kind = tl.hz.k; tl.hz = null;
    if (byMatch && this.guide?.k === 'hazard') this.endGuide(true);
    this.parts.burst(tl.x, tl.y, kind === 'lava' ? COLORS.fire[1] : kind === 'vines' ? COLORS.wood[1] : kind === 'rock' ? COLORS.earth[1] : '#E8FBFF', 12, { max: 420, life: 0.5 });
    this.sfx.play('splat');
  }

  // ------------------------------------------------------------------ end ----
  async win() {
    if (this.state !== 'play') return;
    platform.stop();
    this.state = 'win'; this.castQueue.length = 0; this.sel = null; this.hint = null;
    const ck = this.clock, B = this.boss, H = this.hero;
    const stars = H.hp >= 70 ? 3 : H.hp >= 35 ? 2 : 1;
    this.game.saveResult(this.li, stars);              // PS-04: save first
    this.freeze = 0.16; this.slow = 0.35; this.flash = 0.9; this.flashColor = '#FFFFFF'; this.shake(30);
    this.setPose(B, 'defeat', 999);
    this.sfx.play('fire', { tier: 3 });
    // PS-04 timing after the Element Vault method: a 0.45 s breath after the knockout, then one celebration frame
    // (fanfare + music duck + Lumi + confetti together), result card 1.3 s later
    // 0.45 s of real time from the KO: the hit-stop runs in real time, the rest at 0.35x game speed
    await ck.wait((0.45 - this.freeze) * this.slow); this.slow = 1;
    this.setPose(H, 'victory', 999); this.sfx.duck(-12, 2.2); this.sfx.play('win'); ck.wait(0.5).then(() => this.sfx.vocal('cat_win', { force: true }));
    H.oy = 0; ck.tween(H, { oy: -70 }, 0.18, Ease.outQuad).then(() => ck.tween(H, { oy: 0 }, 0.35, Ease.outBounce));
    for (let i = 0; i < 70; i++) {
      const el = TYPES[i % 5];
      this.parts.add({ x: rand(100, 980), y: rand(-60, 60), vx: rand(-80, 80), vy: rand(100, 380), life: rand(1.4, 2.4), size: rand(14, 26), color: COLORS[el][i % 2], grav: 120, drag: 0.4 });
    }
    await ck.wait(1.3);
    this.showResult(true, stars);
  }

  async lose() {
    if (this.state !== 'play') return;
    platform.stop();
    this.state = 'lose'; this.castQueue.length = 0; this.sel = null; this.hint = null;
    this.setPose(this.hero, 'defeat', 999); this.setPose(this.boss, 'idle', 0);
    this.sfx.music(null); this.sfx.play('lose'); this.sfx.vocal('cat_lose', { force: true });
    await this.clock.wait(1.3);
    this.showResult(false, 0);
  }

  showResult(won, stars) {
    const r = { won, stars, a: 0, y: 80, shown: 0 };
    this.result = r;
    this.clock.tween(r, { a: 1, y: 0 }, 0.35, Ease.outBack);
    if (won) for (let i = 0; i < 3; i++) this.clock.wait(0.45 + i * 0.28).then(() => { r.shown = i + 1; if (i < stars) this.sfx.play('star', { k: i }); });
    this.placeResultButtons();
  }
  placeResultButtons() {
    const won = this.result.won, last = this.li >= LEVELS.length - 1;
    const cx = this.DW / 2, cy = this.DH * 0.45;
    if (won) {
      this.buttons.r1 = last ? null : { x: cx - 220, y: cy + 150, w: 440, h: 120, label: t('next'), primary: true, act: 'next' };
      this.buttons.r2 = { x: cx - 220, y: cy + (last ? 150 : 290), w: 210, h: 100, icon: 'retry', act: 'retry' };
      this.buttons.r3 = { x: cx + 10, y: cy + (last ? 150 : 290), w: 210, h: 100, icon: 'map', act: 'menu' };
    } else {
      this.buttons.r1 = { x: cx - 220, y: cy + 150, w: 440, h: 120, label: t('retry'), primary: true, act: 'retry' };
      this.buttons.r2 = { x: cx - 105, y: cy + 290, w: 210, h: 100, icon: 'map', act: 'menu' };
      this.buttons.r3 = null;
    }
  }
  resultTap(x, y) {
    if (this.result.a < 0.9) return;
    for (const k of ['r1', 'r2', 'r3']) { const b = this.buttons[k]; if (hit(b, x, y)) { this.sfx.play('ui'); this.game.action(b.act, this.li); return; } }
  }

  setPaused(p) {
    this.paused = p; this.shakeA = 0;
    if (this.state === 'play') p ? platform.stop() : platform.start();
    this.placePauseButtons();
  }
  // Button rectangles come from the current layout, and layout() re-places them: a viewport change while a panel
  // is open used to leave the hit areas at the old size (Codex audit P1).
  placePauseButtons() {
    const cy = this.DH * 0.45, dx = this.DW / 2 - 540;
    this.buttons.p1 = { x: dx + 320, y: cy - 60, w: 440, h: 120, label: t('resume'), primary: true, act: 'resume' };
    this.buttons.p2 = { x: dx + 320, y: cy + 90, w: 210, h: 100, icon: 'retry', act: 'retry' };
    this.buttons.p3 = { x: dx + 550, y: cy + 90, w: 210, h: 100, icon: 'map', act: 'menu' };
    this.buttons.p4 = { x: dx + 320, y: cy + 220, w: 210, h: 100, icon: this.sfx.on ? 'sound' : 'mute', act: 'sound' };
    this.buttons.p5 = { x: dx + 550, y: cy + 220, w: 210, h: 100, icon: 'help', act: 'tips' };
  }
  pauseTap(x, y) {
    for (const k of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      const b = this.buttons[k]; if (!hit(b, x, y)) continue;
      this.sfx.play('ui'); this.game.stillDrawn = null;   // the paused frame is drawn once: redraw it (sound icon)
      if (b.act === 'resume') { this.setPaused(false); this.lastInput = this.clock.t; }   // setPaused: tells Poki play resumed
      else if (b.act === 'sound') { this.game.toggleSound(); b.icon = this.sfx.on ? 'sound' : 'mute'; }
      else if (b.act === 'tips') {   // replay the tutorial: every step shows again, starting with the first move
        this.game.tutReset(); this.game.toast(t('tips_on'), null);
        if (this.state === 'play') this.startGuide('swap');
      }
      else this.game.action(b.act, this.li);
      return;
    }
  }

  // ------------------------------------------------------------------ helpers ----
  setPose(ch, pose, dur) { ch.pose = pose; ch.poseT = dur; }
  shake(a) { this.shakeA = Math.max(this.shakeA, a); }
  // One-shot sprite that grows and fades. Returns the sprite.
  puff(img, x, y, s0, s1, dur, o = {}) {
    const sp = new FxSprite(img, { x, y, sc: s0, ...o });
    (o.top ? this.topFx : this.fx).push(sp);
    this.clock.tween(sp, { sc: s1, a: 0 }, dur, Ease.outCubic).then(() => { sp.dead = true; });
    return sp;
  }

  // ------------------------------------------------------------------ update ----
  update(dtReal) {
    if (this.paused) return;
    if (this.freeze > 0) { this.freeze -= dtReal; return; }
    const dt = dtReal * this.slow;
    this.clock.update(dt);
    for (const ch of [this.hero, this.boss]) {
      if (ch.poseT > 0 && ch.poseT < 90) { ch.poseT -= dt; if (ch.poseT <= 0 && this.state !== 'win' && this.state !== 'lose') ch.pose = this.tele && ch === this.boss ? 'windup' : 'idle'; }
      ch.flash = Math.max(0, ch.flash - dt * 4);
    }
    this.hero.glow = Math.max(0, this.hero.glow - dt * 2.5);
    for (const ch of [this.hero, this.boss]) ch.ghost += (ch.hp / ch.max - ch.ghost) * Math.min(1, dt * (ch.ghost > ch.hp / ch.max ? 2.5 : 20));
    this.updateBoss(dt);
    if (this.state === 'play' && !this.casting && this.castQueue.length && this.castQueue[0].ready <= this.clock.t) {
      this.casting = true;
      this.cast(this.castQueue.shift()).finally(() => { this.casting = false; });
    }
    // lava hazards burn out and hurt
    if (this.state === 'play') for (const tl of this.board.g.flat()) {
      if (tl.hz && tl.hz.k === 'lava') {
        tl.hz.t -= dt;
        if (tl.hz.t <= 0) { this.clearHazard(tl); this.puff(this.img.fx_fire_burst, tl.x, tl.y, 0.2, 0.4, 0.35, { top: true }); this.heroHit(4, this.heroCore()); }
      } else if (tl.hz && (tl.hz.age = (tl.hz.age || 0) + dt) > HZ_LIFE) this.clearHazard(tl);   // rocks, vines, bubbles crumble after a while
    }
    if (this.adviceCue && (this.adviceCue.t -= dt) <= 0) this.adviceCue = null;
    this.updateGuide(dt);
    // hint after a pause: sooner on the first levels (ONBOARDING: 2-3 s on level 1), and when only one or two moves are
    // left (they can be hard to spot)
    const wait = this.li === 0 ? 2.5 : this.li < 3 ? 4 : this.fewMoves ? 3 : 7;
    if (this.state === 'play' && !this.busy && !this.hint && this.clock.t - this.lastInput > wait) this.hint = this.board.findMove();
    if ((this.fewCheck = (this.fewCheck || 0) + dt) > 0.5) { this.fewCheck = 0; this.fewMoves = this.board.moveCells(3).n <= 2; }
    // a stale hint (its cells got locked) is dropped; and twice a second make sure the board still has a move
    if (this.hint && !this.busy && !this.board.isMove(this.hint[0], this.hint[1])) this.hint = null;
    if (this.state === 'play' && !this.busy && (this.moveCheck = (this.moveCheck || 0) + dt) > 0.5) { this.moveCheck = 0; this.ensureMove(); }
    this.parts.update(dt); this.debris.update(dt);
    this.fx = this.fx.filter(f => f.update(dt));
    this.topFx = this.topFx.filter(f => f.update(dt));
    this.orbs = this.orbs.filter(o => o.update(dt));
    this.texts = this.texts.filter(o => o.update(dt));
    this.shakeA *= Math.exp(-dt * 9);
    this.hpShake = (this.hpShake || 0) * Math.exp(-dt * 10);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.alarm = this.tele ? Math.min(1, this.alarm + dt * 3) : Math.max(0, this.alarm - dt * 3);
  }

  // ------------------------------------------------------------------ draw ----
  draw(ctx) {
    const T = this.clock.t, img = this.img;
    ctx.save();
    if (this.shakeA > 0.5) ctx.translate(rand(-1, 1) * this.shakeA, rand(-1, 1) * this.shakeA);
    ctx.fillStyle = '#1B1433'; ctx.fillRect(-60, -60, this.DW + 120, this.DH + 120);
    if (this.land) { ctx.save(); ctx.beginPath(); ctx.rect(-60, -60, this.stage.w + 60, this.DH + 120); ctx.clip(); }
    if (img[this.L.bg]) ctx.drawImage(img[this.L.bg], this.bg.x, this.bg.y, this.bg.w, this.bg.h);
    else { ctx.fillStyle = '#2A1E52'; ctx.fillRect(-60, -60, this.DW + 120, this.DH + 120); }
    if (this.land) {      // soft edge where the stage meets the board side
      ctx.restore();
      const e = ctx.createLinearGradient(this.stage.w - 120, 0, this.stage.w + 2, 0); e.addColorStop(0, 'rgba(27,20,51,0)'); e.addColorStop(1, '#1B1433');
      ctx.fillStyle = e; ctx.fillRect(this.stage.w - 120, -60, 122, this.DH + 120);
    }
    if (this.tint > 0.01) { ctx.fillStyle = `rgba(20,8,30,${this.tint})`; if (this.land) ctx.fillRect(-60, -60, this.stage.w + 60, this.DH + 120); else ctx.fillRect(-60, -60, 1200, this.by); }
    this.drawChar(ctx, this.boss, this.L.boss, T, true);
    this.drawChar(ctx, this.hero, 'lumi', T, false);
    if (this.hero.shield > 0) {
      const hc = this.heroCore();
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35 + 0.1 * Math.sin(T * 5);
      ctx.drawImage(glow('#8FE3FF', 128), hc.x - 190, hc.y - 170, 380, 380); ctx.restore();
    }
    for (const f of this.fx) f.draw(ctx);
    this.parts.draw(ctx);
    this.drawBoard(ctx, T);
    for (const f of this.topFx) f.draw(ctx);
    this.debris.draw(ctx);
    for (const o of this.orbs) o.draw(ctx);
    for (const o of this.texts) o.draw(ctx);
    if (this.praiseFx && this.praiseFx.a > 0.01) this.drawPraise(ctx, this.praiseFx);
    if (this.cutin) this.drawCutin(ctx, this.cutin, T);
    ctx.restore();
    this.drawHud(ctx, T);
    if (this.banner && this.banner.a > 0.01) {
      ctx.save(); ctx.globalAlpha = this.banner.a;
      const y = this.land ? this.DH * 0.42 : this.by - 150, bx = this.land ? this.stage.cx : 540, bw = this.land ? this.stage.w : 1080;
      ctx.fillStyle = 'rgba(20,12,45,0.6)'; ctx.fillRect(bx - bw / 2, y - 80, bw, 160);
      text(ctx, this.banner.sub, bx, y - 34, 40, { color: '#FFE7A3' });
      text(ctx, this.banner.text, bx, y + 22, 72, { color: '#fff', maxW: bw - 100 });
      ctx.restore();
    }
    if (this.flash > 0.01) { ctx.save(); ctx.globalAlpha = Math.min(1, this.flash) * 0.75; ctx.fillStyle = this.flashColor; ctx.fillRect(0, 0, this.DW, this.DH); ctx.restore(); }
    if (this.paused) this.drawPause(ctx);
    if (this.result) this.drawResult(ctx, T);
  }

  drawChar(ctx, ch, prefix, T, isBoss) {
    const im = this.img[`${prefix}_${ch.pose}`] || this.img[`${prefix}_idle`];
    const ref = this.img[`${prefix}_idle`];
    // wide bosses (bat, crab...) are capped by width so they never run off the right edge
    const H = isBoss ? 400 : 330, sc = isBoss ? Math.min(H / ref.height, 520 / ref.width) : H / ref.height;
    let bob = 0, sx = ch.sx, sy = ch.sy;
    if (ch.pose === 'idle') { const b = Math.sin(T * (isBoss ? 2.4 : 3.2)); sy *= 1 + b * 0.025; sx *= 1 - b * 0.02; if (!isBoss) bob = Math.sin(T * 2.2) * 12 - 18; }
    else if (ch.pose === 'windup') { const b = Math.sin(T * 22) * 0.02; sx *= 1.04 + b; sy *= 0.97 - b; }
    else if (ch.pose === 'victory') { bob = -Math.abs(Math.sin(T * 5)) * 40; }
    else if (!isBoss && ch.pose !== 'defeat') bob = -18;
    const x = ch.x + ch.ox, y = ch.y + ch.oy + bob;
    if (ch.zoom) { sx *= ch.zoom; sy *= ch.zoom; }
    ctx.save();
    ctx.globalAlpha = 0.35; ctx.fillStyle = '#0A0618';
    ctx.beginPath(); ctx.ellipse(ch.x + ch.ox, ch.y + 6, (isBoss ? 170 : 110) * (1 - (bob < 0 ? -bob / 300 : 0)), 26, 0, 0, 6.283); ctx.fill();
    ctx.restore();
    if (!isBoss && ch.aura) {            // element aura behind Lumi while she winds up
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.55 + 0.25 * Math.sin(T * 18);
      const s = 520 + ch.aura * 120, hc = this.heroCore();
      ctx.drawImage(glow(COLORS[ch.glowEl][0], 128), hc.x + ch.ox - s / 2, hc.y + bob + 18 - s / 2, s, s); ctx.restore();
    }
    if (!isBoss && ch.glow > 0.01) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = ch.glow * 0.9;
      const s = 420 + ch.glow * 80, hc = this.heroCore();
      ctx.drawImage(glow(COLORS[ch.glowEl][0], 128), hc.x - s / 2, hc.y + bob + 18 - s / 2, s, s); ctx.restore();
    }
    if (isBoss && this.L.trait === 'elite' && ch.pose !== 'defeat') {
      this.drawEliteAura(ctx, x, ch.y, T);
      // a crimson rim around the boss's own silhouette: reads on bright stages where an additive glow washes out
      const rim = tinted(im, '#FF3B5C'), ra = 0.55 + 0.25 * Math.sin(T * 3);
      for (let k = 0; k < 8; k++) { const an = k * 0.785; drawImg(ctx, rim, x + Math.cos(an) * 9, y + Math.sin(an) * 9, { sc, sx, sy, ax: 0.5, ay: 1, a: ra }); }
    }
    drawImg(ctx, im, x, y, { sc, sx, sy, ax: 0.5, ay: 1 });
    if (ch.flash > 0.01) { ctx.save(); ctx.globalAlpha = ch.flash * 0.7; drawImg(ctx, im, x, y, { sc, sx, sy, ax: 0.5, ay: 1, add: true }); ctx.restore(); }
  }

  drawBoard(ctx, T) {
    const x = this.bx, y = this.by, S = N * CELL;
    panel(ctx, x - 22, y - 22, S + 44, S + 44, 40, { top: '#2B2257', bottom: '#1A1338' });
    if (this.alarm > 0.01) {            // boss is about to attack: the board frame warns (telegraph near where the eyes are)
      ctx.save(); ctx.globalAlpha = this.alarm * (0.55 + 0.45 * Math.sin(T * 14));
      rr(ctx, x - 22, y - 22, S + 44, S + 44, 40); ctx.lineWidth = 14; ctx.strokeStyle = '#FF4A3D'; ctx.stroke(); ctx.restore();
    }
    ctx.save();
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      rr(ctx, x + c * CELL + 5, y + r * CELL + 5, CELL - 10, CELL - 10, 22);
      ctx.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.09)'; ctx.fill();
    }
    rr(ctx, x, y, S, S, 24); ctx.clip();
    const hint = this.hint ? this.hint.map(p => this.board.get(p.r, p.c)) : [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const tl = this.board.g[r][c]; if (!tl) continue;
      const im = this.img['tile_' + tl.t] || this.img.tile_heart;   // fallback only while an image is missing
      let s = tl.s * 118 / Math.max(im.width, im.height), extra = 1, yo = 0;
      const selected = this.sel && this.sel.r === r && this.sel.c === c;
      if (selected) { extra = 1.12 + Math.sin(T * 10) * 0.03; }
      if (hint.includes(tl)) { extra *= 1 + Math.abs(Math.sin(T * 6)) * 0.09; yo = -Math.abs(Math.sin(T * 6)) * 8; }
      if (selected || hint.includes(tl)) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = selected ? 0.7 : 0.45;
        ctx.drawImage(glow(COLORS[tl.t][1], 128), tl.x - 90, tl.y - 90, 180, 180); ctx.restore();
      }
      const o = { sc: s * extra, sx: tl.sx ?? 1, sy: tl.sy ?? 1, a: tl.a, rot: tl.rot || 0 };
      if ((tl.sp || tl.t === 'magic') && tl.a > 0.05) this.drawSpecialUnder(ctx, tl, T, tl.s * extra);
      drawImg(ctx, im, tl.x, tl.y + yo, o);
      if (tl.sp && tl.a > 0.05) this.drawSpecialOver(ctx, tl, T, tl.s * extra, yo);
      if (tl.flash > 0.01) { o.add = true; o.a = tl.flash; drawImg(ctx, im, tl.x, tl.y + yo, o); drawImg(ctx, im, tl.x, tl.y + yo, o); }
      if (tl.hz) this.drawHazard(ctx, tl, T);
    }
    if (this.boardFlash && this.boardFlash.a > 0.01) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = this.boardFlash.a; ctx.fillStyle = this.boardFlash.color; ctx.fillRect(x, y, S, S);
    }
    ctx.restore();
    if (this.guide && this.state === 'play') this.drawGuide(ctx, T);
  }

  // Special pieces read at a glance: a coloured pulse behind them, and on top white arrows (line) or
  // orbiting stars (bomb). The magic piece has its own art plus a turning rainbow halo.
  drawSpecialUnder(ctx, tl, T, k) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = tl.a * (0.55 + 0.2 * Math.sin(T * 6));
    if (tl.t === 'magic') {
      ['fire', 'water', 'wood', 'earth', 'heart'].forEach((e, i) => { const a = T * 2.5 + i * 1.257, d = 26 * k, z = 130 * k; ctx.drawImage(glow(COLORS[e][1], 128), tl.x + Math.cos(a) * d - z / 2, tl.y + Math.sin(a) * d - z / 2, z, z); });
    } else { const z = (tl.sp === 'bomb' ? 200 : 170) * k; ctx.drawImage(glow(COLORS[tl.t][1], 128), tl.x - z / 2, tl.y - z / 2, z, z); }
    ctx.restore();
  }
  drawSpecialOver(ctx, tl, T, k, yo) {
    ctx.save(); ctx.globalAlpha = tl.a; ctx.translate(tl.x, tl.y + yo); ctx.scale(k, k);
    if (tl.sp === 'bomb') {
      for (let i = 0; i < 6; i++) { const a = T * 1.8 + i * 1.047, z = 26 + 4 * Math.sin(T * 6 + i); ctx.drawImage(starSprite('#FFF1B8'), Math.cos(a) * 60 - z / 2, Math.sin(a) * 60 - z / 2, z, z); }
    } else {
      if (tl.sp === 'col') ctx.rotate(Math.PI / 2);
      const b = 4 * Math.sin(T * 8);
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = 'rgba(255,255,255,0.55)';
      for (const yy of [-17, 17]) { rr(ctx, -50, yy - 4, 100, 8, 4); ctx.fill(); }
      ctx.restore();
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.lineJoin = 'round';
      for (const sx of [-1, 1]) { const x0 = sx * (52 + b); ctx.beginPath(); ctx.moveTo(x0 + sx * 18, 0); ctx.lineTo(x0, -15); ctx.lineTo(x0, 15); ctx.closePath(); ctx.stroke(); ctx.fill(); }
    }
    ctx.restore();
  }

  // Elite boss (every 10th level): a pulsing crimson-gold aura behind it, a turning gold ring at its feet and embers
  // rising around it, so the player sees at once that this fight is a little harder. All code-drawn, no extra art.
  drawEliteAura(ctx, x, fy, T) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const p = 0.5 + 0.5 * Math.sin(T * 3);
    ctx.globalAlpha = 0.45 + 0.15 * p; const a = 600 + 40 * p;
    ctx.drawImage(glow('#FF3B5C', 128), x - a / 2, fy - 210 - a / 2, a, a);
    ctx.globalAlpha = 0.28 + 0.1 * p; const b = 380;
    ctx.drawImage(glow('#FFC94A', 128), x - b / 2, fy - 190 - b / 2, b, b);
    // ring at the feet
    ctx.globalAlpha = 0.9; ctx.lineWidth = 9; ctx.strokeStyle = '#FFC94A';
    ctx.beginPath(); ctx.ellipse(x, fy + 2, 205, 48, 0, 0, 6.283); ctx.stroke();
    ctx.setLineDash([26, 22]); ctx.lineDashOffset = -T * 90; ctx.lineWidth = 5; ctx.strokeStyle = '#FFFFFF';
    ctx.beginPath(); ctx.ellipse(x, fy + 2, 228, 56, 0, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
    // embers rising around the boss
    for (let k = 0; k < 12; k++) {
      const ph = (T * 0.55 + k / 12) % 1, ang = k * 2.39, r = 190 * (1 - ph * 0.35);
      const ex = x + Math.cos(ang) * r, ey = fy - ph * 420 + Math.sin(ang) * 30, s = 46 * (1 - ph * 0.7);
      ctx.globalCompositeOperation = 'source-over';   // normal blend: visible on bright stages too
      ctx.globalAlpha = (1 - ph) * 0.95; ctx.drawImage(glow(k % 2 ? '#FFC94A' : '#FF3B5C', 64), ex - s / 2, ey - s / 2, s, s);
    }
    ctx.restore();
  }

  drawHazard(ctx, tl, T) {
    const h = tl.hz, s = h.s;
    if (h.k === 'lava') {
      drawImg(ctx, this.img.fx_lava_blob, tl.x, tl.y + 6, { sc: 0.17 * s * (1 + Math.sin(T * 6) * 0.03) });
      const f = clamp(h.t / 10, 0, 1);       // fuse: when it runs out the blob bursts and hurts Lumi
      ctx.save(); ctx.lineWidth = 8; ctx.lineCap = 'round'; ctx.strokeStyle = f < 0.3 ? '#FF4A3D' : '#FFE066';
      ctx.beginPath(); ctx.arc(tl.x, tl.y, 62, -Math.PI / 2, -Math.PI / 2 + f * 6.283); ctx.stroke(); ctx.restore();
    } else if (h.k === 'vines') {
      drawImg(ctx, this.img.hz_vines, tl.x, tl.y, { sc: 0.24 * s });
    } else if (h.k === 'rock') {      // earth bosses: a stone shell over the gem, cleared by a match next to it
      drawImg(ctx, this.img.hz_rock, tl.x, tl.y, { sc: 128 / Math.max(this.img.hz_rock.width, this.img.hz_rock.height) * s, a: 0.92 });
    } else drawBubble(ctx, tl.x, tl.y, 66 * s, 1, T);
  }

  // ------------------------------------------------------------------ tutorial ----
  // Opening tutorial (user 2026-12-03, method: GameStudioLibrary/feel-ux/ONBOARDING.md). Taught in play, no text: a hand
  // (touch) or cursor (mouse) shows a real move. First move on a new save: shown at once, the boss waits for it. Later,
  // once each, when it first comes up: a hazard (ring + a move that clears it), low health (a heart move), the first
  // bomb (ring + a move that sets it off), the first strong/weak hit (the HUD advice lights up). Seen steps are saved;
  // the pause menu can turn them all back on.
  startGuide(k, tiles = null) { this.guide = { k, tiles, move: null, t: 0, check: 1 }; }
  endGuide(done) { if (done && this.guide) this.game.tutMark(this.guide.k); this.guide = null; }
  posOf(tl) { for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (this.board.g[r][c] === tl) return { r, c }; return null; }
  guideMove() {
    const G = this.guide, B = this.board;
    if (G.k === 'swap') { const s = strongVs(this.L.el); return B.findMoveWhere(gs => gs.some(g => g.t === s)) || B.findMove(); }
    if (G.k === 'heart') return B.findMoveWhere(gs => gs.some(g => g.t === 'heart'));
    if (G.k === 'bomb') return B.findMoveWhere((gs, two) => two.some(tl => G.tiles.includes(tl)) || gs.some(g => g.tiles.some(tl => G.tiles.includes(tl))));
    if (G.k === 'hazard') {
      const hz = G.tiles.map(tl => this.posOf(tl)).filter(Boolean);
      return B.findMoveWhere(gs => gs.some(g => g.cells.some(p => hz.some(h => Math.abs(h.r - p.r) + Math.abs(h.c - p.c) <= 1))));
    }
    return null;
  }
  updateGuide(dt) {
    if (this.state !== 'play') return;
    if (!this.guide) {
      if (this.hero.hp <= 70 && !this.busy && !this.game.tutSeen('heart')) this.startGuide('heart');
      return;
    }
    const G = this.guide; G.t += dt;
    if (G.tiles) {   // the hazard or bomb it points at is gone (crumbled, burnt out, blown up): nothing left to show
      G.tiles = G.tiles.filter(tl => this.posOf(tl) && (G.k === 'hazard' ? tl.hz : tl.sp === 'bomb'));
      if (!G.tiles.length) { this.guide = null; return; }
    }
    if (G.k !== 'swap' && G.t > 25) { this.guide = null; return; }   // not taken up: try again another time
    if ((G.check += dt) > 0.4) { G.check = 0; G.move = this.busy ? null : G.move && this.board.isMove(G.move[0], G.move[1]) ? G.move : this.guideMove(); }
    // the first move shows at once; later steps wait until the player pauses
    G.show = !!G.move && !this.busy && (G.k === 'swap' || this.clock.t - this.lastInput > 1.5);
    if (G.show) this.hint = G.move;
  }
  drawGuide(ctx, T) {
    const G = this.guide;
    if (G.tiles) for (const tl of G.tiles) {   // a pulsing ring on the new thing
      const k = (T * 1.2) % 1;
      ctx.save(); ctx.globalAlpha = 1 - k; ctx.lineWidth = 10; ctx.strokeStyle = '#FFE7A3';
      ctx.beginPath(); ctx.arc(tl.x, tl.y, 70 + k * 40, 0, 6.283); ctx.stroke(); ctx.restore();
    }
    if (!G.show) return;
    const [a, b] = G.move, ta = this.board.get(a.r, a.c), tb = this.board.get(b.r, b.c);
    if (!ta || !tb) return;
    const k = (T * 0.8) % 1, e = k < 0.2 ? 0 : k > 0.75 ? 1 : (k - 0.2) / 0.55, m = Ease.inOutQuad(e);
    const x = ta.x + (tb.x - ta.x) * m, y = ta.y + (tb.y - ta.y) * m;
    ctx.save(); ctx.globalAlpha = k > 0.85 ? (1 - k) / 0.15 : Math.min(1, k * 8);
    if (k > 0.12 && k < 0.8) {   // pressed: a soft dot where the drag holds the gem
      ctx.beginPath(); ctx.arc(x, y, 30, 0, 6.283); ctx.fillStyle = 'rgba(255,246,232,0.45)'; ctx.fill();
    }
    ctx.translate(x, y); ctx.scale(1.4, 1.4);    // big enough to read on a phone
    ctx.fillStyle = '#FFF6E8'; ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.lineJoin = 'round';
    if (this.game.pointer === 'mouse') {   // mouse: an arrow cursor dragging
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 92); ctx.lineTo(22, 70); ctx.lineTo(38, 106); ctx.lineTo(54, 98);
      ctx.lineTo(38, 63); ctx.lineTo(68, 63); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {                                // touch: a finger swiping
      ctx.translate(30, 40); ctx.rotate(-0.35);
      rr(ctx, -18, -50, 36, 90, 18); ctx.fill(); ctx.stroke();          // finger
      rr(ctx, -34, 0, 72, 70, 26); ctx.fill(); ctx.stroke();            // palm
    }
    ctx.restore();
  }

  drawHud(ctx, T) {
    ctx.save(); ctx.translate(this.hudX, this.hudY * (1 - this.hudK)); ctx.scale(this.hudK, this.hudK);
    this.drawHudInner(ctx, T);
    ctx.restore();
  }
  drawHudInner(ctx, T) {
    const y = this.hudY, H = this.hero, B = this.boss;
    // hero side
    drawImg(ctx, this.img.lumi_idle, 78, y + 40, { sc: 96 / this.img.lumi_idle.height });
    bar(ctx, 128, y + 16, 330, 52, H.hp / H.max, H.ghost, ['#3FBF5A', '#9BF07A'], H.shield / H.max);
    text(ctx, `${Math.ceil(H.hp)}`, 293, y + 44, 34);
    // boss side
    const hs = this.hpShake > 0.3 ? rand(-1, 1) * this.hpShake : 0;
    ctx.save(); ctx.translate(hs, hs * 0.5);
    bar(ctx, 622, y + 16, 330, 52, B.hp / B.max, B.ghost, ['#E0453A', '#FF9A6B'], 0, true);
    drawImg(ctx, this.img[this.L.boss + '_idle'], 1002, y + 40, { sc: 100 / this.img[this.L.boss + '_idle'].height });
    text(ctx, `${Math.ceil(B.hp)}`, 787, y + 44, 34);
    ctx.restore();
    // boss attack charge
    const cw = 330, f = clamp(this.charge, 0, 1);
    rr(ctx, 622, y + 78, cw, 22, 11); ctx.fillStyle = 'rgba(20,14,50,0.85)'; ctx.fill();
    if (f > 0) { rr(ctx, 622 + cw * (1 - f), y + 78, cw * f, 22, 11); ctx.fillStyle = this.tele ? (Math.sin(T * 16) > 0 ? '#FF4A3D' : '#FFB347') : '#F29A2E'; ctx.fill(); }
    // element advice: strong (up) and weak (down) tiles against this boss
    const sEl = strongVs(this.L.el), wEl = weakVs(this.L.el);
    const ay = y + 150, bounce = Math.sin(T * 4) * 4;
    rr(ctx, 760, ay - 40, 280, 80, 40); ctx.fillStyle = 'rgba(20,14,50,0.6)'; ctx.fill();
    if (this.adviceCue) {   // first strong / weak hit: light up the half of the advice that just applied
      const cx = this.adviceCue.up ? 836 : 966, p = 1 + Math.abs(Math.sin(T * 5)) * 0.15, a = Math.min(1, this.adviceCue.t);
      ctx.save(); ctx.globalAlpha = a; ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(glow(this.adviceCue.up ? '#7CFF8A' : '#FF8A8A', 128), cx - 110 * p, ay - 110 * p, 220 * p, 220 * p);
      ctx.restore(); ctx.save(); ctx.globalAlpha = a; ctx.lineWidth = 6; ctx.strokeStyle = '#FFE7A3';
      rr(ctx, cx - 66 * p, ay - 42 * p, 132 * p, 84 * p, 40); ctx.stroke(); ctx.restore();
    }
    drawImg(ctx, this.img['tile_' + sEl], 810, ay, { sc: 62 / 192 });
    icon(ctx, 'up', 862, ay + bounce, 40, '#7CFF8A');
    drawImg(ctx, this.img['tile_' + wEl], 940, ay, { sc: 62 / 192, a: 0.75 });
    icon(ctx, 'down', 992, ay, 34, '#FF8A8A');
    // level trait (tough = more HP, fierce = harder hits): a badge left of the element advice
    if (this.L.trait) {
      ctx.beginPath(); ctx.arc(710, ay, 38, 0, 6.283); ctx.fillStyle = 'rgba(20,14,50,0.75)'; ctx.fill();
      ctx.lineWidth = 5; ctx.strokeStyle = '#E9B949'; ctx.stroke(); icon(ctx, this.L.trait, 710, ay, 44);
    }
    button(ctx, this.pauseHud);
  }

  drawPause(ctx) {
    ctx.save(); ctx.fillStyle = 'rgba(12,8,28,0.7)'; ctx.fillRect(0, 0, this.DW, this.DH); ctx.restore();
    const cy = this.DH * 0.45, dx = this.DW / 2 - 540;
    ctx.save(); ctx.translate(dx, 0);
    panel(ctx, 270, cy - 230, 540, 580);
    text(ctx, t('paused'), 540, cy - 140, 72, { color: '#FFE7A3' });
    ctx.restore();
    for (const k of ['p1', 'p2', 'p3', 'p4', 'p5']) button(ctx, this.buttons[k]);
  }

  drawResult(ctx, T) {
    const r = this.result, cy = this.DH * 0.45;
    ctx.save(); ctx.globalAlpha = r.a;
    ctx.fillStyle = 'rgba(12,8,28,0.55)'; ctx.fillRect(0, 0, this.DW, this.DH);
    ctx.translate(this.DW / 2 - 540, r.y);
    panel(ctx, 160, cy - 300, 760, 740);   // both cards hold two button rows (the defeat card was 560: its buttons hung off it)
    text(ctx, r.won ? t('victory') : t('defeat'), 540, cy - 200, 96, { color: r.won ? '#FFE066' : '#C9C3E8' });
    if (r.won) {
      for (let i = 0; i < 3; i++) {
        const sh = r.shown > i, fill = sh && i < r.stars, sz = i === 1 ? 88 : 70;
        star(ctx, 540 + (i - 1) * 190, cy - 40 - (i === 1 ? 30 : 0), sz * (sh ? 1 : 0.8), fill, sh ? 1 : 0.5);
      }
      if (this.li >= LEVELS.length - 1) text(ctx, t('all_clear'), 540, cy + 80, 40, { color: '#fff', maxW: 680 });
    } else {
      drawImg(ctx, this.img.lumi_defeat, 540, cy + 10, { sc: 200 / this.img.lumi_defeat.height });
    }
    ctx.translate(540 - this.DW / 2, 0);   // the buttons already carry the centring offset
    for (const k of ['r1', 'r2', 'r3']) if (this.buttons[k]) button(ctx, this.buttons[k]);
    ctx.restore();
  }
}

// Procedural trap bubble (water boss hazard).
export function drawBubble(ctx, x, y, r, a = 1, T = 0) {
  ctx.save(); ctx.globalAlpha *= a;
  const w = 1 + Math.sin(T * 3) * 0.03;
  ctx.translate(x, y); ctx.scale(w, 2 - w);
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
  g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(0.55, 'rgba(143,227,255,0.18)'); g.addColorStop(1, 'rgba(47,168,255,0.55)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(220,250,255,0.9)'; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.ellipse(-r * 0.38, -r * 0.42, r * 0.18, r * 0.1, -0.6, 0, 6.283); ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------- skills ----
// Each skill: (battle, img, hit(frac)) => Promise. hit() must be called on the impact frame.
function fly(b, img, from, to, dur, o = {}) {
  const sp = new FxSprite(img, { x: from.x, y: from.y, sc: o.sc ?? 0.4, spin: o.spin ?? 0, rot: o.rot ?? 0, flip: o.flip });
  b.fx.push(sp);
  const p = { k: 0 };
  b.clock.every(() => {
    sp.x = from.x + (to.x - from.x) * p.k; sp.y = from.y + (to.y - from.y) * p.k - Math.sin(p.k * Math.PI) * (o.arc ?? 0);
    if (o.trail) b.parts.add({ x: sp.x - 20, y: sp.y + rand(-14, 14), vx: rand(-60, 20), vy: rand(-40, 40), life: 0.35, size: rand(16, 30) * (o.trailS ?? 1), color: o.trail });
    return p.k >= 1;
  });
  return b.clock.tween(p, { k: 1 }, dur, o.ease ?? Ease.inQuad).then(() => { sp.dead = true; });
}
const start = b => { const h = b.heroCore(); return { x: h.x + 120, y: h.y + 10 }; };
const ground = b => ({ x: b.boss.x, y: b.boss.y + 10 });

const SKILLS = {
  fire: [
    async (b, I, hitF) => {
      b.sfx.play('fire_whoosh');
      await fly(b, I.fx_fireball, start(b), b.bossCore(), 0.3, { sc: 0.42, trail: COLORS.fire[0] });
      hitF(1); b.sfx.play('fire', { tier: 1 }); b.shake(6);
      b.puff(I.fx_fire_burst, b.bossCore().x, b.bossCore().y, 0.3, 0.6, 0.35);
      b.parts.burst(b.bossCore().x, b.bossCore().y, COLORS.fire[1], 14);
    },
    async (b, I, hitF) => {
      const s = start(b);
      const charge = b.puff(I.fx_fire_burst, s.x, s.y, 0.05, 0.35, 0.25);
      b.sfx.play('fire_whoosh'); await b.clock.wait(0.15); charge.dead = true;
      await fly(b, I.fx_fireball_big, s, b.bossCore(), 0.36, { sc: 0.62, trail: COLORS.fire[0], trailS: 1.6 });
      const c = b.bossCore();
      hitF(1); b.sfx.play('fire', { tier: 2 }); b.freeze = 0.06; b.shake(16);
      b.puff(I.fx_big_burst, c.x, c.y + 60, 0.5, 0.9, 0.5); b.puff(I.fx_fire_burst, c.x, c.y, 0.4, 0.9, 0.4);
      b.parts.burst(c.x, c.y, COLORS.fire[1], 30, { max: 700 });
    },
    async (b, I, hitF) => {   // meteor: sky darkens, a burning rock crashes onto the boss
      const ck = b.clock, c = b.bossCore(), g = ground(b);
      b.sfx.play('rumble'); ck.tween(b, { tint: 0.45 }, 0.25);
      const m = new FxSprite(I.fx_meteor_trail, { x: g.x - 700, y: -500, sc: 1.1, ax: 0.78, ay: 0.85 });
      const rock = new FxSprite(I.fx_meteor_rock, { sc: 0.3, spin: 6 });
      b.fx.push(m, rock);
      const p = { k: 0 };
      ck.every(() => { m.x = g.x - 700 + 700 * p.k; m.y = -500 + (g.y - 60 + 500) * p.k; rock.x = m.x - 10; rock.y = m.y - 20; return p.k >= 1; });
      await ck.wait(0.2);
      await ck.tween(p, { k: 1 }, 0.5, Ease.inCubic);
      m.dead = rock.dead = true;
      hitF(1); b.sfx.play('fire', { tier: 3 }); b.freeze = 0.12; b.shake(30); b.flash = 0.7; b.flashColor = '#FFD08A';
      b.puff(I.fx_big_burst, g.x, g.y, 0.9, 1.5, 0.7, { ay: 0.85 }); b.puff(I.fx_fire_burst, c.x, c.y, 0.6, 1.3, 0.55);
      b.parts.burst(g.x, g.y - 60, COLORS.fire[1], 60, { max: 1000, up: 400 });
      ck.tween(b, { tint: 0 }, 0.5, Ease.outQuad, 0.2);
    },
  ],
  water: [
    async (b, I, hitF) => {
      b.sfx.play('water_rush');
      await fly(b, I.fx_water_bullet, start(b), b.bossCore(), 0.3, { sc: 0.5, trail: COLORS.water[1], trailS: 0.7 });
      const c = b.bossCore(); hitF(1); b.sfx.play('water', { tier: 1 }); b.shake(6);
      b.puff(I.fx_splash, c.x, c.y, 0.25, 0.55, 0.35); b.parts.burst(c.x, c.y, COLORS.water[1], 14);
    },
    async (b, I, hitF) => {   // high-pressure jet stretches from Lumi to the boss
      const ck = b.clock, s = start(b), c = b.bossCore();
      const len = Math.hypot(c.x - s.x, c.y - s.y), ang = Math.atan2(c.y - s.y, c.x - s.x);
      const jet = new FxSprite(I.fx_water_jet, { x: s.x, y: s.y, ax: 0, ay: 0.5, sc: 1, sx: 0, sy: 0.75, rot: ang });
      jet.sc = len / I.fx_water_jet.width; jet.sy = 0.9;
      b.fx.push(jet); b.sfx.play('water_rush');
      await ck.tween(jet, { sx: 1 }, 0.14, Ease.outQuad);
      hitF(0.5); b.sfx.play('water', { tier: 2 }); b.shake(10); b.puff(I.fx_splash, c.x, c.y, 0.35, 0.7, 0.35);
      ck.every((dt, age) => { jet.sy = 0.9 + Math.sin(age * 40) * 0.12; return age > 0.3; });
      await ck.wait(0.18); hitF(0.5); b.freeze = 0.05; b.shake(14); b.puff(I.fx_splash, c.x, c.y, 0.45, 0.85, 0.4);
      b.parts.burst(c.x, c.y, COLORS.water[1], 26, { max: 600 });
      await ck.wait(0.12);
      await ck.tween(jet, { a: 0, sy: 0.2 }, 0.15); jet.dead = true;
    },
    async (b, I, hitF) => {   // giant wave sweeps the whole stage
      const ck = b.clock, g = ground(b), c = b.bossCore();
      b.sfx.play('water_rush'); b.sfx.play('rumble');
      const w = new FxSprite(I.fx_wave, { x: -420, y: g.y + 40, sc: 1.35, ay: 0.95 });
      b.fx.push(w);
      await ck.tween(w, { x: g.x - 120 }, 0.6, Ease.inQuad);
      hitF(1); b.sfx.play('water', { tier: 3 }); b.freeze = 0.12; b.shake(28); b.flash = 0.6; b.flashColor = '#CFF4FF';
      b.puff(I.fx_splash, c.x, c.y, 0.7, 1.4, 0.6); b.puff(I.fx_splash, g.x - 120, g.y - 100, 0.5, 1.1, 0.5);
      b.parts.burst(c.x, c.y, COLORS.water[1], 60, { max: 1000, up: 500 });
      await ck.tween(w, { x: g.x + 300, a: 0 }, 0.4, Ease.outQuad); w.dead = true;
    },
  ],
  wood: [
    async (b, I, hitF) => {   // three spinning leaf blades
      const s = start(b), c = b.bossCore();
      for (let i = 0; i < 3; i++) {
        b.clock.wait(i * 0.08).then(async () => {
          b.sfx.play('leaf');
          await fly(b, I.fx_leaf_blade, { x: s.x, y: s.y + (i - 1) * 40 }, { x: c.x + rand(-30, 30), y: c.y + (i - 1) * 50 }, 0.32, { sc: 0.22, spin: 18, arc: (i - 1) * 90, trail: COLORS.wood[1], trailS: 0.6 });
          hitF(1 / 3); b.shake(4); b.puff(I.fx_leaf_burst, c.x, c.y + (i - 1) * 50, 0.15, 0.32, 0.3);
          if (i === 2) b.sfx.play('wood', { tier: 1 });
        });
      }
      await b.clock.wait(0.5);
    },
    async (b, I, hitF) => {   // thorny vine bursts from the ground and lashes
      const ck = b.clock, g = ground(b), c = b.bossCore();
      b.sfx.play('rumble');
      const v = new FxSprite(I.fx_vine_whip, { x: g.x - 330, y: g.y + 30, ax: 0.05, ay: 0.95, sc: 0.85, sy: 0, rot: 0.25 });
      b.fx.push(v);
      await ck.tween(v, { sy: 1, rot: -0.12 }, 0.24, Ease.outBack);
      hitF(1); b.sfx.play('wood', { tier: 2 }); b.freeze = 0.06; b.shake(16);
      b.puff(I.fx_leaf_burst, c.x, c.y, 0.35, 0.8, 0.45); b.parts.burst(c.x, c.y, COLORS.wood[1], 26, { max: 600 });
      await ck.wait(0.2);
      await ck.tween(v, { sy: 0, a: 0 }, 0.22, Ease.inQuad); v.dead = true;
    },
    async (b, I, hitF) => {   // giant chomping plant erupts under the boss
      const ck = b.clock, g = ground(b), c = b.bossCore();
      b.sfx.play('rumble'); b.shake(8);
      b.parts.burst(g.x, g.y, COLORS.earth[0], 20, { max: 400, up: 300 });
      await ck.wait(0.2);
      const p = new FxSprite(I.fx_giant_plant, { x: g.x - 40, y: g.y + 40, ay: 0.97, sc: 1.05, sy: 0, sx: 0.8 });
      b.fx.push(p);
      await ck.tween(p, { sy: 1.05, sx: 1 }, 0.32, Ease.outBack);
      await ck.wait(0.08);
      p.sx = 1.18; p.sy = 0.88;
      hitF(1); b.sfx.play('wood', { tier: 3 }); b.freeze = 0.12; b.shake(28); b.flash = 0.55; b.flashColor = '#E4FFCB';
      ck.tween(p, { sx: 1, sy: 1.05 }, 0.25, Ease.outBack);
      b.puff(I.fx_leaf_burst, c.x, c.y - 60, 0.6, 1.4, 0.6);
      b.parts.burst(c.x, c.y, COLORS.wood[1], 60, { max: 1000, up: 500 });
      await ck.wait(0.45);
      await ck.tween(p, { sy: 0, a: 0 }, 0.25, Ease.inBack); p.dead = true;
    },
  ],
  earth: [
    async (b, I, hitF) => {
      b.sfx.play('boss_throw');
      await fly(b, I.fx_stone, start(b), b.bossCore(), 0.36, { sc: 0.26, spin: 10, arc: 140, ease: Ease.linear });
      const c = b.bossCore(); hitF(1); b.sfx.play('earth', { tier: 1 }); b.shake(8);
      b.puff(I.fx_dust_burst, c.x, c.y, 0.2, 0.45, 0.35); b.parts.burst(c.x, c.y, COLORS.earth[1], 12);
    },
    async (b, I, hitF) => {   // boulder drops from the sky
      const ck = b.clock, c = b.bossCore();
      const r = new FxSprite(I.fx_boulder, { x: c.x, y: -300, sc: 0.5, spin: 3 });
      b.fx.push(r);
      await ck.tween(r, { y: c.y - 20 }, 0.36, Ease.inQuad);
      hitF(1); b.sfx.play('earth', { tier: 2 }); b.freeze = 0.07; b.shake(20);
      b.puff(I.fx_dust_burst, c.x, c.y + 60, 0.4, 0.9, 0.45);
      b.parts.burst(c.x, c.y, COLORS.earth[1], 28, { max: 650 });
      r.spin = -4;
      await ck.tween(r, { y: c.y - 160, x: c.x + 200, a: 0 }, 0.35, Ease.outQuad); r.dead = true;
    },
    async (b, I, hitF) => {   // ground splits, rock spikes erupt
      const ck = b.clock, g = ground(b), c = b.bossCore();
      b.sfx.play('rumble'); b.shake(10);
      for (let i = 0; i < 3; i++) b.puff(I.fx_dust_burst, g.x - 200 + i * 200, g.y, 0.15, 0.4, 0.4);
      await ck.wait(0.22);
      const s = new FxSprite(I.fx_rock_spikes, { x: g.x, y: g.y + 40, ay: 0.92, sc: 1.2, sy: 0 });
      b.fx.push(s);
      await ck.tween(s, { sy: 1 }, 0.16, Ease.outBack);
      hitF(1); b.sfx.play('earth', { tier: 3 }); b.freeze = 0.12; b.shake(32); b.flash = 0.55; b.flashColor = '#FFE3A8';
      for (let i = 0; i < 3; i++) b.puff(I.fx_dust_burst, g.x - 220 + i * 220, g.y - 40, 0.4, 0.9, 0.55);
      b.parts.burst(c.x, c.y, COLORS.earth[1], 60, { max: 1000, up: 500 });
      await ck.wait(0.45);
      await ck.tween(s, { sy: 0, a: 0 }, 0.25, Ease.inQuad); s.dead = true;
    },
  ],
};
