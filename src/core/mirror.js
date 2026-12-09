// Mirroring: when a site is measured on one side only, show the same value on the other side.
// Mirrored regions are copies for display. They are always marked as mirrored, and they never
// feed the mean skin temperature formulas, which name the side they need.
import { mirrorKey } from './body.js';

/**
 * regions: [{ id, kind, siteKey, vertex, vertices: Set, radius, name, measured }]
 *   measured = the region has a value source (a data column or a typed value)
 * body: { positions, mirror }  mirror[v] = vertex at the mirror image of v
 * siteVertexOf(key) -> vertex; labelOf(key) -> label
 * Returns [{ sourceId, kind, siteKey?, vertex?, vertices?, radius, name }]
 */
export function mirrorPlan(regions, body, siteVertexOf, labelOf) {
  if (!body.mirror) return [];
  const P = body.positions, M = body.mirror;
  const out = [];
  const measured = regions.filter(r => r.measured);
  const near = (a, b, r) => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]) <= r;
  for (const r of measured) {
    if (r.kind === 'site') {
      const k = mirrorKey(r.siteKey);
      if (!k || measured.some(x => x.siteKey === k)) continue;
      out.push({ sourceId: r.id, kind: 'site', siteKey: k, vertex: siteVertexOf(k), radius: r.radius, name: labelOf(k) });
    } else if (r.kind === 'point') {
      if (Math.abs(P[3 * r.vertex]) < 0.03) continue; // on the midline: its mirror is itself
      const mv = M[r.vertex];
      if (measured.some(x => x !== r && x.kind !== 'paint' && near(x.vertex, mv, Math.max(r.radius, x.radius)))) continue;
      out.push({ sourceId: r.id, kind: 'point', vertex: mv, radius: r.radius, name: r.name });
    } else if (r.kind === 'paint' && r.vertices.size) {
      const mset = new Set();
      for (const v of r.vertices) mset.add(M[v]);
      let overlap = 0;
      for (const v of mset) if (r.vertices.has(v)) overlap++;
      if (overlap / mset.size > 0.5) continue; // painted across the midline already
      if (measured.some(x => x !== r && x.kind === 'paint' && [...mset].filter(v => x.vertices.has(v)).length / mset.size > 0.5)) continue;
      out.push({ sourceId: r.id, kind: 'paint', vertices: mset, radius: 0, name: r.name });
    }
  }
  return out;
}
