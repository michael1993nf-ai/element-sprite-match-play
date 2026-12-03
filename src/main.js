// Boot, canvas scaling, main loop, input, map screen and save.
// Design space, portrait (phones): 1080 units wide, at least 1920 tall (taller phones get more battle stage above
// the board). Landscape (desktop and tablets on their side, for Poki's 16:9 canvas, user decision 2026-11-30): at
// least 1920 x 1080 and stretched to fill the window, battle stage on the left and board on the right.
import { Clock, Ease, rand } from './core.js';
import { Battle } from './battle.js';
import { platform } from './platform.js';
import { LEVELS, BOSSES } from './levels.js';
import { Sfx, SAMPLE_NAMES } from './audio.js';
import { detectLang, setLang, t, getLang, LANGS, LANG_NAMES } from './i18n.js';
import { drawImg, glow, COLORS, magicTileFallback, setFontFor } from './fx.js';
import { panel, button, hit, icon, star, text, rr } from './ui.js';

const DW = 1080, MIN_H = 1920, LAND_W = 1920, LAND_H = 1080, LAND_ASPECT = 1.3;
const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
// Development hooks (?perf, ?audiodebug, window.__game QA helpers). tools/build_poki.py rewrites the next line to false.
const DEV = false;
const PERF = DEV && /[?&]perf\b/.test(location.search);
const SAVE_KEY = 'esm_save_v1';
const TUT_STEPS = ['swap', 'counter', 'hazard', 'heart', 'bomb'];   // tutorial steps, see Battle.startGuide
// env(safe-area-inset-*) only resolves inside real properties, so read it from a probe element's padding.
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(safeProbe);

const AUDIO_DEBUG = DEV && /[?&]audiodebug/.test(location.search);
// Loaded at boot: everything the map and every fight share. Each boss's poses and stage load when its level starts,
// and the map loads small portraits (<boss>_icon) only for the nodes on screen: 100 bosses x 5 poses + 20 stages
// would blow the Poki first-load budget.
const POSES = ['idle', 'windup', 'attack', 'hurt', 'defeat'];
const IMAGES = [
  'bg_forest',
  ...['idle', 'cast', 'attack', 'hurt', 'victory', 'defeat'].map(p => 'lumi_' + p),
  ...['fire', 'water', 'wood', 'earth', 'heart', 'magic'].map(e => 'tile_' + e),
  'fx_fireball', 'fx_fireball_big', 'fx_meteor_trail', 'fx_meteor_rock', 'fx_fire_burst', 'fx_big_burst', 'fx_lava_blob',
  'fx_water_bullet', 'fx_water_jet', 'fx_wave', 'fx_splash', 'fx_leaf_blade', 'fx_vine_whip', 'fx_giant_plant', 'fx_leaf_burst',
  'fx_stone', 'fx_boulder', 'fx_rock_spikes', 'fx_dust_burst', 'hz_vines', 'hz_rock',
];
let META = {};
const loading = new Map();
function loadImages(names, onEach) {
  return Promise.all(names.filter(n => !game.img[n]).map(n => loading.get(n) || loading.set(n, new Promise(res => {
    const im = new Image();
    // decode off the main thread before first use: a picture drawn for the first time otherwise decodes on that frame
    // (the 20-60 ms one-off hitches seen when a level or a big effect first appeared)
    // ...but never wait on it for long: a page that is not rendering (background app, hidden tab) may hold decode() open
    im.onload = () => {
      const dec = im.decode ? im.decode().catch(() => {}) : Promise.resolve();
      Promise.race([dec, new Promise(r => setTimeout(r, 250))]).then(() => { im.meta = META[n] || {}; game.img[n] = im; onEach && onEach(); res(); });
    };
    // a failed load is not remembered: the next request tries again (Codex audit P1: one 503 used to stick for the session)
    im.onerror = () => { console.warn('missing', n); loading.delete(n); onEach && onEach(); res(); };
    im.src = (META[n] && META[n].url) || `assets/img/${n}.webp`;
  })).get(n)));
}
const levelImages = li => { const L = LEVELS[li]; return L ? [L.bg, ...POSES.map(p => `${L.boss}_${p}`)] : []; };

function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && Array.isArray(s.stars)) {
      // saves from before the tutorial (2026-12-03): a player who has beaten level 1 already knows the basics
      if (!s.tut || typeof s.tut !== 'object') s.tut = s.stars[0] > 0 ? Object.fromEntries(TUT_STEPS.map(k => [k, 1])) : {};
      return s;
    }
  } catch (_) { /* private mode */ }
  return { stars: [], sound: true, lang: null, tut: {} };
}

const game = {
  img: {}, sfx: new Sfx(), save: loadSave(), DW, DH: MIN_H, landscape: false, safeTop: 0, safeBottom: 0, scene: null,
  scale: 1, ox: 0,
  persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (_) { /* ignore */ } },
  saveResult(li, stars) { this.save.stars[li] = Math.max(this.save.stars[li] || 0, stars); this.persist(); },
  unlocked(li) { return li === 0 || (this.save.stars[li - 1] || 0) > 0; },   // progress lock
  // tutorial steps already shown (saved), and the pause-menu switch that shows them all again
  tutSeen(k) { return !!this.save.tut[k]; },
  tutMark(k) { if (!this.save.tut[k]) { this.save.tut[k] = 1; this.persist(); } },
  tutReset() { this.save.tut = {}; this.persist(); },
  // mouse or touch, for the tutorial's cursor or finger: a guess until the first press, then what was really used
  pointer: matchMedia('(hover: hover) and (pointer: fine)').matches ? 'mouse' : 'touch',
  toggleSound() { this.sfx.on = !this.sfx.on; this.save.sound = this.sfx.on; this.persist(); },
  action(act, li) {
    if (this.loadingLevel != null) return;
    if (act === 'next') this.startLevel(li + 1);
    else if (act === 'retry') this.startLevel(li);
    else if (act === 'menu') this.showMap();
  },
  // Each request carries a token: a slower, older request (tap level A, then B on a slow network) can no longer replace
  // the level that opened later, and going back to the map cancels a pending one (Codex audit P1).
  async startLevel(li) {
    if (this.loadingLevel != null) return;            // one level load at a time; repeated taps are ignored
    const token = this.levelToken = (this.levelToken || 0) + 1;
    this.loadingLevel = li;
    await platform.ad(this.sfx);                      // Poki: a natural break before each level (no-op elsewhere)
    const need = levelImages(li);
    await loadImages(need);
    if (need.some(n => !this.img[n])) await loadImages(need);          // one retry for a flaky request
    // safety net: if a boss's art is missing, a finished boss of the same element stands in (never a crash)
    let boss = LEVELS[li].boss;
    if (!this.img[boss + '_idle']) {
      boss = { fire: 'toad', wood: 'thorn', water: 'puff', earth: 'crab' }[LEVELS[li].el];
      console.warn('missing boss art', LEVELS[li].boss, '-> stand-in', boss);
      await loadImages(POSES.map(p => `${boss}_${p}`));
    }
    if (token !== this.levelToken) return;
    this.loadingLevel = null;
    if (!this.img[LEVELS[li].bg] || !this.img[boss + '_idle']) { this.toast(t('load_failed')); return; }   // stay put, say so
    this.scene = new Battle(this, li, boss);
    // keep decoded art for this level, the next one and the last two played; release the rest (Codex audit P2:
    // a long session kept every boss and stage it had ever loaded)
    this.recent = [li, ...(this.recent || []).filter(k => k !== li)].slice(0, 3);
    const keep = new Set([...this.recent, li + 1].flatMap(k => levelImages(k)));
    POSES.forEach(p => keep.add(`${boss}_${p}`));     // a stand-in boss's poses are in use too
    const levelArt = k => { const i = k.lastIndexOf('_'); return (BOSSES[k.slice(0, i)] && POSES.includes(k.slice(i + 1))) || (k.startsWith('bg_') && k !== 'bg_forest'); };
    for (const k of Object.keys(this.img)) if (levelArt(k) && !keep.has(k)) { delete this.img[k]; loading.delete(k); }
    loadImages(levelImages(li + 1));      // warm the next level while this one plays
  },
  showMap() { this.levelToken = (this.levelToken || 0) + 1; this.loadingLevel = null; platform.stop(); this.scene = new MapScene(this); },
  async setLanguage(l) {
    const from = this.scene;
    const ok = await setLang(l);
    if (ok === null) return;                              // a later pick replaced this one
    if (!ok) { this.toast(t('load_failed')); return; }    // keep the saved choice
    setFontFor(getLang()); this.save.lang = getLang(); this.persist();
    document.title = t('title');
    if (this.scene === from && this.loadingLevel == null) this.showMap();   // never pull the player out of a fight
  },
  toast(text, sound = 'nope') { this.toastMsg = { text, t: 2.6 }; if (sound) this.sfx.play(sound); },
};
game.sfx.on = game.save.sound !== false;
game.sfx.preload(SAMPLE_NAMES);

// ---------------------------------------------------------------- map ----
class MapScene {
  // 100 levels on one winding path, level 1 at the bottom, climbing up. Drag to scroll (with a little glide);
  // it opens centred on the level to play next, with Lumi waiting beside it. Only on-screen nodes are drawn.
  constructor(g) {
    this.g = g; this.clock = new Clock(); this.a = 0; this.drag = null; this.vel = 0;
    g.sfx.music('map');
    this.clock.tween(this, { a: 1 }, 0.4);
    this.cur = LEVELS.findIndex((_, i) => g.unlocked(i) && !(g.save.stars[i] > 0));
    if (this.cur < 0) this.cur = LEVELS.length - 1;
    this.layout(g.DH);
    this.scroll = this.clamp(this.nodeY(this.cur) - this.DH * 0.58);
    // portraits around the level to play start loading now, so they are there when the map first shows
    loadImages(LEVELS.slice(Math.max(0, this.cur - 8), this.cur + 9).map(L => L.boss + '_icon'));
  }
  get GAP() { return 360; }
  nodeY(i) { return this.top + (LEVELS.length - 1 - i) * this.GAP; }
  nodeX(i) { return this.g.DW / 2 + Math.sin(i * 0.85) * (this.g.landscape ? 420 : 270); }
  clamp(v) { return Math.max(0, Math.min(this.maxScroll, v)); }
  layout(DH) {
    this.DH = DH; this.head = this.g.safeTop + 250; this.top = this.head + 200;
    this.maxScroll = Math.max(0, this.nodeY(0) + 330 - DH);
    if (this.scroll !== undefined) this.scroll = this.clamp(this.scroll);
    this.sound = { x: this.g.DW - 140, y: this.g.safeTop + 40, w: 100, h: 100, icon: this.g.sfx.on ? 'sound' : 'mute' };
    this.langBtn = { x: 40, y: this.g.safeTop + 40, w: 100, h: 100, icon: 'globe' };
    // language list (LOC-4: a manual switch, saved): two columns of buttons, each language in its own name
    const cx = this.g.DW / 2, top = Math.max(this.g.safeTop + 200, DH / 2 - 420);
    this.langItems = LANGS.map((l, i) => ({ l, x: cx - 400 + (i % 2) * 410, y: top + 120 + Math.floor(i / 2) * 118, w: 390, h: 100, label: LANG_NAMES[l], primary: l === getLang() }));
  }
  input(type, x, y) {
    if (type === 'cancel') { this.drag = null; return; }
    if (this.langOpen) {
      if (type !== 'down') return;
      const it = this.langItems.find(b => hit(b, x, y));
      this.langOpen = false;
      if (it) { this.g.sfx.play('ui'); this.g.setLanguage(it.l); }
      return;
    }
    if (type === 'down') {
      this.g.sfx.unlock();
      if (hit(this.langBtn, x, y)) { this.g.sfx.play('ui'); this.langOpen = true; return; }
      if (hit(this.sound, x, y)) { this.g.toggleSound(); this.sound.icon = this.g.sfx.on ? 'sound' : 'mute'; this.g.sfx.play('ui'); return; }
      this.drag = { y0: y, s0: this.scroll, last: y, t: performance.now(), moved: false }; this.vel = 0;
    } else if (type === 'move' && this.drag) {
      const d = this.drag, now = performance.now();
      if (Math.abs(y - d.y0) > 14) d.moved = true;
      if (d.moved) { this.scroll = this.clamp(d.s0 - (y - d.y0)); this.vel = -(y - d.last) / Math.max(1, now - d.t) * 1000; }
      d.last = y; d.t = now;
    } else if (type === 'up' && this.drag) {
      const d = this.drag; this.drag = null;
      if (d.moved) return;
      if (y < this.head) return;
      for (let i = 0; i < LEVELS.length; i++) {
        const nx = this.nodeX(i), ny = this.nodeY(i) - this.scroll;
        if (Math.hypot(x - nx, y - ny) < 125) {
          if (this.g.loadingLevel != null) return;
          if (!this.g.unlocked(i)) { this.g.sfx.play('nope'); this.shake = { i, t: 0.3 }; return; }
          this.g.sfx.play('ui'); this.g.startLevel(i); return;
        }
      }
    }
  }
  update(dt) {
    this.clock.update(dt);
    if (this.shake) { this.shake.t -= dt; if (this.shake.t <= 0) this.shake = null; }
    if (!this.drag && Math.abs(this.vel) > 5) { this.scroll = this.clamp(this.scroll + this.vel * dt); this.vel *= Math.exp(-4 * dt); }
  }
  draw(ctx) {
    const T = this.clock.t, I = this.g.img, DH = this.DH, S = this.scroll;
    // sky: deep indigo, warming toward the start; the forest stage sits under level 1
    const sky = ctx.createLinearGradient(0, 0, 0, DH);
    sky.addColorStop(0, '#120C26'); sky.addColorStop(1, '#2A1E52');
    const W = this.g.DW; ctx.fillStyle = sky; ctx.fillRect(-60, -60, W + 120, DH + 120);
    const baseY = this.nodeY(0) + 330 - S, H = Math.max(1920, W * 1.778) * 0.62;
    if (baseY > 0 && I.bg_forest) { ctx.globalAlpha = 0.8; ctx.drawImage(I.bg_forest, 0, 0, I.bg_forest.width, I.bg_forest.height * 0.62, -40, baseY - H, W + 80, H); ctx.globalAlpha = 1;
      // fade from the sky colour at that height (a fixed dark colour left a seam where the sky is lighter)
      const k = Math.max(0, Math.min(1, (baseY - H) / DH)), sc = [18 + 24 * k, 12 + 18 * k, 38 + 44 * k].map(Math.round).join(',');
      const fade = ctx.createLinearGradient(0, baseY - H, 0, baseY - H + 500); fade.addColorStop(0, `rgb(${sc})`); fade.addColorStop(1, `rgba(${sc},0)`);
      ctx.fillStyle = fade; ctx.fillRect(-60, baseY - H - 2, W + 120, 502); }
    // soft element-coloured glows along the climb, one per boss
    const first = Math.max(0, Math.floor((LEVELS.length - 1) - (S + DH - this.top + 200) / this.GAP));
    const last = Math.min(LEVELS.length - 1, Math.ceil((LEVELS.length - 1) - (S - this.top - 200) / this.GAP));
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.18;
    for (let i = first; i <= last; i++) ctx.drawImage(glow(COLORS[LEVELS[i].el][0], 128), this.nodeX(i) - 330, this.nodeY(i) - S - 330, 660, 660);
    ctx.restore();
    // path
    ctx.save(); ctx.setLineDash([4, 34]); ctx.lineCap = 'round'; ctx.lineWidth = 22;
    ctx.beginPath();
    for (let i = Math.max(0, first - 1); i <= Math.min(LEVELS.length - 1, last + 1); i++) { const x = this.nodeX(i), y = this.nodeY(i) - S; i === Math.max(0, first - 1) ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    ctx.strokeStyle = 'rgba(255,231,163,0.55)'; ctx.stroke(); ctx.restore();
    if (first !== this.loadedFrom || last !== this.loadedTo) {   // portraits for what is on screen, plus a little ahead
      this.loadedFrom = first; this.loadedTo = last;
      const want = []; for (let i = Math.max(0, first - 4); i <= Math.min(LEVELS.length - 1, last + 4); i++) want.push(LEVELS[i].boss + '_icon');
      loadImages(want);
    }
    for (let i = first; i <= last; i++) this.drawNode(ctx, i, this.nodeX(i), this.nodeY(i) - S, T);
    // Lumi waits next to the level to play
    const cy = this.nodeY(this.cur) - S, cx = this.nodeX(this.cur), side = cx > W / 2 ? -1 : 1;
    if (cy > this.head - 100 && cy < DH + 200) drawImg(ctx, I.lumi_idle, cx + side * 215, cy + 70 - Math.abs(Math.sin(T * 3)) * 22, { sc: 150 / I.lumi_idle.height, ay: 1, flip: side < 0 });
    // header stays put
    const hg = ctx.createLinearGradient(0, 0, 0, this.head + 60);
    hg.addColorStop(0, '#120C26'); hg.addColorStop(0.75, 'rgba(18,12,38,0.92)'); hg.addColorStop(1, 'rgba(18,12,38,0)');
    ctx.fillStyle = hg; ctx.fillRect(-60, -60, W + 120, this.head + 120);
    text(ctx, t('title'), W / 2, this.g.safeTop + 150, 80, { color: '#FFE7A3', maxW: 760 });
    const done = this.g.save.stars.reduce((a, v) => a + (v || 0), 0);
    star(ctx, W / 2 - 70, this.g.safeTop + 220, 26, true); text(ctx, `${done} / ${LEVELS.length * 3}`, W / 2 + 30, this.g.safeTop + 222, 36, { color: '#fff' });
    button(ctx, this.sound); button(ctx, this.langBtn);
    if (this.langOpen) {
      ctx.fillStyle = 'rgba(12,8,28,0.78)'; ctx.fillRect(-60, -60, W + 120, DH + 120);
      const it0 = this.langItems[0];
      panel(ctx, W / 2 - 440, it0.y - 140, 880, Math.ceil(LANGS.length / 2) * 118 + 190);
      text(ctx, t('language'), W / 2, it0.y - 62, 56, { color: '#FFE7A3' });
      for (const b of this.langItems) { setFontFor(b.l); button(ctx, b); }   // each name in its own script's font
      setFontFor(getLang());
    }
  }
  drawNode(ctx, i, x, y, T) {
    const I = this.g.img, L = LEVELS[i], open = this.g.unlocked(i), st = this.g.save.stars[i] || 0, r = 105, here = i === this.cur;
    const sx = this.shake && this.shake.i === i ? Math.sin(this.shake.t * 70) * 12 : 0, pulse = here ? 1 + Math.sin(T * 4) * 0.05 : 1;
    ctx.save(); ctx.translate(x + sx, y); ctx.scale(pulse, pulse);
    if (L.trait === 'elite') {   // elite levels glow crimson on the map too, so the harder fight is visible ahead
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.65 + 0.25 * Math.sin(T * 3); ctx.drawImage(glow('#FF3B5C', 128), -240, -240, 480, 480);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath(); ctx.arc(0, 0, r + 14, 0, 6.283); ctx.lineWidth = 7; ctx.strokeStyle = '#FFC94A'; ctx.setLineDash([18, 12]); ctx.lineDashOffset = -T * 40; ctx.stroke(); ctx.setLineDash([]);
    }
    if (here) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.55; ctx.drawImage(glow(COLORS[L.el][0], 128), -190, -190, 380, 380); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283);
    const gr = ctx.createRadialGradient(0, -36, 8, 0, 0, r); gr.addColorStop(0, open ? '#5A4A9A' : '#3A3456'); gr.addColorStop(1, open ? '#231A4A' : '#1A1630');
    ctx.fillStyle = gr; ctx.fill(); ctx.lineWidth = 9; ctx.strokeStyle = here ? '#FFE7A3' : open ? '#E9B949' : '#6F6790'; ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r - 9, 0, 6.283); ctx.clip();
    const bi = I[L.boss + '_icon'];
    if (bi) { ctx.globalAlpha = open ? 1 : 0.3; drawImg(ctx, bi, 0, r - 4, { sc: (r * 1.9) / bi.height, ay: 1 }); }
    ctx.restore();
    drawImg(ctx, I['tile_' + L.el], r * 0.72, -r * 0.72, { sc: 62 / 192 });
    if (L.trait) { ctx.beginPath(); ctx.arc(-r * 0.74, -r * 0.7, 34, 0, 6.283); ctx.fillStyle = '#231A4A'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = '#E9B949'; ctx.stroke(); icon(ctx, L.trait, -r * 0.74, -r * 0.7, 40); }
    if (!open) icon(ctx, 'lock', 0, 0, 80, '#E9E4FF');
    else for (let k = 0; k < 3; k++) star(ctx, (k - 1) * 62, r + 30 - (k === 1 ? 8 : 0), 27, k < st);
    if (this.g.loadingLevel === i) {    // loading feedback on slow networks
      ctx.save(); ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.strokeStyle = '#FFE7A3';
      ctx.beginPath(); ctx.arc(0, 0, r + 26, T * 6, T * 6 + 1.6); ctx.stroke(); ctx.restore();
    }
    // level number on a small plaque (a number, not words)
    rr(ctx, -46, -r - 52, 92, 50, 25); ctx.fillStyle = open ? '#E9B949' : '#6F6790'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = '#2B2148'; ctx.stroke();
    text(ctx, String(i + 1), 0, -r - 26, 36, { color: '#2B2148' });
    ctx.restore();
  }
}

// ---------------------------------------------------------------- loop / scaling ----
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let w = window.innerWidth, h = window.innerHeight;
  if (!w || !h) {            // hidden/zero-size view (background webview): keep the last layout,
    if (game.DH) return;     // or, if there never was one, lay out for a typical phone so nothing is NaN
    w = 390; h = 844;
  }
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  game.landscape = w / h >= LAND_ASPECT;
  if (game.landscape) {        // fill the whole window: the design grows past 1920 x 1080 in whichever direction is spare
    const s = Math.min(canvas.width / LAND_W, canvas.height / LAND_H);
    game.scale = s; game.ox = 0; game.DW = canvas.width / s; game.DH = canvas.height / s;
  } else {
    const s = Math.min(canvas.width / DW, canvas.height / MIN_H);
    game.scale = s; game.ox = (canvas.width - DW * s) / 2; game.DW = DW;
    game.DH = canvas.height / s;
  }
  const s = game.scale;
  const cs = getComputedStyle(safeProbe);
  game.safeTop = (parseFloat(cs.paddingTop) || 0) * dpr / s;
  game.safeBottom = (parseFloat(cs.paddingBottom) || 0) * dpr / s;
  if (game.scene && game.scene.layout) game.scene.layout(game.DH, game.safeTop, game.safeBottom);
  game.stillDrawn = null;
}

function toDesign(e) {
  const dpr = canvas.width / canvas.clientWidth;
  return { x: (e.clientX * dpr - game.ox) / game.scale, y: (e.clientY * dpr) / game.scale };
}
// Only the pointer that started an action drives it (a second finger is ignored), and a cancelled touch (system
// gesture, incoming call, palm) only clears the state: it used to count as a release and could swap or open a level.
// A lost pointerup (app backgrounded mid-touch, capture lost) must not lock input forever: a new primary pointer
// means no other finger is down, so the old one is over and the new one takes over.
let activePointer = null;
function endPointer() { if (activePointer === null) return; activePointer = null; game.scene?.input('cancel', 0, 0); }
canvas.addEventListener('pointerdown', e => {
  if (platform.adActive) return;   // before unlock(): a rebuild during an ad would play music over it
  game.sfx.unlock();
  game.pointer = e.pointerType === 'mouse' ? 'mouse' : 'touch';
  if (activePointer !== null && activePointer !== e.pointerId) { if (!e.isPrimary) return; endPointer(); }
  activePointer = e.pointerId;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone: still handle this press */ }
  const p = toDesign(e); game.scene?.input('down', p.x, p.y);
});
canvas.addEventListener('pointermove', e => { if (e.pointerId !== activePointer) return; const p = toDesign(e); game.scene?.input('move', p.x, p.y); });
canvas.addEventListener('pointerup', e => { if (e.pointerId !== activePointer) return; activePointer = null; const p = toDesign(e); game.scene?.input('up', p.x, p.y); });
canvas.addEventListener('pointercancel', e => { if (e.pointerId === activePointer) endPointer(); });
canvas.addEventListener('lostpointercapture', e => { if (e.pointerId === activePointer) endPointer(); });
window.addEventListener('resize', resize);

// PERF-2: pause everything while hidden; battles also open the pause menu so nothing is lost.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { endPointer(); game.sfx.suspend(); if (game.scene instanceof Battle && game.scene.state === 'play' && !game.scene.paused) game.scene.setPaused(true); }
  else { last = performance.now(); game.sfx.unlock(false); }   // no touch yet: only try to resume; the first touch rebuilds
});
// iOS interrupts audio without hiding the page (Control Center, Notification Center, calls, other apps' audio):
// mark it for a rebuild on blur/pagehide, try a resume on focus/pageshow; the next touch rebuilds if needed.
// On the web a blur is usually just a click outside the game (Poki page, another window) with the audio still running:
// rebuilding there restarted the music, so the web only marks a context that really stopped. The iOS app keeps the
// unconditional mark (its blur only comes from system interruptions, which can leave a "running" but silent context).
const NATIVE = location.protocol === 'capacitor:';
window.addEventListener('blur', () => { endPointer(); if (NATIVE || game.sfx.ctx?.state !== 'running') game.sfx.interrupted(); });
window.addEventListener('pagehide', () => game.sfx.interrupted());
window.addEventListener('focus', () => game.sfx.unlock(false));
window.addEventListener('pageshow', () => game.sfx.unlock(false));

let last = performance.now(), fpsN = 0, fpsT = 0, worst = 0, safeCheck = 0, lastSafe = '';
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;   // delta-based (PERF-6), clamped after stalls
  if (game.toastMsg) game.toastMsg.t -= dt;
  // ?perf measures the real (unclamped) frame interval, so long stalls are reported (Codex audit P2)
  if (PERF) { fpsN++; fpsT += raw; worst = Math.max(worst, raw); if (fpsT >= 2) { console.log(`[perf] fps ${(fpsN / fpsT).toFixed(1)} worst ${(worst * 1000).toFixed(1)}ms`); fpsN = fpsT = worst = 0; } }
  // WKWebView reports safe-area insets only after the first layout: re-check about once a second.
  if ((safeCheck += dt) > 1) { safeCheck = 0; const pt = getComputedStyle(safeProbe).paddingTop; if (pt !== lastSafe) { lastSafe = pt; resize(); } }
  if (!game.qaHold) game.scene?.update(dt);
  // a paused fight is a still picture: draw it once, then skip redraws until something changes (Codex audit P2)
  const still = game.scene && game.scene.paused && !(game.toastMsg && game.toastMsg.t > 0) && game.loadingLevel == null;
  if (still && game.stillDrawn === game.scene) return;
  game.stillDrawn = still ? game.scene : null;
  render();
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#120C26'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(game.scale, 0, 0, game.scale, game.ox, 0);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, game.DW, game.DH); ctx.clip();
  game.scene?.draw(ctx);
  if (game.loadingLevel != null && game.scene instanceof Battle) {   // retry / next on a slow network: show it is working
    const T = performance.now() / 1000; ctx.save(); ctx.lineWidth = 14; ctx.lineCap = 'round'; ctx.strokeStyle = '#FFE7A3';
    ctx.beginPath(); ctx.arc(game.DW / 2, game.DH * 0.45 - 400, 46, T * 6, T * 6 + 1.6); ctx.stroke(); ctx.restore();
  }
  if (game.toastMsg && game.toastMsg.t > 0) {
    const m = game.toastMsg; ctx.save(); ctx.globalAlpha = Math.min(1, m.t * 2);
    const cx = game.DW / 2; rr(ctx, cx - 420, game.DH * 0.5 - 60, 840, 120, 40); ctx.fillStyle = 'rgba(20,14,50,0.9)'; ctx.fill();
    text(ctx, m.text, cx, game.DH * 0.5, 44, { color: '#fff', maxW: 780 }); ctx.restore();
  }
  ctx.restore();
  if (AUDIO_DEBUG) {   // ?audiodebug: audio state on screen, for devices without a console
    const a = game.sfx, lines = [`ctx ${a.ctx ? a.ctx.state + ' ' + a.ctx.sampleRate : 'none'}`, `want ${a.want} cur ${a.cur && a.cur.name}`,
      `music ${a.mlog || '-'}`, `mbus ${a.mbus ? a.mbus.gain.value.toFixed(3) : '-'} on ${a.on}`, `sfx ${Object.keys(a.buf).length}`];
    ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(20, 300, 760, 40 + lines.length * 44);
    ctx.fillStyle = '#7CFF7C'; ctx.font = '34px monospace'; lines.forEach((l, i) => ctx.fillText(l, 36, 350 + i * 44));
  }
}

async function boot() {
  await platform.init();
  await setLang(detectLang(game.save.lang));
  setFontFor(getLang());
  document.title = t('title');
  META = await fetch('assets/sprites.json').then(r => r.json()).catch(() => ({}));
  const boot = document.getElementById('boot');
  let done = 0;
  await loadImages(IMAGES, () => { boot.textContent = `${Math.round((++done / IMAGES.length) * 100)}%`; });
  if (!game.img.tile_magic) game.img.tile_magic = magicTileFallback();
  // everything in IMAGES is needed by the map or every fight: retry what failed, and if it still fails, say so with
  // a tap-to-retry instead of opening a game that would break on its first frame
  for (let k = 0; k < 2 && IMAGES.some(n => !game.img[n]); k++) await loadImages(IMAGES.filter(n => !game.img[n]));
  if (IMAGES.some(n => !game.img[n])) { boot.textContent = t('load_failed'); boot.style.pointerEvents = 'auto'; boot.style.cursor = 'pointer'; boot.onclick = () => location.reload(); return; }
  boot.remove();
  platform.loaded();
  resize();
  game.showMap();
  requestAnimationFrame(t0 => { last = t0; frame(t0); });
  if (!DEV) return;
  window.__game = game;
  // QA: freeze the loop and advance the scene by fixed steps (deterministic screenshots of fast effects).
  game.qaStep = async (sec, step = 1 / 60) => {   // async: awaits between steps so promise-driven sequences advance
    game.qaHold = true;
    for (let t = 0; t < sec; t += step) { game.scene.update(step); for (let i = 0; i < 4; i++) await Promise.resolve(); }
  };
  // QA: render now and save a PNG to qa/<name>.png through the dev server (tools/serve.py).
  game.qaShot = name => { render(); return new Promise(res => canvas.toBlob(b => fetch('/qa-shot/' + name, { method: 'POST', body: b }).then(res), 'image/png')); };
}
boot();
