// SkinMap app: regions on a 3D body, data mapping, playback, mean skin temperature and figure export.
import { Viewer, toLinear } from './viewer.js';
import { BODIES } from './bodies.js';
import { decodeBody, PRESET_KEYS, PRESET_LABELS, PRESET_GROUPS, siteVertex, makeVertexMapper } from './core/body.js';
import { buildGraph, geodesic, vertexValues } from './core/surface.js';
import { MAPS, sample, cssColour, colourFor, ticks, NEUTRAL, BLACKOUT } from './core/colour.js';
import { mirrorPlan } from './core/mirror.js';
import { FORMULAS, autoAssign, compute } from './core/mst.js';
import { parseDelimited, buildTable, valueColumns, autoMatch, presetForHeader } from './core/data.js';
import { readXlsx } from './core/xlsx.js';
import { buildFigure } from './figure.js';

const $ = id => document.getElementById(id);
const cm = m => `${Math.round(m * 100)} cm`;

// ---------------------------------------------------------------- state
const st = {
  sex: 'male',
  regions: [],        // { id, name, kind: 'site'|'point'|'paint', siteKey, vertex, vertices: Set, radius, manual, column, dist, anchor }
  selected: null,
  tool: 'rotate',
  brush: 0.04,
  erase: false,
  table: null, fileName: '', fileBuf: null, sheets: [],
  timeCol: '', timeUnit: 'min',
  t: 0, playing: false, speed: 60,
  mode: 'smooth',
  scale: { map: 'coolwarm', min: 28, max: 38 },
  formula: '', assign: {},
  showLabels: true,
  vals: null,
  unmeasured: 'grey',   // 'grey' | 'black'
  mirror: false,        // copy one-sided sites to the other side
  reach: Infinity,      // how far smooth colour spreads along the skin (m)
  mirrors: [],
};
let nextId = 1;
const bodies = {};
function bodyOf(sex) {
  if (!bodies[sex]) {
    const b = decodeBody(BODIES[sex]);
    b.graph = buildGraph(b.positions, b.indices);
    bodies[sex] = b;
  }
  return bodies[sex];
}

const viewer = new Viewer($('stage'));
viewer.setBody(bodyOf(st.sex));

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3400);
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- regions
function graph() { return bodyOf(st.sex).graph; }

function refreshRegion(r) {
  if (r.kind === 'paint') {
    r.dist = r.vertices.size ? geodesic(graph(), r.vertices) : null;
    r.anchor = r.vertices.size ? centreVertex(r.vertices) : null;
  } else {
    r.dist = geodesic(graph(), [r.vertex]);
    r.anchor = r.vertex;
  }
}

// the region's vertex closest to its centroid, for labels
function centreVertex(set) {
  const p = bodyOf(st.sex).positions;
  let x = 0, y = 0, z = 0;
  for (const v of set) { x += p[3 * v]; y += p[3 * v + 1]; z += p[3 * v + 2]; }
  x /= set.size; y /= set.size; z /= set.size;
  let best = -1, bd = Infinity;
  for (const v of set) { const d = (p[3 * v] - x) ** 2 + (p[3 * v + 1] - y) ** 2 + (p[3 * v + 2] - z) ** 2; if (d < bd) { bd = d; best = v; } }
  return best;
}

function addRegion(r) {
  r.id = nextId++;
  r.manual = r.manual ?? NaN;
  r.column = r.column ?? null;
  r.radius = r.radius ?? 0.05;
  refreshRegion(r);
  st.regions.push(r);
  return r;
}

function addSite(key, column = null) {
  if (st.regions.some(r => r.siteKey === key)) return null;
  return addRegion({ kind: 'site', siteKey: key, name: PRESET_LABELS[key], vertex: siteVertex(st.sex, key), column });
}

function removeRegion(id) {
  st.regions = st.regions.filter(r => r.id !== id);
  if (st.selected === id) st.selected = null;
  for (const k in st.assign) if (st.assign[k] === id) st.assign[k] = null;
}

function measured(r) { return !!(r.column && st.table) || Number.isFinite(r.manual); }

/** Rebuild the mirrored copies (only when regions, sources or the body change). */
function rebuildMirrors() {
  if (!st.mirror) { st.mirrors = []; return; }
  const body = bodyOf(st.sex);
  const plans = mirrorPlan(st.regions.map(r => ({ ...r, measured: measured(r) })), body, k => siteVertex(st.sex, k), k => PRESET_LABELS[k]);
  const old = new Map(st.mirrors.map(m => [m.key, m]));
  st.mirrors = plans.map(p => {
    const key = `${st.sex}:${p.sourceId}:${p.kind}:${p.kind === 'paint' ? p.vertices.size + ':' + [...p.vertices].slice(0, 8).join(',') : p.vertex}`;
    const prev = old.get(key);
    if (prev) return { ...prev, radius: p.radius };
    const dist = geodesic(graph(), p.kind === 'paint' ? p.vertices : [p.vertex]);
    return { ...p, key, dist, anchor: p.kind === 'paint' ? centreVertex(p.vertices) : p.vertex, mirrored: true };
  });
}
const sourceOf = m => st.regions.find(r => r.id === m.sourceId);

// ---------------------------------------------------------------- data
function interp(col, t) {
  if (!col) return NaN;
  const i = Math.floor(t), f = t - i;
  const a = col[i], b = col[Math.min(col.length - 1, i + 1)];
  if (Number.isFinite(a) && Number.isFinite(b)) return a + (b - a) * f;
  return Number.isFinite(a) ? a : Number.isFinite(b) && f > 0.5 ? b : NaN;
}

function valueOf(r, t = st.t) {
  if (st.table && r.column && st.table.columns[r.column]) return interp(st.table.columns[r.column], t);
  return r.manual;
}

function timeSeconds(t) {
  const tb = st.table;
  if (!tb || !st.timeCol || st.timeUnit === 'index') return t;
  const v = interp(tb.columns[st.timeCol], t);
  return st.timeUnit === 'h' ? v * 3600 : st.timeUnit === 'min' ? v * 60 : v;
}

function timeLabel(t = st.t) {
  if (!st.table) return '';
  if (!st.timeCol || st.timeUnit === 'index') return `Row ${Math.round(t) + 1} of ${st.table.rowCount}`;
  const s = timeSeconds(t);
  if (!Number.isFinite(s)) return '';
  if (st.timeUnit === 'min') return `${(s / 60).toFixed(1)} min`;
  if (st.timeUnit === 'h') return `${(s / 3600).toFixed(2)} h`;
  const m = Math.floor(s / 60), sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** fractional row index for a time in seconds (binary search on the time column) */
function rowAtSeconds(sec) {
  const tb = st.table, n = tb.rowCount;
  if (!st.timeCol || st.timeUnit === 'index') return Math.min(n - 1, Math.max(0, sec));
  let lo = 0, hi = n - 1;
  if (sec <= timeSeconds(0)) return 0;
  if (sec >= timeSeconds(hi)) return hi;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (timeSeconds(mid) <= sec) lo = mid; else hi = mid; }
  const a = timeSeconds(lo), b = timeSeconds(hi);
  return lo + (b > a ? (sec - a) / (b - a) : 0);
}

async function loadFile(file) {
  const buf = await file.arrayBuffer();
  st.fileName = file.name;
  st.fileBuf = /\.xlsx$/i.test(file.name) ? buf : null;
  try {
    if (st.fileBuf) {
      const x = await readXlsx(buf, 0);
      st.sheets = x.sheets;
      setTable(x.rows);
    } else {
      st.sheets = [];
      setTable(parseDelimited(new TextDecoder().decode(buf)));
    }
  } catch (e) {
    toast(e.message || 'Could not read that file.');
  }
}

function setTable(rows, keepTime) {
  const tb = buildTable(rows);
  st.table = tb;
  if (!keepTime) {
    st.timeCol = tb.timeIndex >= 0 ? tb.headers[tb.timeIndex] : '';
    st.timeUnit = tb.timeIndex >= 0 ? tb.timeUnit : 'index';
  }
  const cols = valueColumns(tb);
  for (const r of st.regions) if (r.column && !cols.includes(r.column)) r.column = null;
  const free = st.regions.filter(r => !r.column);
  const taken = new Set(st.regions.map(r => r.column).filter(Boolean));
  const m = autoMatch(cols.filter(c => !taken.has(c)), free);
  for (const [h, id] of Object.entries(m)) st.regions.find(r => r.id === id).column = h;
  st.t = 0;
  fitScale(true);
  if (st.formula) st.assign = autoAssign(st.formula, st.regions);
  renderAll();
}

function unmatchedColumns() {
  if (!st.table) return [];
  const used = new Set(st.regions.map(r => r.column).filter(Boolean));
  return valueColumns(st.table).filter(c => !used.has(c));
}

function fitScale(fromLoad) {
  if (!st.table) return toast('Load data first, or type the range you want.');
  let lo = Infinity, hi = -Infinity;
  for (const c of valueColumns(st.table)) for (const v of st.table.columns[c]) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!Number.isFinite(lo)) return;
  st.scale.min = Math.floor(lo * 2) / 2;
  st.scale.max = Math.ceil(hi * 2) / 2;
  if (st.scale.max === st.scale.min) st.scale.max += 0.5;
  $('cmin').value = st.scale.min; $('cmax').value = st.scale.max;
  if (fromLoad) toast(`Colour range set to ${st.scale.min}–${st.scale.max} °C from the data. Change it under Colour.`);
}

// ---------------------------------------------------------------- colouring
const LUT = new Float32Array(256 * 3);
let lutKey = '';
function buildLut() {
  const k = st.scale.map;
  if (k === lutKey) return;
  for (let i = 0; i < 256; i++) {
    const c = sample(k, i / 255);
    LUT[3 * i] = toLinear(c[0]); LUT[3 * i + 1] = toLinear(c[1]); LUT[3 * i + 2] = toLinear(c[2]);
  }
  lutKey = k;
}
const NEU = NEUTRAL.map(toLinear);
const BLK = BLACKOUT.map(toLinear);
const SEL = [toLinear(210), toLinear(69), toLinear(106)];

let rgb = null;
function recolour() {
  const body = bodyOf(st.sex);
  const n = body.positions.length / 3;
  const all = [...st.regions, ...st.mirrors];
  const fields = all.map(r => ({ dist: r.dist, radius: r.kind === 'paint' ? 0 : r.radius, core: 0 }));
  const values = all.map(r => (r.mirrored ? (sourceOf(r) ? valueOf(sourceOf(r)) : NaN) : valueOf(r)));
  if (!recolour.alpha || recolour.alpha.length !== n) recolour.alpha = new Float32Array(n);
  const alpha = recolour.alpha;
  st.vals = vertexValues(n, fields, values, st.mode, { maxDist: st.reach, alpha });
  const none = st.unmeasured === 'black' ? BLK : NEU;
  buildLut();
  if (!rgb || rgb.length !== n * 3) rgb = new Float32Array(n * 3);
  const { min, max } = st.scale;
  const span = (max - min) || 1;
  for (let v = 0; v < n; v++) {
    const x = st.vals[v];
    if (Number.isFinite(x)) {
      const i = Math.max(0, Math.min(255, Math.round(((x - min) / span) * 255)));
      const a = alpha[v], b = 1 - a;
      rgb[3 * v] = LUT[3 * i] * a + none[0] * b; rgb[3 * v + 1] = LUT[3 * i + 1] * a + none[1] * b; rgb[3 * v + 2] = LUT[3 * i + 2] * a + none[2] * b;
    } else { rgb[3 * v] = none[0]; rgb[3 * v + 1] = none[1]; rgb[3 * v + 2] = none[2]; }
  }
  // show the painted region being edited
  const sel = st.regions.find(r => r.id === st.selected);
  if (sel && sel.kind === 'paint' && st.tool === 'paint') {
    for (const v of sel.vertices) for (let c = 0; c < 3; c++) rgb[3 * v + c] = rgb[3 * v + c] * 0.45 + SEL[c] * 0.55;
  }
  viewer.setColours(rgb);
}

// ---------------------------------------------------------------- rendering the UI
function renderAll() {
  rebuildMirrors();
  recolour();
  renderRegions();
  renderMarkers();
  renderLabels(true);
  renderLegend();
  renderData();
  renderFormula();
  renderTimeline();
  renderReadout();
}

function fmt(v) { return Number.isFinite(v) ? `${v.toFixed(1)} °C` : '–'; }

function renderRegions() {
  const ul = $('regions');
  ul.innerHTML = '';
  const cols = st.table ? valueColumns(st.table) : [];
  for (const r of st.regions) {
    const li = document.createElement('li');
    li.className = 'region' + (r.id === st.selected ? ' sel' : '');
    li.dataset.id = r.id;
    const v = valueOf(r);
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = cssColour(colourFor(v, st.scale));
    const name = document.createElement('input');
    name.className = 'name';
    name.value = r.name;
    name.setAttribute('aria-label', 'Region name');
    name.addEventListener('input', () => { r.name = name.value; renderLabels(true); renderFormula(); });
    const val = document.createElement('span');
    val.className = 'val';
    val.textContent = fmt(v);
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = r.kind === 'site' ? `Standard site, ${cm(r.radius)} across` : r.kind === 'point' ? `Placed point, ${cm(r.radius)} across` : `Painted area, ${r.vertices.size} points${r.vertices.size ? '' : ': paint on the body'}`;
    li.append(sw, name, val, kind);
    if (r.id === st.selected) {
      const more = document.createElement('div');
      more.className = 'more';
      more.style.display = 'flex'; more.style.flexWrap = 'wrap'; more.style.gap = '6px';
      if (st.table) {
        const src = document.createElement('select');
        src.setAttribute('aria-label', 'Value source');
        src.add(new Option('Typed value', ''));
        for (const c of cols) src.add(new Option(c, c, false, c === r.column));
        src.value = r.column || '';
        src.style.flex = '1 1 140px';
        src.addEventListener('change', () => { r.column = src.value || null; if (st.formula) renderFormula(); recolour(); renderAll(); });
        more.appendChild(src);
      }
      if (!r.column) {
        const inp = document.createElement('input');
        inp.type = 'number'; inp.step = '0.1';
        inp.className = 'manual';
        inp.placeholder = 'Value °C';
        inp.setAttribute('aria-label', 'Value in °C');
        inp.value = Number.isFinite(r.manual) ? r.manual : '';
        inp.style.flex = '1 1 90px';
        inp.addEventListener('input', () => { r.manual = parseFloat(inp.value); recolour(); val.textContent = fmt(valueOf(r)); sw.style.background = cssColour(colourFor(valueOf(r), st.scale)); renderLabels(); renderReadout(); });
        more.appendChild(inp);
      }
      if (r.kind !== 'paint') {
        const rad = document.createElement('select');
        rad.setAttribute('aria-label', 'Region size');
        for (const c of [2, 3, 5, 8, 12, 20]) rad.add(new Option(`${c} cm`, c / 100, false, Math.abs(c / 100 - r.radius) < 1e-6));
        rad.style.flex = '0 0 82px';
        rad.addEventListener('change', () => { r.radius = +rad.value; kind.textContent = `${r.kind === 'site' ? 'Standard site' : 'Placed point'}, ${cm(r.radius)} across`; recolour(); });
        more.appendChild(rad);
      }
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.title = `Delete ${r.name}`;
      del.setAttribute('aria-label', `Delete ${r.name}`);
      del.addEventListener('click', e => { e.stopPropagation(); removeRegion(r.id); renderAll(); });
      more.appendChild(del);
      li.appendChild(more);
    }
    li.addEventListener('click', e => { if (e.target.closest('input, select, button')) return; select(r.id); });
    name.addEventListener('focus', () => { if (st.selected !== r.id) select(r.id, true); });
    ul.appendChild(li);
  }
}

function select(id, keepFocus) {
  st.selected = id;
  const focused = keepFocus ? document.activeElement : null;
  renderRegions();
  renderMarkers();
  renderLabels(true);
  if (st.tool === 'paint') recolour();
  if (focused && focused.classList.contains('name')) {
    const li = document.querySelector(`.region[data-id="${id}"] input.name`);
    if (li) { li.focus(); li.setSelectionRange(li.value.length, li.value.length); }
  }
}

function renderMarkers() {
  viewer.setMarkers([
    ...st.regions.filter(r => r.kind !== 'paint').map(r => ({ vertex: r.vertex, selected: r.id === st.selected })),
    ...st.mirrors.filter(m => m.kind !== 'paint').map(m => ({ vertex: m.vertex, mirrored: true })),
  ]);
}

let labelEls = [];
function renderLabels(rebuild) {
  const box = $('labels');
  if (rebuild) {
    box.innerHTML = '';
    labelEls = [];
    if (st.showLabels) {
      for (const r of [...st.regions, ...st.mirrors]) {
        if (r.anchor == null) continue;
        const el = document.createElement('div');
        el.className = 'lab' + (r.id != null && r.id === st.selected ? ' sel' : '') + (r.mirrored ? ' mir' : '');
        box.appendChild(el);
        labelEls.push({ el, r });
      }
    }
  }
  for (const { el, r } of labelEls) {
    const v = r.mirrored ? (sourceOf(r) ? valueOf(sourceOf(r)) : NaN) : valueOf(r);
    el.innerHTML = `${esc(r.name)}<b>${Number.isFinite(v) ? v.toFixed(1) : ''}</b>${r.mirrored ? '<i>mirrored</i>' : ''}`;
  }
  placeLabels();
}
function placeLabels() {
  for (const { el, r } of labelEls) {
    const p = viewer.project(r.anchor);
    el.style.display = p.facing ? '' : 'none';
    el.style.left = `${p.x}px`; el.style.top = `${p.y}px`;
  }
}
viewer.onRender = placeLabels;

function renderLegend() {
  const { map, min, max } = st.scale;
  const stops = [];
  for (let i = 0; i <= 10; i++) stops.push(`${cssColour(sample(map, 1 - i / 10))} ${i * 10}%`);
  const tk = ticks(min, max, 5);
  $('legend').innerHTML = `<span class="unit">°C</span><span class="bar" style="background:linear-gradient(${stops.join(',')})"></span>` +
    `<span class="ticks">${tk.map(t => `<span style="top:${(1 - (t - min) / (max - min)) * 100}%">${Number.isInteger(t) ? t : t.toFixed(1)}</span>`).join('')}</span>`;
  const none = st.unmeasured === 'black' ? 'Dark' : 'Grey';
  $('mode-hint').textContent = (st.mode === 'smooth'
    ? 'Colour between sites is interpolated along the skin. Only the sites themselves are measured.'
    : `Only measured regions are coloured. ${none} skin has no data.`) +
    (st.mirror ? ` ${st.mirrors.length ? `${st.mirrors.length} site${st.mirrors.length === 1 ? '' : 's'} mirrored from the other side (hollow markers).` : 'Nothing to mirror: every measured site already has its pair, or sits on the midline.'}` : '');
  $('reach-wrap').hidden = st.mode !== 'smooth';
}

function renderData() {
  const tb = st.table;
  $('data-info').hidden = !tb;
  $('data-clear').hidden = !tb;
  $('data-hint').hidden = !!tb;
  if (!tb) return;
  $('file-name').textContent = st.fileName;
  $('sheet-wrap').hidden = st.sheets.length < 2;
  if (st.sheets.length > 1) {
    const s = $('sheet');
    if (s.options.length !== st.sheets.length) { s.innerHTML = ''; st.sheets.forEach((n, i) => s.add(new Option(n, i))); }
  }
  const tc = $('time-col');
  tc.innerHTML = '';
  tc.add(new Option('None (use row order)', ''));
  tb.headers.forEach(h => { if (tb.columns[h]) tc.add(new Option(h, h, false, h === st.timeCol)); });
  tc.value = st.timeCol;
  $('time-unit').value = st.timeUnit;
  $('time-unit').disabled = !st.timeCol;
  const cols = valueColumns(tb);
  const matched = st.regions.filter(r => r.column).length;
  const un = unmatchedColumns();
  $('map-summary').textContent = `${cols.length} data column${cols.length === 1 ? '' : 's'}, ${tb.rowCount} row${tb.rowCount === 1 ? '' : 's'}. ${matched} matched to regions${un.length ? `; not yet shown: ${un.join(', ')}` : ''}.`;
  $('create-from-cols').hidden = !un.some(h => presetForHeader(h, PRESET_KEYS.filter(k => !st.regions.some(r => r.siteKey === k))));
}

function renderFormula() {
  const f = FORMULAS[st.formula];
  const box = $('roles');
  box.innerHTML = '';
  $('formula-cite').textContent = f ? `${f.cite}. Every site needs a value for the mean to show.` : 'Pick a formula to show mean skin temperature over time.';
  if (!f) return;
  for (const role of f.roles) {
    const row = document.createElement('label');
    row.className = 'role';
    const lab = document.createElement('span');
    lab.textContent = `${role.label} (${role.weight})`;
    const sel = document.createElement('select');
    sel.add(new Option('Not set', ''));
    for (const r of st.regions) sel.add(new Option(r.name, r.id, false, st.assign[role.key] === r.id));
    sel.value = st.assign[role.key] ?? '';
    sel.addEventListener('change', () => { st.assign[role.key] = sel.value ? +sel.value : null; renderTimeline(); renderReadout(); });
    row.append(lab, sel);
    box.appendChild(row);
  }
}

function tsk(t = st.t) {
  if (!st.formula) return NaN;
  return compute(st.formula, st.assign, id => { const r = st.regions.find(x => x.id === id); return r ? valueOf(r, t) : NaN; });
}

function renderReadout() {
  const f = FORMULAS[st.formula];
  $('readout').hidden = !f;
  if (!f) return;
  $('readout-label').textContent = `Mean skin temperature, ${f.name}`;
  const v = tsk();
  $('readout-value').textContent = Number.isFinite(v) ? `${v.toFixed(2)} °C` : 'Needs every site';
}

// the timeline track doubles as a chart of mean skin temperature (or the mean of all mapped sites)
function renderTimeline() {
  const tb = st.table;
  $('timeline').hidden = !tb || tb.rowCount < 2;
  if (!tb || tb.rowCount < 2) return;
  const n = tb.rowCount;
  const series = [];
  const mapped = st.regions.filter(r => r.column);
  for (let i = 0; i < n; i++) {
    let v = tsk(i);
    if (!Number.isFinite(v) && mapped.length) {
      let s = 0, k = 0;
      for (const r of mapped) { const x = tb.columns[r.column][i]; if (Number.isFinite(x)) { s += x; k++; } }
      v = k ? s / k : NaN;
    }
    series.push(v);
  }
  const fin = series.filter(Number.isFinite);
  const svg = $('spark');
  if (!fin.length) { svg.innerHTML = ''; return; }
  const lo = Math.min(...fin), hi = Math.max(...fin), span = hi - lo || 1;
  svg.setAttribute('viewBox', `0 0 1000 40`);
  let d = '';
  series.forEach((v, i) => { if (!Number.isFinite(v)) return; const x = (i / (n - 1)) * 1000, y = 36 - ((v - lo) / span) * 32; d += `${d ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; });
  svg.innerHTML = `<path d="${d}L1000 40L0 40Z" fill="#E3E7F6"/><path d="${d}" fill="none" stroke="#2B3A9E" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
  $('scrub').value = Math.round((st.t / (n - 1)) * 1000);
  $('time').textContent = timeLabel();
}

// ---------------------------------------------------------------- time
function setT(t) {
  st.t = Math.max(0, Math.min(st.table.rowCount - 1, t));
  recolour();
  $('scrub').value = Math.round((st.t / (st.table.rowCount - 1)) * 1000);
  $('time').textContent = timeLabel();
  renderLabels();
  renderReadout();
  // keep the list's values in step without rebuilding inputs
  for (const li of document.querySelectorAll('.region')) {
    const r = st.regions.find(x => x.id === +li.dataset.id);
    if (!r) continue;
    const v = valueOf(r);
    li.querySelector('.val').textContent = fmt(v);
    li.querySelector('.sw').style.background = cssColour(colourFor(v, st.scale));
  }
}

let last = 0;
function tick(now) {
  if (!st.playing) return;
  const dt = last ? (now - last) / 1000 : 0;
  last = now;
  const sec = timeSeconds(st.t) + dt * st.speed;
  const next = (!st.timeCol || st.timeUnit === 'index') ? st.t + dt * st.speed / 60 : rowAtSeconds(sec);
  if (next >= st.table.rowCount - 1) { setT(st.table.rowCount - 1); setPlaying(false); return; }
  setT(next);
  requestAnimationFrame(tick);
}
function setPlaying(on) {
  st.playing = on;
  $('play-icon').setAttribute('d', on ? 'M5 4h4v12H5zM11 4h4v12h-4z' : 'M6 4l10 6-10 6z');
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (on) {
    if (st.t >= st.table.rowCount - 1) setT(0);
    last = 0;
    requestAnimationFrame(tick);
  }
}

// ---------------------------------------------------------------- tools
function setTool(tool) {
  st.tool = st.tool === tool ? 'rotate' : tool;
  $('tool-point').setAttribute('aria-pressed', String(st.tool === 'point'));
  $('tool-paint').setAttribute('aria-pressed', String(st.tool === 'paint'));
  $('brush').hidden = st.tool !== 'paint';
  $('stage').classList.toggle('point', st.tool === 'point');
  $('stage').classList.toggle('paint', st.tool === 'paint');
  viewer.setRotateEnabled(st.tool === 'rotate');
  $('tool-hint').textContent = st.tool === 'point' ? 'Click the body to place a point. Right-drag to turn the body.'
    : st.tool === 'paint' ? 'Drag over the skin to paint the selected area. Right-drag to turn the body.'
      : 'Drag to turn the body. Scroll to zoom.';
  if (st.tool === 'paint') {
    const sel = st.regions.find(r => r.id === st.selected);
    if (!sel || sel.kind !== 'paint') {
      const r = addRegion({ kind: 'paint', name: `Area ${st.regions.filter(x => x.kind === 'paint').length + 1}`, vertices: new Set() });
      st.selected = r.id;
    }
  }
  renderAll();
}

let painting = false;
function paintAt(e) {
  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit) return;
  const r = st.regions.find(x => x.id === st.selected);
  if (!r || r.kind !== 'paint') return;
  const d = geodesic(graph(), [hit.vertex], st.brush);
  for (let v = 0; v < d.length; v++) if (d[v] <= st.brush) { if (st.erase) r.vertices.delete(v); else r.vertices.add(v); }
  recolour();
}

const canvas = viewer.renderer.domElement;
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  if (st.tool === 'point') {
    const hit = viewer.pick(e.clientX, e.clientY);
    if (!hit) return;
    const r = addRegion({ kind: 'point', name: `Point ${st.regions.filter(x => x.kind === 'point').length + 1}`, vertex: hit.vertex });
    st.selected = r.id;
    if (st.formula) st.assign = autoAssign(st.formula, st.regions);
    renderAll();
    // focus after the browser has finished handling the click, or the canvas takes focus back
    setTimeout(() => {
      const inp = document.querySelector(`.region[data-id="${r.id}"] input.name`);
      if (inp) { inp.scrollIntoView({ block: 'nearest' }); inp.focus(); inp.select(); }
    }, 60);
  } else if (st.tool === 'paint') {
    painting = true;
    canvas.setPointerCapture(e.pointerId);
    paintAt(e);
  }
});
canvas.addEventListener('pointermove', e => {
  if (painting) { paintAt(e); return; }
  hoverAt(e);
});
canvas.addEventListener('pointerup', () => {
  if (!painting) return;
  painting = false;
  const r = st.regions.find(x => x.id === st.selected);
  if (r) refreshRegion(r);
  renderAll();
});
canvas.addEventListener('pointerleave', () => { $('hover').hidden = true; });

let hoverRaf = 0;
function hoverAt(e) {
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const h = $('hover');
    if (st.tool !== 'rotate' || e.buttons) { h.hidden = true; return; }
    const hit = viewer.pick(e.clientX, e.clientY);
    if (!hit || !st.vals) { h.hidden = true; return; }
    const v = st.vals[hit.vertex];
    if (!Number.isFinite(v)) { h.hidden = true; return; }
    const inside = [...st.regions, ...st.mirrors].find(r => r.dist && r.dist[hit.vertex] <= (r.kind === 'paint' ? 0 : r.radius));
    h.textContent = `${v.toFixed(1)} °C${inside ? `, ${inside.name}${inside.mirrored ? ' (mirrored)' : ''}` : st.mode === 'smooth' ? ', interpolated' : ''}`;
    const rect = $('stage').getBoundingClientRect();
    h.style.left = `${e.clientX - rect.left}px`; h.style.top = `${e.clientY - rect.top}px`;
    h.hidden = false;
  });
}

// ---------------------------------------------------------------- body switch
function switchBody(sex) {
  if (sex === st.sex) return;
  const from = bodyOf(st.sex), to = bodyOf(sex);
  const map = makeVertexMapper(from, to);
  st.sex = sex;
  for (const r of st.regions) {
    if (r.kind === 'site') r.vertex = siteVertex(sex, r.siteKey);
    else if (r.kind === 'point') r.vertex = map(r.vertex);
    else r.vertices = new Set([...r.vertices].map(map).filter(v => v >= 0));
  }
  viewer.setBody(to);
  for (const r of st.regions) refreshRegion(r);
  document.querySelectorAll('[data-body]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.body === sex)));
  renderAll();
}

// ---------------------------------------------------------------- presets
function renderPresetList() {
  const box = $('preset-list');
  box.innerHTML = '';
  for (const [title, keys] of PRESET_GROUPS) {
    const h = document.createElement('h3');
    h.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const k of keys) {
      const have = st.regions.some(r => r.siteKey === k);
      const lab = document.createElement('label');
      if (have) lab.className = 'have';
      lab.innerHTML = `<input type="checkbox" value="${k}" ${have ? 'checked disabled' : ''}> ${esc(PRESET_LABELS[k])}`;
      grid.appendChild(lab);
    }
    box.append(h, grid);
  }
}

// ---------------------------------------------------------------- export
function figureSpec() {
  const views = $('fig-back').checked ? ['front', 'back'] : ['front'];
  const body = bodyOf(st.sex);
  const H = 1080, W = Math.round(H * (body.width * 1.1) / (body.height * 1.08)); // fit the arms
  const stills = views.map(v => viewer.still(v, W, H));
  const panels = views.map((v, i) => ({ label: v === 'front' ? 'Front' : 'Back', url: stills[i].url, width: stills[i].width, height: stills[i].height, points: [] }));
  if ($('fig-labels').checked) {
    // each site is labelled once, on the view that faces it best (sides like the hand sit near the edge)
    for (const r of [...st.regions, ...st.mirrors].filter(x => x.anchor != null)) {
      const ps = stills.map(s => s.project(r.anchor));
      let best = 0;
      ps.forEach((p, i) => { if (p.dot > ps[best].dot) best = i; });
      if (ps[best].dot < -0.25) continue;
      const val = r.mirrored ? (sourceOf(r) ? valueOf(sourceOf(r)) : NaN) : valueOf(r);
      panels[best].points.push({ x: ps[best].x, y: ps[best].y, mirrored: !!r.mirrored,
        text: `${r.name}${Number.isFinite(val) ? `  ${val.toFixed(1)}` : ''}${r.mirrored ? ' (mirrored)' : ''}` });
    }
  }
  const lines = [];
  if (st.table) lines.push(`At ${timeLabel()}${st.fileName ? `, from ${st.fileName}` : ''}`);
  const v = tsk();
  if (st.formula && Number.isFinite(v)) lines.push(`Mean skin temperature (${FORMULAS[st.formula].name}): ${v.toFixed(2)} °C`);
  const notes = [st.mode === 'smooth'
    ? `Colour between sites is interpolated along the skin (inverse-distance weighting${Number.isFinite(st.reach) ? `, up to ${Math.round(st.reach * 100)} cm from a site` : ''}).`
    : 'Only measured regions are coloured.'];
  if (st.mirrors.length) notes.push('Hollow markers are mirrored from the opposite side, not measured.');
  notes.push(`${st.unmeasured === 'black' ? 'Dark' : 'Grey'} skin has no data. Body: MakeHuman (CC0).`);
  return {
    title: $('fig-title').value.trim(),
    lines,
    panels,
    scale: { ...st.scale, unit: '°C' },
    note: notes.join(' '),
  };
}

function exportSVG() {
  if (!st.regions.length) return toast('Add some regions first.');
  const { svg } = buildFigure(figureSpec());
  download(new Blob([svg], { type: 'image/svg+xml' }), 'skinmap-figure.svg');
  toast('Downloaded skinmap-figure.svg');
}
function exportPNG() {
  if (!st.regions.length) return toast('Add some regions first.');
  const { svg, width, height } = buildFigure(figureSpec());
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = width * 3; c.height = height * 3;
    const ctx = c.getContext('2d');
    ctx.scale(3, 3);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    c.toBlob(b => { download(b, 'skinmap-figure.png'); toast('Downloaded skinmap-figure.png'); }, 'image/png');
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('PNG export failed in this browser. Use the SVG instead.'); };
  img.src = url;
}

// ---------------------------------------------------------------- example
async function loadExample() {
  st.regions = [];
  st.selected = null;
  for (const role of FORMULAS.iso8.roles) addSite(role.sites[0]);
  let text;
  try {
    text = await (await fetch('examples/heat-trial.csv')).text();
  } catch (_) {
    return toast('The example needs the page to be served over http (GitHub Pages or npx serve).');
  }
  st.fileName = 'heat-trial.csv (example)';
  st.sheets = [];
  st.formula = 'iso8';
  $('formula').value = 'iso8';
  setMode('smooth');
  setTable(parseDelimited(text));
  st.assign = autoAssign('iso8', st.regions);
  setT(rowAtSeconds(35 * 60));
  renderAll();
  toast('Example: simulated 65-minute heat trial, ISO 9886 8-site layout. Press play.');
}

// ---------------------------------------------------------------- wiring
function setMode(m) {
  st.mode = m;
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
}

document.querySelectorAll('[data-body]').forEach(b => b.addEventListener('click', () => switchBody(b.dataset.body)));
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { setMode(b.dataset.mode); recolour(); renderLegend(); }));
document.querySelectorAll('[data-unmeasured]').forEach(b => b.addEventListener('click', () => {
  st.unmeasured = b.dataset.unmeasured;
  document.querySelectorAll('[data-unmeasured]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
  recolour(); renderLegend();
}));
$('mirror').addEventListener('change', e => { st.mirror = e.target.checked; renderAll(); });
$('reach').addEventListener('change', e => { st.reach = e.target.value ? +e.target.value : Infinity; recolour(); renderLegend(); });
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => viewer.setView(b.dataset.view)));
$('example').addEventListener('click', loadExample);

$('add-presets').addEventListener('click', () => {
  const open = $('presets').hidden;
  $('presets').hidden = !open;
  $('add-presets').setAttribute('aria-expanded', String(open));
  if (open) renderPresetList();
});
document.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => {
  const keys = b.dataset.set === 'all' ? PRESET_KEYS : FORMULAS[b.dataset.set].roles.map(r => r.sites[0]);
  $('preset-list').querySelectorAll('input:not(:disabled)').forEach(i => { i.checked = keys.includes(i.value); });
}));
$('presets-add').addEventListener('click', () => {
  const keys = [...$('preset-list').querySelectorAll('input:checked:not(:disabled)')].map(i => i.value);
  if (!keys.length) return toast('Tick the sites you want first.');
  const added = keys.map(k => addSite(k)).filter(Boolean);
  if (st.table) {
    const m = autoMatch(unmatchedColumns(), added);
    for (const [h, id] of Object.entries(m)) st.regions.find(r => r.id === id).column = h;
  }
  if (st.formula) st.assign = autoAssign(st.formula, st.regions);
  $('presets').hidden = true;
  $('add-presets').setAttribute('aria-expanded', 'false');
  renderAll();
  toast(`Added ${added.length} site${added.length === 1 ? '' : 's'}.`);
});
$('tool-point').addEventListener('click', () => setTool('point'));
$('tool-paint').addEventListener('click', () => setTool('paint'));
$('brush-size').addEventListener('input', e => { st.brush = +e.target.value / 100; $('brush-out').textContent = `${e.target.value} cm`; });
$('erase').addEventListener('change', e => { st.erase = e.target.checked; });

$('file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(f); });
$('stage').addEventListener('dragover', e => e.preventDefault());
$('stage').addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
$('sheet').addEventListener('change', async e => {
  try { setTable((await readXlsx(st.fileBuf, +e.target.value)).rows); } catch (err) { toast(err.message); }
});
$('time-col').addEventListener('change', e => {
  st.timeCol = e.target.value;
  if (st.timeCol) { const i = st.table.headers.indexOf(st.timeCol); st.timeUnit = st.table.kinds[st.timeCol] === 'clock' ? 's' : (i === st.table.timeIndex ? st.table.timeUnit : 'min'); }
  else st.timeUnit = 'index';
  renderAll();
});
$('time-unit').addEventListener('change', e => { st.timeUnit = e.target.value; renderTimeline(); });
$('data-clear').addEventListener('click', () => { st.table = null; st.fileName = ''; for (const r of st.regions) r.column = null; setPlaying(false); renderAll(); });
$('create-from-cols').addEventListener('click', () => {
  let n = 0;
  const skipped = [];
  for (const h of unmatchedColumns()) {
    const key = presetForHeader(h, PRESET_KEYS.filter(k => !st.regions.some(r => r.siteKey === k)));
    if (key) { addSite(key, h); n++; } else skipped.push(h);
  }
  if (st.formula) st.assign = autoAssign(st.formula, st.regions);
  renderAll();
  toast(`Added ${n} site${n === 1 ? '' : 's'}${skipped.length ? `. Place these yourself: ${skipped.join(', ')}` : ''}.`);
});

for (const [k, m] of Object.entries(MAPS)) $('cmap').add(new Option(m.name, k));
$('cmap').addEventListener('change', e => { st.scale.map = e.target.value; recolour(); renderLegend(); renderRegions(); });
for (const id of ['cmin', 'cmax']) $(id).addEventListener('input', () => {
  const a = parseFloat($('cmin').value), b = parseFloat($('cmax').value);
  if (Number.isFinite(a) && Number.isFinite(b) && b > a) { st.scale.min = a; st.scale.max = b; recolour(); renderLegend(); renderRegions(); }
});
$('fit').addEventListener('click', () => { fitScale(false); recolour(); renderLegend(); renderRegions(); });
$('show-labels').addEventListener('change', e => { st.showLabels = e.target.checked; renderLabels(true); });

for (const [k, f] of Object.entries(FORMULAS)) $('formula').add(new Option(f.name, k));
$('formula').addEventListener('change', e => { st.formula = e.target.value; st.assign = st.formula ? autoAssign(st.formula, st.regions) : {}; renderFormula(); renderTimeline(); renderReadout(); });

$('play').addEventListener('click', () => setPlaying(!st.playing));
$('scrub').addEventListener('input', e => { setPlaying(false); setT((+e.target.value / 1000) * (st.table.rowCount - 1)); });
$('speed').addEventListener('change', e => { st.speed = +e.target.value; });
document.addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea')) return;
  if (e.code === 'Space' && st.table && st.table.rowCount > 1) { e.preventDefault(); setPlaying(!st.playing); }
  if (e.key === 'Escape' && st.tool !== 'rotate') setTool(st.tool);
});

$('export-png').addEventListener('click', exportPNG);
$('export-svg').addEventListener('click', exportSVG);

renderAll();
if (/[?&]example\b/.test(location.search)) loadExample();
window.SkinMap = { st, viewer, loadExample, setT, switchBody };
