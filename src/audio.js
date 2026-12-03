// Sound: ElevenLabs-generated samples in assets/sfx (tools/gen_sfx.py) when present, otherwise the WebAudio synth below.
// PS-01 tiers (dB on the sfx bus): see docs/AUDIO.md. PS-02 key: F major pentatonic (F G A C D), one dry room.
// PS-10: frequent sounds get random pitch, a minimum gap and a voice cap.
// 2026-11-28 raised ~5 dB after the user heard no difference from the synth: samples were landing at the same -12 dBFS
const TIER_DB = { ui: -10, frequent: -7, action: -3, hero: 0, voice: -2 };
const g = db => Math.pow(10, db / 20);
// Load a bundled file as bytes. In the iOS app (Capacitor, capacitor:// scheme) a local fetch answers with status 0
// even though the body is there, so status 0 with data counts as success. Treating it as a failure silently left the
// app on the synth fallback with no music (found 2026-11-28 on the device).
const loadBytes = url => fetch(url).then(r => ((r.ok || r.status === 0) ? r.arrayBuffer() : null)).then(ab => (ab && ab.byteLength ? ab : null));
// music under the sfx (PS-01). Files are about -15 LUFS, so the bus lands near -20 LUFS: clearly audible on a phone
// speaker, still below clears and hits. Was -13 (about -28 LUFS): the user heard no music at all on the iPhone.
const MUSIC_DB = -5;
const PENTA = [349.23, 392.0, 440.0, 523.25, 587.33];
const note = i => PENTA[((i % 5) + 5) % 5] * Math.pow(2, Math.floor(i / 5));
const MIN_GAP = { zap: 0.035, line: 0.05, match: 0.03, pop: 0.015, swap: 0.04, absorb: 0.05, tick: 0.08 };
// PS-01 tier of each sampled sound
const SAMPLE_TIER = { elim_fire: 'frequent', elim_water: 'frequent', elim_wood: 'frequent', elim_earth: 'frequent', elim_heart: 'frequent', pop: 'frequent', swap: 'frequent', nope: 'frequent', absorb: 'frequent', splat: 'frequent', ui: 'ui',
  gather: 'action', charge: 'action', praise: 'action', cutin: 'action', heal: 'action', shield: 'action', warn: 'action',
  boss_throw: 'action', hurt: 'action', lose: 'action', bigpop: 'action', win: 'hero',
  line: 'action', bomb: 'hero', magic: 'action', zap: 'frequent', special: 'action',
  // Lumi's voice: cat sounds, no words (user 2026-11-28; PS-13): one voice at a time, see vocal()
  ...Object.fromEntries(['cheer1', 'cheer2', 'cheer3', 'cheer4', 'cheer5', 'charge', 'cast', 'hurt', 'win', 'lose'].map(k => ['cat_' + k, 'voice'])) };
const HIT = /^(elim_\w+|line|bomb|zap|pop|bigpop|hurt|splat|(fire|water|wood|earth)[123])$/;
export const SAMPLE_NAMES = [...Object.keys(SAMPLE_TIER), ...['fire', 'water', 'wood', 'earth'].flatMap(e => [1, 2, 3].map(t => e + t))];

export class Sfx {
  constructor() { this.ctx = null; this._on = true; this.last = {}; this.live = 0; this.buf = {}; this.raw = {}; this.mbuf = {}; this.want = null; this.cur = null; }
  get on() { return this._on; }
  set on(v) {
    this._on = v;
    // drop any pending duck recovery first, or it would raise the music again after muting (Codex audit P2)
    if (this.mbus) { const t = this.ctx.currentTime; this.mbus.gain.cancelScheduledValues(t); this.mbus.gain.setTargetAtTime(v ? g(MUSIC_DB) : 0, t, 0.08); }
  }

  // Music: one looping track at a time (assets/music, ElevenLabs Music), crossfaded, on its own bus that skips the
  // sfx compressor so it never pumps; ducked under big moments so the hits stay on top.
  music(name) {
    this.want = name;
    if (!this.ctx || (this.cur && this.cur.name === name)) return;
    if (this.cur) { const c = this.cur, t = this.ctx.currentTime; c.v.gain.setTargetAtTime(0, t, 0.25); c.src.stop(t + 1.5); this.cur = null; }
    if (!name) return;
    const start = b => {
      if (this.want !== name || (this.cur && this.cur.name === name)) return;
      const src = this.ctx.createBufferSource(), v = this.ctx.createGain(), t = this.ctx.currentTime;
      // skip the mp3 encoder delay/padding so the loop point is seamless
      src.buffer = b; src.loop = true; src.loopStart = 0.03; src.loopEnd = b.duration - 0.03;
      v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(1, t + 0.8);
      src.connect(v); v.connect(this.mbus); src.start(t, 0.03);
      this.cur = { name, src, v };
    };
    if (this.mbuf[name]) return start(this.mbuf[name]);
    this.mlog = `load ${name}`;
    loadBytes(`assets/music/${name}.mp3`)
      .then(ab => { this.mlog = ab ? `decode ${name} ${ab.byteLength}` : `empty ${name}`; return ab; })
      .then(ab => ab && this.ctx.decodeAudioData(ab, b => { this.mlog = `ok ${name} ${b.duration.toFixed(1)}s`; this.mbuf[name] = b; start(b); },
        e => { this.mlog = `decode fail ${name} ${e && e.message}`; }))
      .catch(e => { this.mlog = `error ${name} ${e && e.message}`; });
  }
  duck(db = -8, hold = 0.5) {
    if (!this.mbus || !this._on) return;
    const t = this.ctx.currentTime, gn = this.mbus.gain;
    gn.cancelScheduledValues(t); gn.setTargetAtTime(g(MUSIC_DB + db), t, 0.02); gn.setTargetAtTime(g(MUSIC_DB), t + hold, 0.25);
  }

  // Fetch sample files early; decode once the context exists. Missing files simply keep the synth.
  preload(names) {
    for (const n of names) loadBytes(`assets/sfx/${n}.mp3`).then(ab => { if (ab) { this.raw[n] = ab; this._decode(n); } }).catch(() => {});
  }
  _decode(n) {
    if (!this.ctx || !this.raw[n]) return;
    const ab = this.raw[n]; delete this.raw[n];
    this.ctx.decodeAudioData(ab, b => {
      // trim leading silence (PS-03: attack within ~6 ms of the trigger) and peak-normalise
      const d = b.getChannelData(0); let start = 0, peak = 0, pk = 0;
      while (start < d.length && Math.abs(d[start]) < 0.02) start++;
      for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c); for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) { peak = v; pk = i; } } }
      // impact sounds: start just before the loudest moment so it lands on the hit frame (generated files often have a pre-whoosh)
      if (HIT.test(n)) start = Math.max(start, pk - Math.round(0.015 * b.sampleRate));
      this.buf[n] = { b, off: Math.max(0, start - 64) / b.sampleRate, norm: peak > 0 ? 0.9 / peak : 1 };
    }, () => {});
  }
  // Lumi speaks with one voice: a new vocal cuts the previous one short (a quick fade) instead of stacking.
  vocal(name, o = {}) {
    if (!this.on || !this.ctx || this.ctx.state !== 'running' || !this.buf[name]) return;
    const now = this.ctx.currentTime;
    if (!o.force && this.lastVocal && now - this.lastVocal < (o.gap ?? 0.9)) return;   // PS-13: never over-repeated
    if (this.voice) { try { this.voice.v.gain.setTargetAtTime(0, now, 0.03); this.voice.src.stop(now + 0.12); } catch (_) {} }
    const src = this._sample(name, 'voice', o.rate || 1, o.gain || 1, true);
    if (src) { this.voice = src; this.lastVocal = now; }
  }
  _sample(n, tier, rate = 1, gainMul = 1, handle = false) {
    const s = this.buf[n]; if (!s) return false;
    const src = this.ctx.createBufferSource(), v = this.ctx.createGain();
    src.buffer = s.b; src.playbackRate.value = rate;
    v.gain.value = g(TIER_DB[tier]) * s.norm * gainMul;
    src.connect(v); v.connect(this.comp); src.start(0, s.off);
    const c = this.ctx; this.live++; src.onended = () => { if (c === this.ctx) this.live--; };   // a rebuild reset the count
    return handle ? { src, v } : true;
  }

  // gesture: called from a touch. After the app has been in the background, iOS WebKit often leaves the old
  // AudioContext unable to resume (or "running" but silent), so all sound and music died after re-entering the app
  // (user report 2026-11-28). The fix: on the first touch after coming back, build a fresh context. Decoded
  // AudioBuffers are not tied to a context, so every sound and track is reused as is; the music restarts.
  // Pulling down Control Center / Notification Center interrupts iOS audio too, without any visibilitychange,
  // so a touch also rebuilds whenever the context is not running (but not twice within one touch: one touch
  // reaches unlock() from both the canvas and the scene, and a fresh context needs a moment to start).
  unlock(gesture = true) {
    const fresh = this.builtAt && performance.now() - this.builtAt < 1000;
    if (!this.ctx || (gesture && !fresh && (this.stale || this.ctx.state !== 'running'))) this._build();
    if (this.ctx && this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => {});
  }
  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (this.ctx) { try { this.ctx.close(); } catch (_) { /* already closed */ } }
    this.stale = false; this.cur = null; this.voice = null; this.live = 0; this.last = {}; this.lastVocal = 0;
    const ctx = this.ctx = new AC();
    this.builtAt = performance.now();
    // any state change we did not ask for ("interrupted" is WebKit's own state) marks the context for a rebuild
    ctx.onstatechange = () => { if (ctx === this.ctx && ctx.state !== 'running' && !this.suspending) this.stale = true; };
    this.comp = this.ctx.createDynamicsCompressor();
    this.comp.threshold.value = -10; this.comp.ratio.value = 8; this.comp.knee.value = 6;
    this.comp.attack.value = 0.002; this.comp.release.value = 0.15;
    this.out = this.ctx.createGain(); this.out.gain.value = 1.0;
    this.comp.connect(this.out); this.out.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.mbus = this.ctx.createGain(); this.mbus.gain.value = this._on ? g(MUSIC_DB) : 0; this.mbus.connect(this.ctx.destination);
    for (const n of Object.keys(this.raw)) this._decode(n);
    if (this.want) this.music(this.want);
  }
  // Poki ad break: everything silent, then back to the player's own setting
  adMute(on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(on ? 0 : 1, t, 0.03);
    this.mbus.gain.cancelScheduledValues(t); this.mbus.gain.setTargetAtTime(on || !this._on ? 0 : g(MUSIC_DB), t, 0.03);
  }
  // going to the background: pause, and remember to rebuild on the next touch
  suspend() {
    if (!this.ctx) return;
    this.stale = true;
    if (this.ctx.state === 'running') { this.suspending = true; this.ctx.suspend().catch(() => {}).finally(() => { this.suspending = false; }); }
  }
  // the page lost focus (Control Center, Notification Center, a call...) without being hidden
  interrupted() { if (this.ctx) this.stale = true; }

  _ok(name) {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return false;
    const now = this.ctx.currentTime, gap = MIN_GAP[name] || 0;
    if (gap && this.last[name] && now - this.last[name] < gap) return false;
    if (this.live > 12) return false;   // headroom: one 'match' starts several voices at once (cap stays about 16)
    this.last[name] = now; return true;
  }
  _env(tier, a, peak, dur, t0) {
    const v = this.ctx.createGain(), t = t0 ?? this.ctx.currentTime;
    v.gain.setValueAtTime(0.0001, t);
    v.gain.linearRampToValueAtTime(g(TIER_DB[tier]) * peak, t + a);
    v.gain.exponentialRampToValueAtTime(0.0001, t + a + dur);
    v.connect(this.comp);
    const c = this.ctx; this.live++; setTimeout(() => { if (c === this.ctx) this.live--; }, (a + dur) * 1000 + 50);
    return v;
  }
  _osc(type, f0, f1, tier, a, peak, dur, delay = 0) {
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + a + dur);
    o.connect(this._env(tier, a, peak, dur, t)); o.start(t); o.stop(t + a + dur + 0.05);
  }
  // wooden mallet note: fundamental + inharmonic partial, short decay (PS-02 pentatonic pitches)
  _marimba(f, peak, delay = 0) {
    this._osc('sine', f, null, 'frequent', 0.002, peak, 0.32, delay);
    this._osc('sine', f * 3.93, null, 'frequent', 0.001, peak * 0.3, 0.05, delay);
    this._osc('triangle', f * 2, null, 'frequent', 0.002, peak * 0.22, 0.1, delay);
  }
  _thump(f0, f1, tier, dur, peak) { this._osc('sine', f0, f1, tier, 0.003, peak, dur); }
  _noise(tier, a, peak, dur, filt, f0, f1, q = 1, delay = 0) {
    const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    s.buffer = this.noise; s.loop = true; f.type = filt; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + a + dur);
    s.connect(f); f.connect(this._env(tier, a, peak, dur, t));
    s.start(t, Math.random()); s.stop(t + a + dur + 0.05);
  }

  play(name, o = {}) {
    if (!this._ok(name)) return;
    const j = 1 + (Math.random() - 0.5) * 0.06;     // PS-10 pitch spread
    // sampled version first
    const el = ['fire', 'water', 'wood', 'earth'].includes(name) ? name + (o.tier || 1) : null;
    if (el && this._sample(el, o.tier === 3 ? 'hero' : 'action', j)) {
      // the generated impacts are mostly mid/high; a sub thump on the hit frame gives the weight
      const T = o.tier || 1; this._thump(110 - T * 10, 38, T === 3 ? 'hero' : 'action', 0.18 + T * 0.1, 0.55 + T * 0.15); return;
    }
    if (name === 'match') {   // one hit per matched group: the element's own clear sound + a note climbing with the cascade
      const step = Math.min((o.chain || 1) - 1, 7), big = (o.n || 3) >= 4;
      this._sample('elim_' + o.el, 'frequent', Math.pow(2, Math.min(step, 4) / 12) * j, big ? 1.3 : 1.1);
      this._marimba(note(5 + step), big ? 1 : 0.8);
      if (step >= 1) this._marimba(note(7 + step), 0.45, 0.025);
      this._thump(170, 70, 'frequent', 0.1, big ? 0.8 : 0.55);
      return;
    }
    if (name === 'pop' && this.buf.pop) {           // pitch climbs along the match and the cascade (pentatonic steps)
      const k = o.k || 0, step = [0, 2, 4, 7, 9][k % 5] + 12 * Math.floor(k / 5) + 2 * ((o.chain || 1) - 1);
      this._sample('pop', 'frequent', Math.pow(2, Math.min(step, 12) / 12) * j, o.big ? 1.3 : 1);
      // the sample is an 80 ms 8 kHz click; a tuned body under it makes each tile a "note"
      const f = note(4 + Math.min(step, 12) * 5 / 12 | 0) * j;
      this._osc('sine', f * 1.6, f, 'frequent', 0.002, 0.55, 0.13);
      if (k === 0) this._thump(150, 60, 'frequent', 0.12, 0.5);
      return;
    }
    if (name === 'praise' && this._sample('praise', 'action', Math.pow(2, ((o.level || 1) - 1) * 2 / 12))) return;
    if (SAMPLE_TIER[name] && name !== 'pop' && name !== 'praise' && this._sample(name, SAMPLE_TIER[name], name === 'swap' || name === 'absorb' ? j : 1, name === 'bigpop' && o.tier === 3 ? 1.4 : 1)) {
      if (name === 'bigpop') this._thump(130, 32, o.tier === 3 ? 'hero' : 'action', 0.45 + (o.tier || 2) * 0.08, 1);
      if (name === 'hurt' || name === 'splat') this._thump(140, 55, 'action', 0.16, 0.6);
      return;
    }
    switch (name) {
      case 'ui': this._osc('triangle', 880, 660, 'ui', 0.003, 1, 0.08); break;
      case 'swap': this._osc('triangle', 700 * j, 980 * j, 'frequent', 0.003, 0.8, 0.07); break;
      case 'nope':   // invalid swap: falls and gets darker (PS-02)
        this._osc('square', 260, 180, 'frequent', 0.004, 0.35, 0.12);
        this._osc('square', 200, 140, 'frequent', 0.004, 0.35, 0.14, 0.09); break;
      case 'pop': {   // rises with the cascade step
        const f = note(4 + (o.chain || 0) + (o.k || 0)) * j;
        this._osc('sine', f * 1.5, f, 'frequent', 0.002, 1.2, 0.14);         // pitch drop gives the "pop" body
        this._osc('triangle', f * 2, null, 'frequent', 0.002, 0.5, 0.08);
        this._noise('frequent', 0.001, o.big ? 0.7 : 0.45, 0.05, 'highpass', 4000, 2500, 0.7); break;   // click transient
      }
      case 'gather': this._noise('action', 0.12 + (o.tier - 2) * 0.06, 0.6, 0.05, 'bandpass', 500, 3000, 2); this._osc('sine', note(3), note(8), 'action', 0.1, 0.4, 0.06); break;
      case 'bigpop': {   // 4/5 match burst: bass thump + bright crack + chord
        const T = o.tier || 2, tier = T === 3 ? 'hero' : 'action';
        this._osc('sine', 150, 45, tier, 0.003, 1, 0.35 + T * 0.08);
        this._noise(tier, 0.002, 0.9, 0.25, 'highpass', 3000, 1200, 0.7);
        [5, 7, 9].forEach((k, i) => this._osc('triangle', note(k + T), null, tier, 0.005, 0.45, 0.5, i * 0.03)); break;
      }
      case 'praise': { const L = o.level || 1; [0, 2, 4].forEach((k, i) => this._osc('triangle', note(6 + L + k), null, 'action', 0.006, 0.6, 0.4, i * 0.06)); break; }
      case 'charge': this._osc('sawtooth', note(3), note(10), 'action', 0.02, 0.25, 0.3); this._noise('action', 0.03, 0.5, 0.3, 'bandpass', 1200, 5000, 3); break;
      case 'cutin': this._noise(o.tier === 3 ? 'hero' : 'action', 0.04, 0.8, 0.35, 'bandpass', 300, 3000, 1.2); [0, 4].forEach((k, i) => this._osc('square', note(5 + k), null, 'action', 0.005, 0.25, 0.25, 0.05 + i * 0.05)); break;
      case 'absorb': this._osc('sine', note(10) * j, note(12) * j, 'frequent', 0.005, 0.5, 0.12); break;
      case 'cast': this._noise('action', 0.06, 0.5, 0.25, 'bandpass', 600, 2400, 2); this._osc('sine', note(5), note(9), 'action', 0.02, 0.35, 0.25); break;
      case 'fire': {   // o.tier 1..3
        const T = o.tier || 1;
        this._noise(T === 3 ? 'hero' : 'action', 0.004, 1, 0.25 + T * 0.18, 'lowpass', 3000, 200, 0.8);
        this._osc('sine', 120 - T * 15, 40, T === 3 ? 'hero' : 'action', 0.003, 1, 0.2 + T * 0.15); break;
      }
      case 'fire_whoosh': this._noise('action', 0.08, 0.6, 0.25, 'bandpass', 400, 1800, 1.5); break;
      case 'water': {
        const T = o.tier || 1;
        this._noise(T === 3 ? 'hero' : 'action', 0.004, 1, 0.2 + T * 0.2, 'highpass', 1800, 600, 0.7);
        for (let i = 0; i < 2 + T; i++) this._osc('sine', 500 + Math.random() * 500, 1200, 'action', 0.002, 0.3, 0.06, 0.04 * i); break;
      }
      case 'water_rush': this._noise('action', 0.15, 0.7, 0.6, 'bandpass', 500, 1500, 0.8); break;
      case 'wood': {
        const T = o.tier || 1;
        this._osc('sawtooth', note(T + 1), note(T + 1) * 0.98, 'action', 0.003, 0.35, 0.18);
        this._noise(T === 3 ? 'hero' : 'action', 0.01, 0.8, 0.15 + T * 0.15, 'bandpass', 2500, 900, 1.2);
        if (T > 1) this._osc('sine', 110, 50, T === 3 ? 'hero' : 'action', 0.004, 0.9, 0.3); break;
      }
      case 'leaf': this._noise('frequent', 0.01, 0.6, 0.1, 'bandpass', 4000, 2500, 3); break;
      case 'earth': {
        const T = o.tier || 1;
        this._osc('sine', 90, 35, T === 3 ? 'hero' : 'action', 0.003, 1, 0.25 + T * 0.12);
        this._noise(T === 3 ? 'hero' : 'action', 0.003, 0.9, 0.12 + T * 0.18, 'lowpass', 1600, 150, 0.7); break;
      }
      case 'rumble': this._noise('action', 0.2, 0.7, 0.5, 'lowpass', 300, 80, 0.7); break;
      case 'heal': [0, 2, 4].forEach((k, i) => this._osc('sine', note(5 + k), null, 'action', 0.01, 0.6, 0.35, i * 0.07)); break;
      case 'shield': this._osc('triangle', note(7), note(10), 'action', 0.02, 0.5, 0.4); break;
      case 'warn': [0, 0.16].forEach(d => this._osc('triangle', 330, 520, 'action', 0.01, 0.5, 0.12, d)); break;
      case 'boss_throw': this._noise('action', 0.05, 0.6, 0.2, 'bandpass', 300, 900, 1); break;
      case 'hurt': this._osc('sine', 160, 60, 'action', 0.003, 1, 0.25); this._noise('action', 0.003, 0.7, 0.18, 'lowpass', 1200, 200); break;
      case 'splat': this._noise('frequent', 0.003, 0.7, 0.12, 'lowpass', 900, 200, 1); break;
      case 'win':   // PS-04 celebration: rising arpeggio then a held chord, all in F major
        [0, 2, 4, 5, 7].forEach((k, i) => this._osc('triangle', note(5 + k), null, 'hero', 0.01, 0.7, 0.3, i * 0.09));
        [5, 7, 9].forEach(k => this._osc('sine', note(k), null, 'hero', 0.05, 0.5, 1.4, 0.5)); break;
      case 'lose': [4, 2, 0].forEach((k, i) => this._osc('triangle', note(k), note(k) * 0.97, 'action', 0.02, 0.6, 0.45, i * 0.22)); break;
      case 'star': this._osc('sine', note(8 + (o.k || 0) * 2), null, 'action', 0.005, 0.8, 0.35); break;
    }
  }
}
