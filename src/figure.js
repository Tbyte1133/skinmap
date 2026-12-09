// Figure export: front/back renders, site labels with leader lines, and a colour bar, as one SVG.
import { sample, ticks, cssColour } from './core/colour.js';

const FONT = 'Arial, Helvetica, sans-serif';
const INK = '#1a1a1a', SOFT = '#555555', LEAD = '#8a8a8a';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function wrapNote(text, maxChars) {
  const words = text.split(' '), lines = [];
  let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines;
}

/** Spread label y positions so none are closer than `gap`, keeping them inside [top, bottom]. */
export function spread(ys, gap, top, bottom) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(ys.length);
  let prev = -Infinity;
  for (const [y, i] of order) { const v = Math.max(y, prev + gap, top); out[i] = v; prev = v; }
  // push back up if the last ones ran past the bottom
  let next = Infinity;
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k][1];
    out[i] = Math.min(out[i], next - gap, bottom);
    next = out[i];
  }
  return out;
}

/**
 * spec: {
 *   title, lines: [string],               // caption lines under the title
 *   panels: [{ label, url, width, height, points: [{ x, y, text }] }],  // x/y in image pixels
 *   scale: { map, min, max, unit },
 *   note                                   // small print at the bottom
 * }
 */
export function buildFigure(spec) {
  const p0 = spec.panels[0];
  const imgH = 470;
  const imgW = Math.round(imgH * p0.width / p0.height);
  // label columns as wide as the longest label (Arial 10.5 px averages about 5.6 px a character)
  const longest = Math.max(0, ...spec.panels.flatMap(p => p.points.map(q => q.text.length)));
  const colW = longest ? Math.max(90, Math.ceil(longest * 5.6) + 22) : 16;
  const panelW = colW + imgW + colW;
  const titleH = spec.title ? 30 : 0;
  const capH = (spec.lines || []).length * 16 + (spec.lines && spec.lines.length ? 8 : 0);
  const top = 18 + titleH + capH + 18;
  const barW = 14, barX = 18 + spec.panels.length * panelW + 22;
  const W0 = barX + barW + 56;
  const noteLines = spec.note ? wrapNote(spec.note, Math.floor((W0 - 36) / 5.6)) : [];
  const W = Math.max(barX + barW + 56, 0);
  const H = top + imgH + (noteLines.length ? 18 + noteLines.length * 14 : 16);
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}" fill="${INK}">`);
  o.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  let y = 18;
  if (spec.title) { o.push(`<text x="18" y="${y + 18}" font-size="17" font-weight="bold">${esc(spec.title)}</text>`); y += titleH; }
  for (const line of spec.lines || []) { o.push(`<text x="18" y="${y + 14}" font-size="12" fill="${SOFT}">${esc(line)}</text>`); y += 16; }

  spec.panels.forEach((p, k) => {
    const x0 = 18 + k * panelW, ix = x0 + colW;
    const s = imgW / p.width;
    o.push(`<text x="${ix + imgW / 2}" y="${top - 6}" text-anchor="middle" font-size="12" font-weight="bold">${esc(p.label)}</text>`);
    o.push(`<image x="${ix}" y="${top}" width="${imgW}" height="${imgH}" href="${p.url}" xlink:href="${p.url}"/>`);
    const pts = p.points.map(q => ({ ...q, sx: ix + q.x * s, sy: top + q.y * s }));
    for (const side of ['left', 'right']) {
      const group = pts.filter(q => (side === 'left') === (q.sx < ix + imgW / 2));
      const ys = spread(group.map(q => q.sy), 14, top + 6, top + imgH - 4);
      group.forEach((q, i) => {
        const lx = side === 'left' ? ix - 6 : ix + imgW + 6;
        o.push(`<path d="M${q.sx.toFixed(1)} ${q.sy.toFixed(1)}L${(side === 'left' ? ix + 4 : ix + imgW - 4).toFixed(1)} ${ys[i].toFixed(1)}H${lx}" fill="none" stroke="${LEAD}" stroke-width="0.7"/>`);
        o.push(q.mirrored
          ? `<circle cx="${q.sx.toFixed(1)}" cy="${q.sy.toFixed(1)}" r="2.4" fill="#ffffff" stroke="${INK}" stroke-width="0.9"/>`
          : `<circle cx="${q.sx.toFixed(1)}" cy="${q.sy.toFixed(1)}" r="2.2" fill="${INK}" stroke="#ffffff" stroke-width="0.8"/>`);
        o.push(`<text x="${lx + (side === 'left' ? -3 : 3)}" y="${(ys[i] + 4).toFixed(1)}" text-anchor="${side === 'left' ? 'end' : 'start'}" font-size="10.5">${esc(q.text)}</text>`);
      });
    }
  });

  // colour bar
  const sc = spec.scale;
  const barTop = top + imgH * 0.12, barH = imgH * 0.6;
  o.push('<defs><linearGradient id="cbar" x1="0" y1="1" x2="0" y2="0">');
  for (let i = 0; i <= 16; i++) o.push(`<stop offset="${(i / 16).toFixed(4)}" stop-color="${cssColour(sample(sc.map, i / 16))}"/>`);
  o.push('</linearGradient></defs>');
  o.push(`<text x="${barX}" y="${barTop - 10}" font-size="11" font-weight="bold">${esc(sc.unit || '°C')}</text>`);
  o.push(`<rect x="${barX}" y="${barTop}" width="${barW}" height="${barH}" fill="url(#cbar)" stroke="${INK}" stroke-width="0.6"/>`);
  for (const t of ticks(sc.min, sc.max, 5)) {
    const ty = barTop + barH - ((t - sc.min) / (sc.max - sc.min)) * barH;
    o.push(`<line x1="${barX + barW}" y1="${ty.toFixed(1)}" x2="${barX + barW + 4}" y2="${ty.toFixed(1)}" stroke="${INK}" stroke-width="0.6"/>`);
    o.push(`<text x="${barX + barW + 7}" y="${(ty + 3.8).toFixed(1)}" font-size="10.5">${Number.isInteger(t) ? t : t.toFixed(1)}</text>`);
  }
  noteLines.forEach((l, i) => o.push(`<text x="18" y="${top + imgH + 22 + i * 14}" font-size="10" fill="${SOFT}">${esc(l)}</text>`));
  o.push('</svg>');
  return { svg: o.join('\n'), width: W, height: H };
}
