// UI drawing in the game's material family: indigo stone + gold trim (docs/ART_DIRECTION.md).
import { FONT, INK } from './fx.js';

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export function text(ctx, s, x, y, size, o = {}) {
  ctx.save();
  ctx.font = `${o.weight || 900} ${size}px ${FONT}`;
  ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
  if (o.maxW) { const w = ctx.measureText(s).width; if (w > o.maxW) { ctx.translate(x, y); ctx.scale(o.maxW / w, 1); ctx.translate(-x, -y); } }
  if (o.stroke !== false) { ctx.lineJoin = 'round'; ctx.lineWidth = size * (o.strokeW || 0.22); ctx.strokeStyle = o.stroke || INK; ctx.strokeText(s, x, y); }
  ctx.fillStyle = o.color || '#fff'; ctx.fillText(s, x, y);
  ctx.restore();
}

// Stone panel with gold trim.
export function panel(ctx, x, y, w, h, r = 36, o = {}) {
  ctx.save();
  ctx.shadowColor = 'rgba(10,6,30,0.55)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
  rr(ctx, x, y, w, h, r);
  const gr = ctx.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, o.top || '#3E3270'); gr.addColorStop(1, o.bottom || '#231A4A');
  ctx.fillStyle = gr; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = o.border || 8; ctx.strokeStyle = o.gold || '#E9B949'; ctx.stroke();
  rr(ctx, x + 10, y + 10, w - 20, h - 20, Math.max(4, r - 10));
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,236,170,0.35)'; ctx.stroke();
  ctx.restore();
}

// Button: {x, y, w, h, label?, icon?, primary?, press} ; press is animated by the caller (0..1).
export function button(ctx, b) {
  const s = 1 - 0.06 * (b.press || 0);
  ctx.save();
  ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.scale(s, s); ctx.translate(-b.w / 2, -b.h / 2);
  const r = Math.min(b.h / 2, 44);
  ctx.shadowColor = 'rgba(10,6,30,0.5)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 8;
  rr(ctx, 0, 0, b.w, b.h, r);
  const gr = ctx.createLinearGradient(0, 0, 0, b.h);
  if (b.primary) { gr.addColorStop(0, '#FFD66B'); gr.addColorStop(1, '#F29A2E'); }
  else { gr.addColorStop(0, '#5A4A9A'); gr.addColorStop(1, '#2E2460'); }
  ctx.fillStyle = gr; ctx.fill(); ctx.shadowColor = 'transparent';
  ctx.lineWidth = 6; ctx.strokeStyle = b.primary ? '#FFF1B8' : '#E9B949'; ctx.stroke();
  rr(ctx, 10, 8, b.w - 20, b.h * 0.42, r * 0.7); ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
  if (b.icon) icon(ctx, b.icon, b.w / 2, b.h / 2, b.h * 0.42, b.primary ? INK : '#fff');
  if (b.label) text(ctx, b.label, b.w / 2, b.h / 2 + 2, b.h * 0.4, { color: b.primary ? INK : '#fff', stroke: b.primary ? '#FFF1B8' : INK, strokeW: 0.16, maxW: b.w - 40 });
  ctx.restore();
}

export const hit = (b, x, y) => b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

export function icon(ctx, kind, x, y, s, color = '#fff') {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  switch (kind) {
    case 'pause': rr(ctx, -s * 0.42, -s * 0.5, s * 0.3, s, s * 0.1); ctx.fill(); rr(ctx, s * 0.12, -s * 0.5, s * 0.3, s, s * 0.1); ctx.fill(); break;
    case 'play': ctx.beginPath(); ctx.moveTo(-s * 0.35, -s * 0.5); ctx.lineTo(s * 0.5, 0); ctx.lineTo(-s * 0.35, s * 0.5); ctx.closePath(); ctx.fill(); break;
    case 'retry':
      ctx.lineWidth = s * 0.2; ctx.beginPath(); ctx.arc(0, 0, s * 0.42, -Math.PI * 0.3, Math.PI * 1.35); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.5, -s * 0.62); ctx.lineTo(s * 0.5, -s * 0.12); ctx.lineTo(s * 0.02, -s * 0.2); ctx.closePath(); ctx.fill(); break;
    case 'map':
      ctx.lineWidth = s * 0.16; ctx.beginPath();
      ctx.moveTo(-s * 0.5, -s * 0.35); ctx.lineTo(-s * 0.17, -s * 0.5); ctx.lineTo(s * 0.17, -s * 0.35); ctx.lineTo(s * 0.5, -s * 0.5);
      ctx.lineTo(s * 0.5, s * 0.35); ctx.lineTo(s * 0.17, s * 0.5); ctx.lineTo(-s * 0.17, s * 0.35); ctx.lineTo(-s * 0.5, s * 0.5); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.17, -s * 0.5); ctx.lineTo(-s * 0.17, s * 0.35); ctx.moveTo(s * 0.17, -s * 0.35); ctx.lineTo(s * 0.17, s * 0.5); ctx.stroke(); break;
    case 'sound': case 'mute':
      ctx.beginPath(); ctx.moveTo(-s * 0.5, -s * 0.18); ctx.lineTo(-s * 0.22, -s * 0.18); ctx.lineTo(s * 0.08, -s * 0.48); ctx.lineTo(s * 0.08, s * 0.48);
      ctx.lineTo(-s * 0.22, s * 0.18); ctx.lineTo(-s * 0.5, s * 0.18); ctx.closePath(); ctx.fill(); ctx.lineWidth = s * 0.12;
      if (kind === 'sound') { ctx.beginPath(); ctx.arc(s * 0.1, 0, s * 0.26, -0.8, 0.8); ctx.stroke(); ctx.beginPath(); ctx.arc(s * 0.1, 0, s * 0.46, -0.8, 0.8); ctx.stroke(); }
      else { ctx.beginPath(); ctx.moveTo(s * 0.22, -s * 0.2); ctx.lineTo(s * 0.55, s * 0.2); ctx.moveTo(s * 0.55, -s * 0.2); ctx.lineTo(s * 0.22, s * 0.2); ctx.stroke(); }
      break;
    case 'lock':
      ctx.lineWidth = s * 0.14; ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.26, Math.PI, 0); ctx.stroke();
      rr(ctx, -s * 0.4, -s * 0.12, s * 0.8, s * 0.6, s * 0.12); ctx.fill(); break;
    case 'up': case 'down':
      if (kind === 'down') ctx.scale(1, -1);
      ctx.beginPath(); ctx.moveTo(0, -s * 0.5); ctx.lineTo(s * 0.45, 0); ctx.lineTo(s * 0.16, 0); ctx.lineTo(s * 0.16, s * 0.5);
      ctx.lineTo(-s * 0.16, s * 0.5); ctx.lineTo(-s * 0.16, 0); ctx.lineTo(-s * 0.45, 0); ctx.closePath(); ctx.fill();
      ctx.lineWidth = s * 0.08; ctx.strokeStyle = INK; ctx.stroke(); break;
    // level traits (100 levels): no words, one glance
    case 'tough':     // more HP: a gold shield with a bright cross
      ctx.beginPath(); ctx.moveTo(0, -s * 0.5); ctx.quadraticCurveTo(s * 0.32, -s * 0.36, s * 0.46, -s * 0.38); ctx.quadraticCurveTo(s * 0.48, s * 0.18, 0, s * 0.52);
      ctx.quadraticCurveTo(-s * 0.48, s * 0.18, -s * 0.46, -s * 0.38); ctx.quadraticCurveTo(-s * 0.32, -s * 0.36, 0, -s * 0.5); ctx.closePath();
      ctx.fillStyle = '#F5C451'; ctx.fill(); ctx.lineWidth = s * 0.09; ctx.strokeStyle = INK; ctx.stroke();
      ctx.fillStyle = '#FFFFFF'; rr(ctx, -s * 0.07, -s * 0.24, s * 0.14, s * 0.48, s * 0.05); ctx.fill(); rr(ctx, -s * 0.22, -s * 0.07, s * 0.44, s * 0.14, s * 0.05); ctx.fill(); break;
    case 'help': {    // tutorial: a question mark
      ctx.font = `900 ${Math.round(s * 1.3)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, s * 0.04); break;
    }
    case 'globe':     // language
      ctx.lineWidth = s * 0.1; ctx.beginPath(); ctx.arc(0, 0, s * 0.46, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, s * 0.2, s * 0.46, 0, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.46, 0); ctx.lineTo(s * 0.46, 0); ctx.moveTo(-s * 0.4, -s * 0.22); ctx.lineTo(s * 0.4, -s * 0.22);
      ctx.moveTo(-s * 0.4, s * 0.22); ctx.lineTo(s * 0.4, s * 0.22); ctx.stroke(); break;
    case 'elite': {   // every 10th level: a gold crown with a red gem
      ctx.beginPath(); ctx.moveTo(-s * 0.48, s * 0.32); ctx.lineTo(-s * 0.5, -s * 0.28); ctx.lineTo(-s * 0.22, -s * 0.02); ctx.lineTo(0, -s * 0.46);
      ctx.lineTo(s * 0.22, -s * 0.02); ctx.lineTo(s * 0.5, -s * 0.28); ctx.lineTo(s * 0.48, s * 0.32); ctx.closePath();
      ctx.fillStyle = '#F5C451'; ctx.fill(); ctx.lineWidth = s * 0.09; ctx.strokeStyle = INK; ctx.stroke();
      ctx.fillStyle = '#E0453A'; ctx.beginPath(); ctx.arc(0, s * 0.1, s * 0.11, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; for (const k of [-1, 0, 1]) { ctx.beginPath(); ctx.arc(k * s * 0.5 * (k ? 1 : 0), k ? -s * 0.28 : -s * 0.46, s * 0.07, 0, 6.283); ctx.fill(); }
      break;
    }
    case 'fierce':    // harder hits: three red claw slashes
      ctx.lineWidth = s * 0.16;
      for (const k of [-1, 0, 1]) {
        ctx.beginPath(); ctx.moveTo(k * s * 0.26 - s * 0.14, -s * 0.44); ctx.quadraticCurveTo(k * s * 0.26 + s * 0.1, 0, k * s * 0.26 - s * 0.02, s * 0.46);
        ctx.strokeStyle = INK; ctx.lineWidth = s * 0.24; ctx.stroke(); ctx.strokeStyle = '#FF4A3D'; ctx.lineWidth = s * 0.13; ctx.stroke();
      }
      break;
  }
  ctx.restore();
}

export function star(ctx, x, y, r, filled, a = 1) {
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha *= a; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const rr2 = i % 2 ? r * 0.48 : r, an = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(Math.cos(an) * rr2, Math.sin(an) * rr2); }
  ctx.closePath();
  if (filled) { const g = ctx.createLinearGradient(0, -r, 0, r); g.addColorStop(0, '#FFF1B8'); g.addColorStop(1, '#F5A623'); ctx.fillStyle = g; }
  else ctx.fillStyle = 'rgba(20,14,50,0.7)';
  ctx.fill(); ctx.lineJoin = 'round'; ctx.lineWidth = r * 0.16; ctx.strokeStyle = filled ? INK : 'rgba(233,185,73,0.6)'; ctx.stroke();
  ctx.restore();
}

// Health bar with optional shield overlay and a lagging "damage" ghost.
export function bar(ctx, x, y, w, h, v, ghost, colors, shield = 0, flip = false) {
  ctx.save();
  rr(ctx, x, y, w, h, h / 2); ctx.fillStyle = 'rgba(20,14,50,0.85)'; ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = '#E9B949'; ctx.stroke();
  const ix = x + 6, iw = w - 12, ih = h - 12, iy = y + 6;
  const seg = (f, fill) => {
    if (f <= 0.001) return;
    const ww = Math.max(ih, iw * Math.min(1, f));
    rr(ctx, flip ? ix + iw - ww : ix, iy, ww, ih, ih / 2); ctx.fillStyle = fill; ctx.fill();
  };
  seg(ghost, '#FFF1B8');
  const g = ctx.createLinearGradient(0, iy, 0, iy + ih); g.addColorStop(0, colors[1]); g.addColorStop(1, colors[0]);
  seg(v, g);
  if (shield > 0) seg(shield, 'rgba(160,230,255,0.75)');
  rr(ctx, ix + 8, iy + 3, iw - 16, ih * 0.3, ih * 0.15); ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill();
  ctx.restore();
}
