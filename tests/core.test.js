// Run with: npm test   (Node 18+, no dependencies)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDelimited, buildTable, toNumber, clockToSeconds, valueColumns, autoMatch, classifyName, presetForHeader, toMinutes } from '../src/core/data.js';
import { readXlsx } from '../src/core/xlsx.js';
import { buildGraph, geodesic, vertexValues } from '../src/core/surface.js';
import { sample, colourFor, ticks, NEUTRAL } from '../src/core/colour.js';
import { FORMULAS, autoAssign, compute, weightsSum } from '../src/core/mst.js';
import { BODIES } from '../src/bodies.js';
import { decodeBody, PRESET_KEYS } from '../src/core/body.js';
import { spread, buildFigure } from '../src/figure.js';
import { mirrorPlan } from '../src/core/mirror.js';
import { mirrorKey, siteVertex } from '../src/core/body.js';

let failures = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const here = p => new URL(p, import.meta.url);

test('CSV: delimiter detection, quotes, decimal commas, BOM', () => {
  const rows = parseDelimited('﻿Time;Chest;Note\n0;33,5;"a; ""b"""\n1;33,7;x\n');
  assert.deepEqual(rows[1], ['0', '33,5', 'a; "b"']);
  assert.equal(toNumber('33,5'), 33.5);
  assert.equal(toNumber('34.2 °C'), 34.2);
  assert.ok(Number.isNaN(toNumber('NA')));
});

test('time: clock strings become seconds, midnight rollover handled', () => {
  assert.equal(clockToSeconds('1:02:03'), 3723);
  assert.equal(clockToSeconds('2026-12-09 10:00:30'), 36030);
  const t = buildTable([['Time', 'Chest'], ['23:59:30', '33'], ['00:00:30', '34']]);
  assert.equal(t.timeUnit, 's');
  assert.deepEqual(Array.from(t.columns.Time), [0, 60]);
});

test('example trial: time column in minutes, 8 site columns', () => {
  const t = buildTable(parseDelimited(readFileSync(here('../examples/heat-trial.csv'), 'utf8')));
  assert.equal(t.headers[t.timeIndex], 'Time (min)');
  assert.equal(t.timeUnit, 'min');
  assert.equal(valueColumns(t).length, 8);
  assert.equal(t.rowCount, 131);
  assert.equal(toMinutes(90, 's'), 1.5);
});

test('xlsx: reads values, shared strings, time-formatted cells and sheet names without libraries', async () => {
  const buf = readFileSync(here('fixtures/trial.xlsx'));
  const x = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.deepEqual(x.sheets, ['Trial 1', 'Second']);
  assert.deepEqual(x.rows[0], ['Clock', 'Chest (L)', 'Calf L', 'Note']);
  assert.equal(x.rows[1][0], '09:58:00');
  assert.equal(x.rows[1][3], 'start & "go"');
  assert.equal(typeof x.rows[1][1], 'number');
  const t = buildTable(x.rows);
  assert.equal(t.headers[t.timeIndex], 'Clock');
  assert.deepEqual(Array.from(t.columns.Clock).slice(0, 5), [0, 30, 60, 90, 120]);
  const second = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), 1);
  assert.deepEqual(second.rows, [['x'], [1]]);
});

test('names: synonyms and sides', () => {
  assert.deepEqual(classifyName('Gastrocnemius (L)'), { site: 'calf', side: 'L' });
  assert.deepEqual(classifyName('R deltoid'), { site: 'upperarm', side: 'R' });
  assert.deepEqual(classifyName('Shoulder blade right'), { site: 'scapula', side: 'R' });
  assert.deepEqual(classifyName('Lower back'), { site: 'lowerback', side: null });
  assert.equal(classifyName('Heart rate'), null);
  assert.equal(presetForHeader('Chest', PRESET_KEYS), 'chest_L');
  assert.equal(presetForHeader('Calf R', PRESET_KEYS), 'calf_R');
  assert.equal(presetForHeader('Forehead', PRESET_KEYS), 'forehead');
});

test('auto-match: columns pair with regions, sides respected, each region used once', () => {
  const regions = [{ id: 1, name: 'Calf, left', siteKey: 'calf_L' }, { id: 2, name: 'Calf, right', siteKey: 'calf_R' }, { id: 3, name: 'My chest', siteKey: null }];
  const m = autoMatch(['Calf R', 'Calf L', 'Chest', 'HR'], regions);
  assert.deepEqual(m, { 'Calf R': 2, 'Calf L': 1, Chest: 3 });
});

test('bodies: both decode, are one connected surface, and every preset site is on the mesh', () => {
  for (const sex of ['male', 'female']) {
    const b = decodeBody(BODIES[sex]);
    assert.equal(b.positions.length / 3, BODIES[sex].mesh.count);
    const g = buildGraph(b.positions, b.indices);
    const d = geodesic(g, [0]);
    assert.ok(d.every(Number.isFinite), `${sex}: mesh has disconnected parts`);
    assert.equal(BODIES[sex].sites.length, PRESET_KEYS.length);
    for (const s of BODIES[sex].sites) assert.ok(s.vertex >= 0 && s.vertex < g.n);
    const h = b.max[1] - b.min[1];
    assert.ok(h > 1.5 && h < 1.9, `${sex} height ${h}`);
  }
});

test('geodesic: skin distance is longer than straight-line across a gap (hand to thigh)', () => {
  const b = decodeBody(BODIES.male);
  const g = buildGraph(b.positions, b.indices);
  const site = k => BODIES.male.sites.find(s => s.key === k).vertex;
  const hand = site('hand_L'), thigh = site('thigh_L');
  const d = geodesic(g, [hand]);
  const p = b.positions, e = Math.hypot(p[3 * hand] - p[3 * thigh], p[3 * hand + 1] - p[3 * thigh + 1], p[3 * hand + 2] - p[3 * thigh + 2]);
  assert.ok(d[thigh] > e * 1.5, `geodesic ${d[thigh].toFixed(3)} vs straight ${e.toFixed(3)}`);
  const capped = geodesic(g, [hand], 0.05);
  assert.ok(capped.filter(Number.isFinite).length < g.n / 20);
});

test('vertex values: solid fills only inside regions, smooth covers everything and is exact at sites', () => {
  const b = decodeBody(BODIES.male);
  const g = buildGraph(b.positions, b.indices);
  const site = k => BODIES.male.sites.find(s => s.key === k).vertex;
  const regs = ['chest_L', 'calf_L'].map(k => ({ dist: geodesic(g, [site(k)]), radius: 0.05, core: 0 }));
  const solid = vertexValues(g.n, regs, [36, 32], 'solid');
  assert.equal(solid[site('chest_L')], 36);
  const covered = solid.filter(Number.isFinite).length;
  assert.ok(covered > 20 && covered < g.n * 0.05);
  const smooth = vertexValues(g.n, regs, [36, 32], 'smooth');
  assert.ok(smooth.every(Number.isFinite));
  assert.equal(smooth[site('calf_L')], 32);
  const fh = smooth[site('forehead')], foot = smooth[site('foot_L')];
  assert.ok(fh > 34 && foot < 34, `head ${fh} should lean to chest, foot ${foot} to calf`);
  const one = vertexValues(g.n, regs, [36, NaN], 'smooth');
  assert.ok(one.every(v => v === 36), 'a missing value drops out instead of breaking the map');
});

test('colour: endpoints, clamping, neutral for missing, tidy ticks', () => {
  assert.deepEqual(sample('coolwarm', 0), [59, 76, 192]);
  assert.deepEqual(sample('coolwarm', 2), [180, 4, 38]);
  assert.deepEqual(colourFor(NaN, { map: 'coolwarm', min: 28, max: 38 }), NEUTRAL);
  assert.deepEqual(ticks(28, 38), [28, 30, 32, 34, 36, 38]);
  assert.deepEqual(ticks(33.2, 36.9, 4), [34, 35, 36]);
  assert.deepEqual(ticks(33, 37, 8), [33, 33.5, 34, 34.5, 35, 35.5, 36, 36.5, 37]);
});

test('mean skin temperature: weights sum to 1 and match a hand calculation', () => {
  for (const k of Object.keys(FORMULAS)) assert.ok(Math.abs(weightsSum(k) - 1) < 1e-9, k);
  const regions = ['chest_L', 'upperarm_R', 'thigh_R', 'calf_L'].map((k, i) => ({ id: i + 1, siteKey: k }));
  const a = autoAssign('ramanathan4', regions);
  assert.deepEqual(a, { chest: 1, arm: 2, thigh: 3, leg: 4 });
  const vals = { 1: 35, 2: 34, 3: 33, 4: 32 };
  assert.ok(Math.abs(compute('ramanathan4', a, id => vals[id]) - (0.3 * 35 + 0.3 * 34 + 0.2 * 33 + 0.2 * 32)) < 1e-12);
  assert.ok(Number.isNaN(compute('iso8', autoAssign('iso8', regions), id => vals[id])), 'missing sites give no value, not a wrong one');
});

test('figure: labels never overlap and stay inside the panel; SVG is well formed', () => {
  const ys = spread([100, 102, 104, 300, 499], 14, 10, 500);
  const sorted = ys.slice().sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 14 - 1e-9);
  assert.ok(Math.max(...ys) <= 500 && Math.min(...ys) >= 10);
  const f = buildFigure({ title: 'A & B', lines: ['x'], panels: [{ label: 'Front', url: 'data:,', width: 600, height: 1080, points: [{ x: 100, y: 200, text: 'Chest <L>' }] }], scale: { map: 'coolwarm', min: 30, max: 36 } });
  assert.ok(f.svg.startsWith('<svg') && f.svg.endsWith('</svg>') && !/NaN|undefined/.test(f.svg));
  assert.ok(f.svg.includes('A &amp; B') && f.svg.includes('Chest &lt;L&gt;'));
});

test('mirror map: symmetric body, left sites map onto right sites', () => {
  const b = decodeBody(BODIES.male);
  let fixed = 0;
  for (let v = 0; v < b.mirror.length; v++) if (b.mirror[b.mirror[v]] === v) fixed++;
  assert.ok(fixed / b.mirror.length > 0.98, `mirror of mirror returns home for ${(100 * fixed / b.mirror.length).toFixed(1)}%`);
  const P = b.positions;
  for (const k of PRESET_KEYS.filter(k => k.endsWith('_L'))) {
    const m = b.mirror[siteVertex('male', k)], r = siteVertex('male', mirrorKey(k));
    const d = Math.hypot(P[3 * m] - P[3 * r], P[3 * m + 1] - P[3 * r + 1], P[3 * m + 2] - P[3 * r + 2]);
    assert.ok(d < 0.03, `${k}: mirrored site is ${(d * 100).toFixed(1)} cm from ${mirrorKey(k)}`);
  }
});

test('mirror plan: copies only one-sided measured sites, never midline or already-paired ones', () => {
  const b = decodeBody(BODIES.male);
  const site = k => ({ id: k, kind: 'site', siteKey: k, vertex: siteVertex('male', k), radius: 0.05, measured: true });
  const regions = [site('calf_L'), site('chest_L'), site('chest_R'), site('forehead'), { ...site('thigh_R'), measured: false }];
  const plan = mirrorPlan(regions, b, k => siteVertex('male', k), k => k);
  assert.deepEqual(plan.map(p => p.siteKey).sort(), ['calf_R']);
  const mid = { id: 'p', kind: 'point', vertex: siteVertex('male', 'forehead'), radius: 0.05, measured: true };
  const off = { id: 'q', kind: 'point', vertex: siteVertex('male', 'hand_L'), radius: 0.05, measured: true };
  const plan2 = mirrorPlan([mid, off], b, k => siteVertex('male', k), k => k);
  assert.deepEqual(plan2.map(p => p.sourceId), ['q']);
});

test('smooth spread limit leaves distant skin unmeasured', () => {
  const b = decodeBody(BODIES.male);
  const g = buildGraph(b.positions, b.indices);
  const regs = [{ dist: geodesic(g, [siteVertex('male', 'chest_L')]), radius: 0.05, core: 0 }];
  const all = vertexValues(g.n, regs, [35], 'smooth');
  const near = vertexValues(g.n, regs, [35], 'smooth', { maxDist: 0.2 });
  assert.ok(all.every(Number.isFinite));
  assert.ok(Number.isNaN(near[siteVertex('male', 'foot_L')]) && near[siteVertex('male', 'chest_L')] === 35);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ok  ' + name); }
  catch (e) { failures++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}
console.log(failures ? `\n${failures} test(s) failed` : '\nall tests passed');
process.exit(failures ? 1 : 0);
