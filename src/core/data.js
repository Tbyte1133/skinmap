// Tabular data: CSV/TSV parsing, time columns, and matching column names to body sites.

/** Parse delimited text. Detects , ; or tab, handles quotes and a UTF-8 BOM. Returns rows of strings. */
export function parseDelimited(text) {
  text = String(text).replace(/^﻿/, '');
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const ch of firstLine) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(c => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(c => c.trim() !== '')) rows.push(row);
  return rows;
}

/** A number from a cell; accepts a decimal comma when there is no other comma. Blank or text -> NaN. */
export function toNumber(v) {
  if (typeof v === 'number') return v;
  if (v == null) return NaN;
  let s = String(v).trim();
  if (!s || /^(na|nan|n\/a|null|-|—)$/i.test(s)) return NaN;
  if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  s = s.replace(/\s*°?\s*C$/i, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Clock-like text to seconds: "1:02:03", "02:03", "12:30:05.5". Dates are read as time of day. Returns NaN if not a time. */
export function clockToSeconds(v) {
  const s = String(v).trim();
  const m = s.match(/(?:^|[ T])(\d{1,3}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  if (!m) return NaN;
  return m[3] != null ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : (+m[1]) * 60 + (+m[2]);
}

const TIME_NAME = /^(time|t|elapsed|minutes?|mins?|seconds?|secs?|hours?|hrs?|timestamp|clock|date ?time)\b|\btime\b/i;

/**
 * Rows (first row = headers) -> table.
 * Returns { headers, columns: {name: Float64Array}, timeIndex, timeUnit, rowCount }
 * The time column is the first column whose header looks like time, or the first column if it
 * is strictly increasing. Clock strings become seconds; numeric time keeps its unit guessed from the header.
 */
export function buildTable(rows) {
  if (!rows || rows.length < 2) throw new Error('The file needs a header row and at least one row of data.');
  const headers = rows[0].map((h, i) => String(h == null ? '' : h).trim() || `Column ${i + 1}`);
  const body = rows.slice(1);
  const n = body.length;
  const columns = {};
  const kinds = {};
  headers.forEach((h, j) => {
    const raw = body.map(r => r[j]);
    const nums = Float64Array.from(raw, toNumber);
    const numericShare = nums.filter(Number.isFinite).length / Math.max(1, raw.filter(x => x != null && String(x).trim() !== '').length);
    if (numericShare >= 0.8) { columns[h] = nums; kinds[h] = 'number'; return; }
    const clock = Float64Array.from(raw, clockToSeconds);
    if (clock.filter(Number.isFinite).length >= 0.8 * n) { columns[h] = clock; kinds[h] = 'clock'; return; }
    kinds[h] = 'text';
  });
  let timeIndex = headers.findIndex(h => TIME_NAME.test(h) && columns[h]);
  if (timeIndex < 0 && columns[headers[0]] && isIncreasing(columns[headers[0]])) timeIndex = 0;
  let timeUnit = 'index';
  if (timeIndex >= 0) {
    const h = headers[timeIndex];
    if (kinds[h] === 'clock') {
      // clock times -> seconds since the first row (handles passing midnight)
      const c = columns[h];
      const raw = Float64Array.from(c);
      const t0 = raw.find(Number.isFinite);
      let add = 0;
      for (let i = 0; i < c.length; i++) {
        if (i > 0 && raw[i] < raw[i - 1]) add += 86400;
        c[i] = raw[i] + add - t0;
      }
      timeUnit = 's';
    } else timeUnit = guessUnit(h, columns[h]);
  }
  return { headers, columns, kinds, timeIndex, timeUnit, rowCount: n };
}

function isIncreasing(a) {
  let prev = -Infinity, k = 0;
  for (const v of a) { if (!Number.isFinite(v)) continue; if (v <= prev) return false; prev = v; k++; }
  return k >= 2;
}

function guessUnit(header, values) {
  const h = header.toLowerCase();
  if (/\b(h|hr|hrs|hours?)\b/.test(h)) return 'h';
  if (/\b(s|sec|secs|seconds?)\b/.test(h)) return 's';
  if (/\b(min|mins|minutes?)\b/.test(h)) return 'min';
  const finite = Array.from(values).filter(Number.isFinite);
  const span = finite.length ? finite[finite.length - 1] - finite[0] : 0;
  return span > 600 ? 's' : 'min';
}

export function toMinutes(v, unit) {
  return unit === 'h' ? v * 60 : unit === 's' ? v / 60 : v;
}

/** Columns that hold temperatures: numeric, not the time column. */
export function valueColumns(table) {
  return table.headers.filter((h, i) => i !== table.timeIndex && table.kinds[h] === 'number');
}

// ---------------- matching column names to sites ----------------

const SYNONYMS = [
  [/\bdeltoid|shoulder|upper ?arm|\barm\b|bicep|tricep/, 'upperarm'],
  [/fore ?arm|lower ?arm|elbow/, 'forearm'],
  [/gastrocnemius|gastroc|calf|calves/, 'calf'],
  [/shin|tibia|lower ?leg|\bleg\b/, 'shin'],
  [/hamstring|back of thigh|posterior thigh/, 'hamstring'],
  [/thigh|quad|femoral|vastus/, 'thigh'],
  [/scapula|shoulder ?blade|upper back|\bback\b/, 'scapula'],
  [/lumbar|lower back/, 'lowerback'],
  [/chest|pectoral|sternum|clavic/, 'chest'],
  [/abdomen|abdominal|belly|umbilic|stomach/, 'abdomen'],
  [/forehead|frontal|head|brow/, 'forehead'],
  [/neck|nape|cervical/, 'neck'],
  [/hand|finger|dorsum|palm/, 'hand'],
  [/foot|feet|instep|toe/, 'foot'],
];

/** Header -> { site: 'calf', side: 'L'|'R'|null } or null. Order matters: "lower back" before "back". */
export function classifyName(name) {
  const s = ' ' + String(name).toLowerCase().replace(/[_\-()[\].]/g, ' ').replace(/°c|deg c|tsk|temp(erature)?/g, ' ') + ' ';
  let site = null;
  for (const [re, key] of [[/lumbar|lower back/, 'lowerback'], [/shoulder ?blade/, 'scapula'], ...SYNONYMS]) { if (re.test(s)) { site = key; break; } }
  if (!site) return null;
  const side = /\b(l|lt|left)\b/.test(s) ? 'L' : /\b(r|rt|right)\b/.test(s) ? 'R' : null;
  return { site, side };
}

/**
 * Pair data columns with regions.
 * regions: [{ id, name, siteKey? }]  siteKey looks like "calf_L" or "forehead".
 * Returns { [header]: regionId }. Each region is used at most once; side must not contradict.
 */
export function autoMatch(headers, regions) {
  const out = {};
  const used = new Set();
  const scored = [];
  for (const h of headers) {
    const ch = classifyName(h);
    if (!ch) continue;
    for (const r of regions) {
      const rc = r.siteKey ? { site: r.siteKey.split('_')[0], side: r.siteKey.split('_')[1] || null } : classifyName(r.name);
      if (!rc || rc.site !== ch.site) continue;
      if (ch.side && rc.side && ch.side !== rc.side) continue;
      const score = 2 + (ch.side && rc.side === ch.side ? 1 : 0) + (String(h).trim().toLowerCase() === String(r.name).trim().toLowerCase() ? 2 : 0);
      scored.push({ h, id: r.id, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  for (const s of scored) {
    if (s.h in out || used.has(s.id)) continue;
    out[s.h] = s.id;
    used.add(s.id);
  }
  return out;
}

/** For a header with no region yet, the preset site that fits it best (prefers the left side if unsided). */
export function presetForHeader(header, presetKeys) {
  const ch = classifyName(header);
  if (!ch) return null;
  const options = presetKeys.filter(k => k.split('_')[0] === ch.site);
  if (!options.length) return null;
  if (ch.side) return options.find(k => k.endsWith('_' + ch.side)) || options[0];
  return options.find(k => !k.includes('_')) || options.find(k => k.endsWith('_L')) || options[0];
}
