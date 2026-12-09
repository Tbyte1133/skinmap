// Distances along the skin, and turning region values into a value per vertex.
//
// Straight-line distance would leak colour across gaps (from the inner arm onto the torso,
// from one thigh to the other). Distances here are measured along the mesh surface with
// Dijkstra's algorithm over the mesh edges, which follows the skin.

/** Edge graph in compressed form: for vertex v, neighbours are nbr[start[v]..start[v+1]) with lengths len[]. */
export function buildGraph(positions, indices) {
  const n = positions.length / 3;
  const pairs = new Map();
  const key = (a, b) => (a < b ? a * n + b : b * n + a);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    pairs.set(key(a, b), [a, b]); pairs.set(key(b, c), [b, c]); pairs.set(key(c, a), [c, a]);
  }
  const deg = new Uint32Array(n + 1);
  for (const [a, b] of pairs.values()) { deg[a]++; deg[b]++; }
  const start = new Uint32Array(n + 1);
  for (let v = 0; v < n; v++) start[v + 1] = start[v] + deg[v];
  const fill = start.slice(0, n);
  const nbr = new Uint32Array(start[n]);
  const len = new Float32Array(start[n]);
  for (const [a, b] of pairs.values()) {
    const dx = positions[3 * a] - positions[3 * b], dy = positions[3 * a + 1] - positions[3 * b + 1], dz = positions[3 * a + 2] - positions[3 * b + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    nbr[fill[a]] = b; len[fill[a]++] = d;
    nbr[fill[b]] = a; len[fill[b]++] = d;
  }
  return { n, start, nbr, len };
}

/**
 * Multi-source Dijkstra. sources: iterable of vertex indices (distance 0).
 * maxDist: stop expanding beyond this (Infinity for the whole body).
 * Returns Float32Array of distances (Infinity where not reached).
 */
export function geodesic(graph, sources, maxDist = Infinity) {
  const { n, start, nbr, len } = graph;
  const dist = new Float32Array(n).fill(Infinity);
  // binary heap of (dist, vertex)
  let hd = new Float32Array(1024), hv = new Uint32Array(1024), size = 0;
  const push = (d, v) => {
    if (size === hd.length) { const d2 = new Float32Array(size * 2); d2.set(hd); hd = d2; const v2 = new Uint32Array(size * 2); v2.set(hv); hv = v2; }
    let i = size++;
    while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hd[i] = hd[p]; hv[i] = hv[p]; i = p; }
    hd[i] = d; hv[i] = v;
  };
  const pop = () => {
    const d0 = hd[0], v0 = hv[0];
    const d = hd[--size], v = hv[size];
    let i = 0;
    while (true) {
      let c = 2 * i + 1;
      if (c >= size) break;
      if (c + 1 < size && hd[c + 1] < hd[c]) c++;
      if (hd[c] >= d) break;
      hd[i] = hd[c]; hv[i] = hv[c]; i = c;
    }
    hd[i] = d; hv[i] = v;
    return [d0, v0];
  };
  for (const s of sources) { if (dist[s] !== 0) { dist[s] = 0; push(0, s); } }
  while (size) {
    const [d, v] = pop();
    if (d > dist[v]) continue;
    for (let k = start[v]; k < start[v + 1]; k++) {
      const u = nbr[k], nd = d + len[k];
      if (nd < dist[u] && nd <= maxDist) { dist[u] = nd; push(nd, u); }
    }
  }
  return dist;
}

/**
 * Value per vertex from region values.
 * regions: [{ dist: Float32Array (distance from the region's source), inside: (vertexDist) => bool }]
 * values:  number per region (NaN = no value right now)
 * mode:
 *   'solid'  each vertex inside a region takes that region's value (nearest region wins where
 *            regions overlap); everything else is NaN (drawn as neutral skin)
 *   'smooth' inverse-distance weighting along the skin (power 2) from every region with a value,
 *            so the whole body is coloured; within a region the value is exact.
 *            opts.maxDist limits how far along the skin values spread (default: whole body)
 * Returns Float32Array (NaN = no value).
 */
export function vertexValues(n, regions, values, mode, opts = {}) {
  const out = new Float32Array(n).fill(NaN);
  const live = [];
  for (let r = 0; r < regions.length; r++) if (Number.isFinite(values[r]) && regions[r].dist) live.push(r);
  if (!live.length) return out;
  // opts.alpha (optional Float32Array): 1 well inside the coloured area, falling to 0 over the last
  // `fade` metres at its edge, so the border with uncoloured skin is smooth instead of stepped
  const alpha = opts.alpha, fade = opts.fade ?? 0.012;
  if (alpha) alpha.fill(0);
  if (mode === 'solid') {
    const best = new Float32Array(n).fill(Infinity);
    for (const r of live) {
      const { dist, radius } = regions[r];
      const edge = radius > 0 ? Math.min(fade, radius * 0.5) : 0;
      for (let v = 0; v < n; v++) {
        const d = dist[v];
        if (d <= radius && d < best[v]) { best[v] = d; out[v] = values[r]; }
        if (alpha && d <= radius) alpha[v] = Math.max(alpha[v], edge > 0 ? Math.min(1, (radius - d) / edge + 0.25) : 1);
      }
    }
    return out;
  }
  const p = opts.power || 2;
  const eps = 1e-4;
  const reach = opts.maxDist ?? Infinity; // skin further than this from every site stays unmeasured
  for (let v = 0; v < n; v++) {
    let num = 0, den = 0, exact = NaN, near = Infinity;
    for (const r of live) {
      const d = regions[r].dist[v];
      if (d < near) near = d;
      if (!(d < Infinity)) continue;
      if (d <= (regions[r].core || 0)) { exact = values[r]; break; }
      const w = 1 / Math.pow(d + eps, p);
      num += w * values[r]; den += w;
    }
    out[v] = Number.isFinite(exact) ? exact : den > 0 && near <= reach ? num / den : NaN;
    if (alpha && Number.isFinite(out[v])) alpha[v] = Number.isFinite(reach) ? Math.min(1, (reach - near) / (fade * 2) + 0.25) : 1;
  }
  return out;
}
