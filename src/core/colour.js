// Colour maps for temperature. Each is a list of [position 0..1, r, g, b] stops, interpolated in sRGB.

export const MAPS = {
  coolwarm: {
    name: 'Cool to hot (diverging)',
    // Moreland's smooth diverging blue–red
    stops: [[0, 59, 76, 192], [0.125, 98, 130, 234], [0.25, 141, 176, 254], [0.375, 184, 208, 249],
      [0.5, 221, 221, 221], [0.625, 245, 196, 173], [0.75, 244, 154, 123], [0.875, 222, 96, 77], [1, 180, 4, 38]],
  },
  bluered: {
    name: 'Blue to red (no white)',
    stops: [[0, 33, 52, 148], [0.25, 46, 128, 196], [0.5, 120, 180, 140], [0.75, 240, 160, 60], [1, 200, 30, 40]],
  },
  inferno: {
    name: 'Thermal (inferno)',
    stops: [[0, 0, 0, 4], [0.14, 31, 12, 72], [0.29, 85, 15, 109], [0.43, 136, 34, 106], [0.57, 186, 54, 85],
      [0.71, 227, 89, 51], [0.86, 249, 140, 10], [1, 252, 255, 164]],
  },
  viridis: {
    name: 'Viridis',
    stops: [[0, 68, 1, 84], [0.14, 70, 50, 126], [0.29, 54, 92, 141], [0.43, 39, 127, 142], [0.57, 31, 161, 135],
      [0.71, 74, 193, 109], [0.86, 160, 218, 57], [1, 253, 231, 37]],
  },
};

export const NEUTRAL = [214, 219, 226]; // skin with no value
export const BLACKOUT = [38, 42, 50];  // skin with no value, blacked out

/** t in 0..1 -> [r, g, b] 0..255 */
export function sample(mapKey, t) {
  const st = (MAPS[mapKey] || MAPS.coolwarm).stops;
  if (!(t >= 0)) t = 0; else if (t > 1) t = 1;
  for (let i = 1; i < st.length; i++) {
    if (t <= st[i][0]) {
      const a = st[i - 1], b = st[i];
      const u = (t - a[0]) / (b[0] - a[0] || 1);
      return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u];
    }
  }
  const z = st[st.length - 1];
  return [z[1], z[2], z[3]];
}

/** value -> [r, g, b] 0..255; NaN -> neutral */
export function colourFor(value, scale) {
  if (!Number.isFinite(value)) return NEUTRAL;
  const t = (value - scale.min) / ((scale.max - scale.min) || 1);
  return sample(scale.map, t);
}

export function cssColour(rgb) {
  return `rgb(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])})`;
}

/** Tidy tick values for a colour bar. */
export function ticks(min, max, target = 5) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || 10 * p;
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
