// Match-3 board logic (no drawing). Tiles carry their own visual state (x, y, s, a) for the renderer.
export const TYPES = ['fire', 'water', 'wood', 'earth', 'heart'];
const WEIGHT = [1, 1, 1, 1, 0.75];          // hearts a little rarer: they heal, they do not attack
let uid = 1;

// sp: special piece - 'row' | 'col' | 'bomb' (on an element gem) or t === 'magic' (colourless 5-in-a-row piece)
export function makeTile(t) { return { t, id: uid++, x: 0, y: 0, s: 1, a: 1, rot: 0, hz: null, sp: null }; }
// magic never matches by colour; a rock (earth bosses) hides its gem completely, so that cell is a pure blocker
const kind = tl => (tl && tl.t !== 'magic' && !(tl.hz && tl.hz.k === 'rock') ? tl.t : null);

function randType() {
  let r = Math.random() * WEIGHT.reduce((a, b) => a + b, 0);
  for (let i = 0; i < TYPES.length; i++) { r -= WEIGHT[i]; if (r <= 0) return TYPES[i]; }
  return TYPES[0];
}

export class Board {
  constructor(n = 7) { this.n = n; this.g = []; }
  get(r, c) { return r >= 0 && c >= 0 && r < this.n && c < this.n ? this.g[r][c] : null; }
  set(r, c, t) { this.g[r][c] = t; }

  // New board with no ready-made matches and at least one move.
  fill() {
    for (let tries = 0; tries < 100; tries++) {
      this.g = [];
      for (let r = 0; r < this.n; r++) {
        this.g.push([]);
        for (let c = 0; c < this.n; c++) {
          let t;
          do t = randType();
          while ((c >= 2 && this.g[r][c - 1].t === t && this.g[r][c - 2].t === t) ||
                 (r >= 2 && this.g[r - 1][c].t === t && this.g[r - 2][c].t === t));
          this.g[r].push(makeTile(t));
        }
      }
      if (this.findMove()) return;
    }
  }

  swap(a, b) { const t = this.g[a.r][a.c]; this.g[a.r][a.c] = this.g[b.r][b.c]; this.g[b.r][b.c] = t; }

  // Runs of 3+ in rows and columns; runs of the same type that share a cell merge into one group
  // (L and T shapes count as one bigger match). tier: 3 -> 1, 4 -> 2, 5+ -> 3.
  findGroups() {
    const n = this.n, runs = [];
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        const t = kind(this.g[r][c]); let e = c + 1;
        while (e < n && t && kind(this.g[r][e]) === t) e++;
        if (t && e - c >= 3) runs.push({ t, cells: Array.from({ length: e - c }, (_, i) => ({ r, c: c + i })) });
        c = e;
      }
    }
    for (let c = 0; c < n; c++) {
      let r = 0;
      while (r < n) {
        const t = kind(this.g[r][c]); let e = r + 1;
        while (e < n && t && kind(this.g[e][c]) === t) e++;
        if (t && e - r >= 3) runs.push({ t, cells: Array.from({ length: e - r }, (_, i) => ({ r: r + i, c })) });
        r = e;
      }
    }
    const owner = new Map(), groups = [];
    for (const run of runs) {
      let g = null;
      for (const cell of run.cells) { const o = owner.get(cell.r * n + cell.c); if (o && !o.dead) { g = o; break; } }
      if (!g) { g = { t: run.t, keys: new Set() }; groups.push(g); }
      for (const cell of run.cells) {
        const k = cell.r * n + cell.c, o = owner.get(k);
        if (o && o !== g && !o.dead) { for (const kk of o.keys) { g.keys.add(kk); owner.set(kk, g); } o.dead = true; }
        g.keys.add(k); owner.set(k, g);
      }
    }
    return groups.filter(g => !g.dead).map(g => {
      const cells = [...g.keys].map(k => ({ r: (k / n) | 0, c: k % n }));
      return { t: g.t, cells, tier: cells.length >= 5 ? 3 : cells.length === 4 ? 2 : 1 };
    });
  }

  movable(p) { const t = this.get(p.r, p.c); return t && !t.hz; }

  wouldMatch(a, b) {
    this.swap(a, b);
    const ok = this.findGroups().length > 0;
    this.swap(a, b);
    return ok;
  }

  // Swaps that are always legal: a magic piece with anything, or two special pieces.
  isCombo(a, b) {
    const x = this.get(a.r, a.c), y = this.get(b.r, b.c);
    return !!x && !!y && (x.t === 'magic' || y.t === 'magic' || (!!x.sp && !!y.sp));
  }

  isMove(a, b) { return this.movable(a) && this.movable(b) && (this.isCombo(a, b) || this.wouldMatch(a, b)); }

  // all cells that take part in some legal move, and how many moves there are (stops counting at `cap`)
  moveCells(cap = 99) {
    const cells = new Set(); let n = 0;
    for (let r = 0; r < this.n && n < cap; r++) for (let c = 0; c < this.n && n < cap; c++)
      for (const b of [{ r, c: c + 1 }, { r: r + 1, c }]) if (this.get(b.r, b.c) && this.isMove({ r, c }, b)) { n++; cells.add(r * this.n + c); cells.add(b.r * this.n + b.c); }
    return { cells, n };
  }

  findMove() {
    for (let r = 0; r < this.n; r++) for (let c = 0; c < this.n; c++) {
      const a = { r, c };
      if (!this.movable(a)) continue;
      for (const b of [{ r, c: c + 1 }, { r: r + 1, c }]) {
        if (this.movable(b) && (this.isCombo(a, b) || this.wouldMatch(a, b))) return [a, b];
      }
    }
    return null;
  }

  // First legal move whose result passes test(groups, tiles): groups are the matches it makes (each with the tiles in
  // them), tiles the two pieces swapped. Combo swaps are tested with no groups. Used by the tutorial hints.
  findMoveWhere(test) {
    for (let r = 0; r < this.n; r++) for (let c = 0; c < this.n; c++) {
      const a = { r, c };
      if (!this.movable(a)) continue;
      for (const b of [{ r, c: c + 1 }, { r: r + 1, c }]) {
        if (!this.movable(b)) continue;
        const tiles = [this.get(a.r, a.c), this.get(b.r, b.c)];
        if (this.isCombo(a, b)) { if (test([], tiles)) return [a, b]; continue; }
        this.swap(a, b);
        const gs = this.findGroups().map(g => ({ ...g, tiles: g.cells.map(p => this.get(p.r, p.c)) }));
        this.swap(a, b);
        if (gs.length && test(gs, tiles)) return [a, b];
      }
    }
    return null;
  }

  // Shuffle the free tiles (hazard tiles stay put) until there is a move and no ready match.
  shuffle() {
    const free = [];
    for (let r = 0; r < this.n; r++) for (let c = 0; c < this.n; c++) if (this.movable({ r, c })) free.push({ r, c });
    for (let tries = 0; tries < 60; tries++) {
      const tiles = free.map(p => this.g[p.r][p.c]);
      for (let i = tiles.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [tiles[i], tiles[j]] = [tiles[j], tiles[i]]; }
      free.forEach((p, i) => { this.g[p.r][p.c] = tiles[i]; });
      if (!this.findGroups().length && this.findMove()) return true;
    }
    for (const p of free) this.g[p.r][p.c] = makeTile(randType());
    return this.findGroups().length === 0 && !!this.findMove();
  }

  // Remove cells, drop tiles down, spawn new ones above. Returns [{tile, fromRow, toRow, c}] for animation.
  collapse(removed) {
    for (const p of removed) this.g[p.r][p.c] = null;
    const moves = [];
    for (let c = 0; c < this.n; c++) {
      let write = this.n - 1;
      for (let r = this.n - 1; r >= 0; r--) {
        const t = this.g[r][c];
        if (!t) continue;
        if (r !== write) { this.g[write][c] = t; this.g[r][c] = null; moves.push({ tile: t, fromRow: r, toRow: write, c }); }
        write--;
      }
      let spawn = -1;
      for (let r = write; r >= 0; r--) {
        const t = makeTile(randType());
        this.g[r][c] = t;
        moves.push({ tile: t, fromRow: spawn--, toRow: r, c, fresh: true });
      }
    }
    return moves;
  }
}

export { randType };
