// Mean skin temperature formulas.
// Each role names a measurement site, its weight, and the preset sites that fit it (first = default).
//
// ISO 9886:2004 weights, as tabulated in PMC5585347 (Table 1).
// Ramanathan (1964) J Appl Physiol 19:531: 0.3 chest + 0.3 upper arm + 0.2 thigh + 0.2 leg.

export const FORMULAS = {
  ramanathan4: {
    name: 'Ramanathan 4-site',
    cite: 'Ramanathan NL (1964) J Appl Physiol 19:531–533',
    roles: [
      { key: 'chest', label: 'Chest', weight: 0.3, sites: ['chest_R', 'chest_L'] },
      { key: 'arm', label: 'Upper arm', weight: 0.3, sites: ['upperarm_R', 'upperarm_L'] },
      { key: 'thigh', label: 'Thigh', weight: 0.2, sites: ['thigh_R', 'thigh_L'] },
      { key: 'leg', label: 'Calf (leg)', weight: 0.2, sites: ['calf_R', 'calf_L', 'shin_R', 'shin_L'] },
    ],
  },
  iso8: {
    name: 'ISO 9886, 8-site',
    cite: 'ISO 9886:2004',
    roles: [
      { key: 'forehead', label: 'Forehead', weight: 0.07, sites: ['forehead'] },
      { key: 'scapula', label: 'Right scapula', weight: 0.175, sites: ['scapula_R'] },
      { key: 'chest', label: 'Left upper chest', weight: 0.175, sites: ['chest_L'] },
      { key: 'upperarm', label: 'Right upper arm', weight: 0.07, sites: ['upperarm_R'] },
      { key: 'lowerarm', label: 'Left lower arm', weight: 0.07, sites: ['forearm_L'] },
      { key: 'hand', label: 'Left hand', weight: 0.05, sites: ['hand_L'] },
      { key: 'thigh', label: 'Right anterior thigh', weight: 0.19, sites: ['thigh_R'] },
      { key: 'calf', label: 'Left calf', weight: 0.2, sites: ['calf_L'] },
    ],
  },
  iso4: {
    name: 'ISO 9886, 4-site',
    cite: 'ISO 9886:2004',
    roles: [
      { key: 'neck', label: 'Neck', weight: 0.28, sites: ['neck'] },
      { key: 'scapula', label: 'Right scapula', weight: 0.28, sites: ['scapula_R'] },
      { key: 'hand', label: 'Left hand', weight: 0.16, sites: ['hand_L'] },
      { key: 'shin', label: 'Right shin', weight: 0.28, sites: ['shin_R'] },
    ],
  },
};

/**
 * Pick a region for each role: a region placed on one of the role's preset sites, preferring the
 * first listed. regions: [{ id, siteKey }]. Returns { roleKey: regionId | null }.
 */
export function autoAssign(formulaKey, regions) {
  const f = FORMULAS[formulaKey];
  const out = {};
  const used = new Set();
  for (const role of f.roles) {
    let id = null;
    for (const s of role.sites) {
      const r = regions.find(x => x.siteKey === s && !used.has(x.id));
      if (r) { id = r.id; break; }
    }
    // fall back to the same site on either side
    if (id == null) {
      const base = role.sites[0].split('_')[0];
      const r = regions.find(x => x.siteKey && x.siteKey.split('_')[0] === base && !used.has(x.id));
      if (r) id = r.id;
    }
    out[role.key] = id;
    if (id != null) used.add(id);
  }
  return out;
}

/** Weighted mean. valueOf(regionId) -> number. Returns NaN unless every role has a finite value. */
export function compute(formulaKey, assignment, valueOf) {
  const f = FORMULAS[formulaKey];
  let sum = 0;
  for (const role of f.roles) {
    const id = assignment[role.key];
    const v = id == null ? NaN : valueOf(id);
    if (!Number.isFinite(v)) return NaN;
    sum += role.weight * v;
  }
  return sum;
}

export function weightsSum(formulaKey) {
  return FORMULAS[formulaKey].roles.reduce((s, r) => s + r.weight, 0);
}
