// Decoding the built-in bodies and moving regions between them.
import { BODIES } from '../bodies.js';

function bytes(b64) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}

/** { positions: Float32Array, indices: Uint32Array, min, max, height } */
export function decodeBody(entry) {
  const m = entry.mesh;
  const q = new Uint16Array(bytes(m.positions));
  const positions = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) {
    const a = i % 3;
    positions[i] = m.min[a] + (q[i] / 65535) * (m.max[a] - m.min[a]);
  }
  const indices = Uint32Array.from(new Uint16Array(bytes(m.indices)));
  const mirror = m.mirror ? new Uint16Array(bytes(m.mirror)) : null;
  return { positions, indices, mirror, min: m.min, max: m.max, height: m.max[1] - m.min[1], width: m.max[0] - m.min[0] };
}

export const PRESET_KEYS = BODIES.male.sites.map(s => s.key);
export const PRESET_LABELS = Object.fromEntries(BODIES.male.sites.map(s => [s.key, s.label]));

/** Groups for the preset picker, in head-to-toe order. */
export const PRESET_GROUPS = [
  ['Head and trunk', ['forehead', 'neck', 'chest_L', 'chest_R', 'scapula_L', 'scapula_R', 'abdomen', 'lowerback']],
  ['Arms', ['upperarm_L', 'upperarm_R', 'forearm_L', 'forearm_R', 'hand_L', 'hand_R']],
  ['Legs', ['thigh_L', 'thigh_R', 'hamstring_L', 'hamstring_R', 'shin_L', 'shin_R', 'calf_L', 'calf_R', 'foot_L', 'foot_R']],
];

export function siteVertex(sex, key) {
  const s = BODIES[sex].sites.find(x => x.key === key);
  return s ? s.vertex : -1;
}

/** The mirrored counterpart of a preset site key: chest_L <-> chest_R; midline sites have none. */
export function mirrorKey(key) {
  if (/_L$/.test(key)) return key.slice(0, -1) + 'R';
  if (/_R$/.test(key)) return key.slice(0, -1) + 'L';
  return null;
}

/**
 * Map vertices from one body to the other by position, after scaling for height, so clicked
 * points and painted regions follow a body switch. Uses a coarse spatial grid for speed.
 */
export function makeVertexMapper(from, to) {
  // both built-in bodies come from the same MakeHuman base mesh, so vertex v is the same spot on each
  if (from.positions.length === to.positions.length) return v => v;
  const sy = to.height / from.height;
  const cell = 0.03;
  const grid = new Map();
  const n = to.positions.length / 3;
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let v = 0; v < n; v++) {
    const k = key(to.positions[3 * v], to.positions[3 * v + 1], to.positions[3 * v + 2]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(v);
  }
  return function map(v) {
    const x = from.positions[3 * v] * sy, y = (from.positions[3 * v + 1] - from.min[1]) * sy + to.min[1], z = from.positions[3 * v + 2] * sy;
    let best = -1, bd = Infinity;
    for (let r = 1; r <= 4 && best < 0; r++) {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        const list = grid.get(`${cx + i},${cy + j},${cz + k}`);
        if (!list) continue;
        for (const u of list) {
          const d = (to.positions[3 * u] - x) ** 2 + (to.positions[3 * u + 1] - y) ** 2 + (to.positions[3 * u + 2] - z) ** 2;
          if (d < bd) { bd = d; best = u; }
        }
      }
    }
    return best;
  };
}
