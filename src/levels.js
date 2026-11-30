// 100 levels (user 2026-11-28: "做个100关，不要一关比一关难，boss偶尔攻击高、偶尔血高一点，不用太复杂，美术不用省").
// Flat difficulty: every level uses the same base numbers; some levels carry one trait: 'tough' (more HP), 'fierce'
// (harder hits) or 'elite' (every 10th). Every level has its own boss; neighbours never share an element.
// The order itself is a fixed list in src/level_list.js.

// 100 bosses, one per level, never repeated (user 2026-11-28). Generated list: src/bosses.js.
import { BOSSES } from './bosses.js';
export { BOSSES };
const HAZARD = { fire: 'lava', wood: 'vines', water: 'bubble', earth: 'rock' };

// Base numbers (assistant decision, tunable): one fight is about the length of the old level 2.
const BASE = { hp: 1100, period: 8.0, dmg: 12 };
// elite (user 2026-11-28): every 10th level is a little harder, and the boss wears a glowing aura so players can tell
export const TRAITS = { tough: { hp: 1.35 }, fierce: { dmg: 1.35 }, elite: { hp: 1.3, dmg: 1.2 } };
export const LEVEL_COUNT = 100;

import { LEVEL_LIST } from './level_list.js';

function build() {
  return LEVEL_LIST.map(([boss, trait], i) => {
    const B = BOSSES[boss], T = TRAITS[trait] || {};
    const hp = i === 0 ? 900 : Math.round(BASE.hp * (T.hp || 1) / 50) * 50;
    const dmg = Math.round(BASE.dmg * (T.dmg || 1));
    const hz = HAZARD[B.el];
    return { boss, el: B.el, bg: B.bg, hp, period: BASE.period, dmg, hz, hzN: hz === 'bubble' ? 3 : 2, trait };
  });
}

export const LEVELS = build();
