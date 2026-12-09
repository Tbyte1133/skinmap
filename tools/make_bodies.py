"""
Build SkinMap's two mannequins (male, female) from scratch.

Each body is a signed distance field: a smooth union of ellipsoids and tapered
capsules placed on a simple skeleton. Marching cubes turns it into a mesh, which is
smoothed, decimated and written to src/bodies.js as compact base64 buffers. The
same skeleton gives the preset skin-site positions, so sites land in the same
anatomical spot on both bodies.

Units are metres. y is up, the body faces +z, and the body's left side is +x.

    pip install numpy scikit-image trimesh fast-simplification
    python tools/make_bodies.py
"""
import base64
import json
import math
import os

import numpy as np
import trimesh
from skimage import measure

VOX = 0.0045  # grid spacing (m)

# ---------------------------------------------------------------- SDF primitives

def ellipsoid(p, c, r):
    q = (p - np.asarray(c, np.float32)) / np.asarray(r, np.float32)
    k0 = np.linalg.norm(q, axis=1)
    k1 = np.linalg.norm(q / np.asarray(r, np.float32), axis=1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)


def round_cone(p, a, b, r1, r2):
    """Capsule whose radius tapers from r1 at a to r2 at b (Inigo Quilez)."""
    a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
    ba = b - a
    l2 = float(ba @ ba)
    rr = r1 - r2
    a2 = l2 - rr * rr
    il2 = 1.0 / l2
    pa = p - a
    y = pa @ ba
    z = y - l2
    v = pa * l2 - np.outer(y, ba)
    x2 = np.einsum('ij,ij->i', v, v)
    y2 = y * y * l2
    z2 = z * z * l2
    k = math.copysign(1.0, rr) * rr * rr * x2
    d_mid = (np.sqrt(np.maximum(x2 * a2 * il2, 0)) + y * rr) * il2 - r1
    d_b = np.sqrt(x2 + z2) * il2 - r2
    d_a = np.sqrt(x2 + y2) * il2 - r1
    out = np.where(np.sign(y) * a2 * y2 < k, d_a, d_mid)
    out = np.where(np.sign(z) * a2 * z2 > k, d_b, out)
    return out


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25

# ---------------------------------------------------------------- body plans

def lerp(a, b, t):
    return [a[i] + (b[i] - a[i]) * t for i in range(3)]


def plan(sex):
    """Skeleton landmarks and shape sizes. Female is a separate set of proportions,
    not just a scaled male."""
    if sex == 'male':
        s = dict(
            head=(0, 1.655, 0.005), head_r=(0.077, 0.108, 0.097),
            jaw=(0, 1.585, 0.028), jaw_r=(0.058, 0.055, 0.066),
            neck_a=(0, 1.43, -0.012), neck_b=(0, 1.57, 0.0), neck_r=(0.062, 0.052),
            yoke=(0, 1.385, -0.012), yoke_r=(0.19, 0.07, 0.092),
            chest=(0, 1.305, 0.004), chest_r=(0.165, 0.14, 0.105),
            front=[((0.075, 1.30, 0.055), (0.082, 0.062, 0.052))],
            waist=(0, 1.14, 0.008), waist_r=(0.138, 0.15, 0.096),
            pelvis=(0, 0.98, 0.0), pelvis_r=(0.148, 0.10, 0.1),
            glute=(0.066, 0.92, -0.048), glute_r=(0.074, 0.085, 0.066),
            shoulder=(0.193, 1.385, -0.006), delt_r=(0.062, 0.066, 0.062),
            arm_len=(0.285, 0.25), arm_ang=(19, 21), arm_r=(0.05, 0.04, 0.043, 0.03),
            hip=(0.09, 0.93, 0.0), knee=(0.1, 0.51, 0.006), ankle=(0.105, 0.085, -0.02),
            thigh_r=(0.091, 0.058), shin_r=(0.052, 0.033),
            quad_r=(0.07, 0.15, 0.06), calf_r=(0.052, 0.11, 0.05),
            foot_r=(0.045, 0.035, 0.115), k=0.034,
        )
    else:
        s = dict(
            head=(0, 1.545, 0.005), head_r=(0.072, 0.102, 0.092),
            jaw=(0, 1.478, 0.026), jaw_r=(0.052, 0.05, 0.06),
            neck_a=(0, 1.33, -0.012), neck_b=(0, 1.465, 0.0), neck_r=(0.052, 0.045),
            yoke=(0, 1.29, -0.014), yoke_r=(0.165, 0.062, 0.085),
            chest=(0, 1.215, 0.0), chest_r=(0.148, 0.13, 0.098),
            front=[((0.072, 1.19, 0.066), (0.068, 0.062, 0.058))],
            waist=(0, 1.065, 0.004), waist_r=(0.118, 0.13, 0.088),
            pelvis=(0, 0.925, -0.004), pelvis_r=(0.158, 0.104, 0.104),
            glute=(0.07, 0.868, -0.05), glute_r=(0.078, 0.086, 0.07),
            shoulder=(0.17, 1.29, -0.008), delt_r=(0.05, 0.056, 0.054),
            arm_len=(0.265, 0.235), arm_ang=(20, 22), arm_r=(0.043, 0.034, 0.037, 0.026),
            hip=(0.095, 0.875, 0.0), knee=(0.095, 0.475, 0.008), ankle=(0.098, 0.078, -0.018),
            thigh_r=(0.092, 0.054), shin_r=(0.047, 0.03),
            quad_r=(0.068, 0.145, 0.058), calf_r=(0.048, 0.1, 0.047),
            foot_r=(0.04, 0.032, 0.105), k=0.036,
        )
    # derived arm joints, both sides
    for side, sx in (('L', 1), ('R', -1)):
        S = list(s['shoulder']); S[0] *= sx
        a1, a2 = [math.radians(a) for a in s['arm_ang']]
        E = [S[0] + sx * s['arm_len'][0] * math.sin(a1), S[1] - s['arm_len'][0] * math.cos(a1), S[2] - 0.004]
        W = [E[0] + sx * s['arm_len'][1] * math.sin(a2), E[1] - s['arm_len'][1] * math.cos(a2), E[2] + 0.02]
        d = np.array(W) - np.array(E); d = d / np.linalg.norm(d)
        s['S' + side], s['E' + side], s['W' + side], s['adir' + side] = S, E, W, d.tolist()
        for j in ('hip', 'knee', 'ankle'):
            p = list(s[j]); p[0] *= sx
            s[j + side] = p
    return s


def body_sdf(p, s):
    k = s['k']
    d = ellipsoid(p, s['head'], s['head_r'])
    d = smin(d, ellipsoid(p, s['jaw'], s['jaw_r']), 0.03)
    hx, hy, hz = s['head']; hr = s['head_r']
    d = smin(d, ellipsoid(p, (0, hy - 0.012, hz + hr[2] * 0.98), (0.011, 0.022, 0.016)), 0.012)  # nose
    for sx in (1, -1):
        d = smin(d, ellipsoid(p, (sx * hr[0] * 0.98, hy - 0.005, hz - 0.012), (0.012, 0.03, 0.02)), 0.01)  # ears
    d = smin(d, round_cone(p, s['neck_a'], s['neck_b'], *s['neck_r']), 0.03)
    for key in ('yoke', 'chest', 'waist', 'pelvis'):
        d = smin(d, ellipsoid(p, s[key], s[key + '_r']), k * 2.0)
    for sx in (1, -1):
        for c, r in s['front']:
            d = smin(d, ellipsoid(p, (sx * c[0], c[1], c[2]), r), k * 0.9)
        g = s['glute']
        d = smin(d, ellipsoid(p, (sx * g[0], g[1], g[2]), s['glute_r']), k)
    for side in ('L', 'R'):
        S, E, W, ad = s['S' + side], s['E' + side], s['W' + side], np.array(s['adir' + side])
        ar = s['arm_r']
        d = smin(d, ellipsoid(p, S, s['delt_r']), k)
        d = smin(d, round_cone(p, S, E, ar[0], ar[1]), k)
        d = smin(d, round_cone(p, E, lerp(E, W, 0.45), ar[2], ar[2] * 0.92), 0.025)
        d = smin(d, round_cone(p, E, W, ar[1] * 0.95, ar[3]), 0.02)
        # mitten hand: palm faces the thigh, so the hand is thin in x
        Wp = np.array(W)
        sc = ar[3] / 0.03
        palm = Wp + ad * 0.05 * sc
        d = smin(d, ellipsoid(p, palm, (0.019 * sc, 0.052 * sc, 0.043 * sc)), 0.02)
        d = smin(d, ellipsoid(p, Wp + ad * 0.12 * sc, (0.016 * sc, 0.048 * sc, 0.038 * sc)), 0.02)
        d = smin(d, round_cone(p, Wp + ad * 0.03 * sc + np.array([0, 0, 0.028 * sc]),
                               Wp + ad * 0.085 * sc + np.array([0, 0, 0.05 * sc]), 0.012 * sc, 0.0095 * sc), 0.012)
        Hp, K, A = s['hip' + side], s['knee' + side], s['ankle' + side]
        sx = 1 if side == 'L' else -1
        d = smin(d, round_cone(p, Hp, K, *s['thigh_r']), k)
        d = smin(d, ellipsoid(p, (K[0] - sx * 0.003, (Hp[1] + K[1]) / 2 - 0.02, 0.028), s['quad_r']), k)
        d = smin(d, ellipsoid(p, (K[0], K[1], K[2] + 0.015), (0.05, 0.05, 0.045)), 0.03)
        d = smin(d, round_cone(p, K, A, *s['shin_r']), 0.03)
        d = smin(d, ellipsoid(p, (K[0], K[1] - 0.15, K[2] - 0.035), s['calf_r']), 0.03)
        fr = s['foot_r']
        d = smin(d, ellipsoid(p, (A[0], fr[1] + 0.005, A[2] + fr[2] * 0.55), fr), 0.03)
        d = smin(d, ellipsoid(p, (A[0], fr[1] + 0.012, A[2] - 0.012), (fr[0] * 0.8, fr[1] * 1.2, fr[0] * 0.9)), 0.03)
    return d

# ---------------------------------------------------------------- preset sites

def sites(s):
    """Each site: key, label, origin (inside the body), direction (out to the skin).
    The surface point is where that ray leaves the body."""
    out = []
    def add(key, label, o, dvec):
        dv = np.asarray(dvec, float); dv /= np.linalg.norm(dv)
        out.append(dict(key=key, label=label, o=[float(x) for x in o], d=dv.tolist()))
    hx, hy, hz = s['head']
    add('forehead', 'Forehead', (0, hy + 0.035, hz), (0, 0.15, 1))
    ny = (s['neck_a'][1] + s['neck_b'][1]) / 2
    add('neck', 'Neck (back)', (0, ny, -0.01), (0, 0, -1))
    cy = s['chest'][1] + 0.04
    for side, sx, nm in (('L', 1, 'left'), ('R', -1, 'right')):
        add(f'chest_{side}', f'Upper chest, {nm}', (sx * 0.08, cy, 0.0), (0, 0.1, 1))
        add(f'scapula_{side}', f'Scapula, {nm}', (sx * 0.085, cy, -0.01), (0, 0, -1))
        S, E, W = np.array(s['S' + side]), np.array(s['E' + side]), np.array(s['W' + side])
        add(f'upperarm_{side}', f'Upper arm, {nm}', S + (E - S) * 0.42, (sx, 0, 0.25))
        add(f'forearm_{side}', f'Forearm, {nm}', E + (W - E) * 0.35, (sx * 0.2, 0, 1))
        ad = np.array(s['adir' + side]); sc = s['arm_r'][3] / 0.03
        add(f'hand_{side}', f'Hand (back), {nm}', W + ad * 0.06 * sc, (sx, 0, 0))
        Hp, K, A = np.array(s['hip' + side]), np.array(s['knee' + side]), np.array(s['ankle' + side])
        mid = Hp + (K - Hp) * 0.5
        add(f'thigh_{side}', f'Thigh (front), {nm}', mid, (0, 0, 1))
        add(f'hamstring_{side}', f'Thigh (back), {nm}', mid, (0, 0, -1))
        add(f'shin_{side}', f'Shin, {nm}', K + (A - K) * 0.4, (0, 0, 1))
        add(f'calf_{side}', f'Calf, {nm}', np.array([K[0], K[1] - 0.15, K[2] - 0.02]), (sx * 0.25, 0, -1))
        fr = s['foot_r']
        add(f'foot_{side}', f'Foot (top), {nm}', np.array([A[0], fr[1], A[2] + fr[2] * 0.6]), (0, 1, 0.35))
    wy = s['waist'][1]
    add('abdomen', 'Abdomen', (-0.045, wy - 0.02, 0.0), (0, 0, 1))
    add('lowerback', 'Lower back', (0.045, wy - 0.05, 0.0), (0, 0, -1))
    return out

# ---------------------------------------------------------------- mesh build

def build(sex):
    s = plan(sex)
    lo = np.array([-0.52, -0.01, -0.2], np.float32)
    hi = np.array([0.52, s['head'][1] + s['head_r'][1] + 0.03, 0.24], np.float32)
    n = np.ceil((hi - lo) / VOX).astype(int) + 1
    xs, ys, zs = [np.linspace(lo[i], lo[i] + VOX * (n[i] - 1), n[i], dtype=np.float32) for i in range(3)]
    field = np.empty((n[0], n[1], n[2]), np.float32)
    YZ = np.stack(np.meshgrid(ys, zs, indexing='ij'), -1).reshape(-1, 2)
    for i, x in enumerate(xs):  # one x-slab at a time keeps memory small
        P = np.column_stack([np.full(len(YZ), x, np.float32), YZ])
        field[i] = body_sdf(P, s).reshape(n[1], n[2])
    verts, faces, _, _ = measure.marching_cubes(field, 0.0, spacing=(VOX, VOX, VOX))
    verts += lo
    m = trimesh.Trimesh(verts, faces, process=True)
    m = max(m.split(only_watertight=False), key=lambda c: len(c.faces))
    trimesh.smoothing.filter_taubin(m, lamb=0.5, nu=-0.53, iterations=12)
    import fast_simplification
    v2, f2 = fast_simplification.simplify(m.vertices.astype(np.float32), m.faces.astype(np.int32), target_count=26000)
    m = trimesh.Trimesh(v2, f2, process=True)
    trimesh.smoothing.filter_taubin(m, lamb=0.5, nu=-0.53, iterations=6)
    m.fix_normals()

    # preset sites: ray from inside the body to where it exits
    out_sites = []
    for st in sites(s):
        o, dvec = np.array(st['o']), np.array(st['d'])
        locs, _, _ = m.ray.intersects_location([o], [dvec])
        if len(locs) == 0:
            raise RuntimeError(f'{sex}: site {st["key"]} missed the body')
        t = (locs - o) @ dvec
        p = locs[np.argmin(np.where(t > 0, t, np.inf))]
        vi = int(np.argmin(np.linalg.norm(m.vertices - p, axis=1)))
        out_sites.append(dict(key=st['key'], label=st['label'], vertex=vi))
    return m, out_sites


def pack(m):
    v = m.vertices.astype(np.float64)
    lo, hi = v.min(0), v.max(0)
    q = np.round((v - lo) / (hi - lo) * 65535).astype(np.uint16)
    assert len(v) < 65536, 'too many vertices for uint16 indices'
    idx = m.faces.astype(np.uint16)
    return dict(
        min=[round(x, 6) for x in lo], max=[round(x, 6) for x in hi],
        count=int(len(v)),
        positions=base64.b64encode(q.tobytes()).decode(),
        indices=base64.b64encode(idx.tobytes()).decode(),
    )


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    data = {}
    for sex in ('male', 'female'):
        m, st = build(sex)
        print(f'{sex}: {len(m.vertices)} vertices, {len(m.faces)} faces, height {m.bounds[1][1] - m.bounds[0][1]:.3f} m, watertight={m.is_watertight}')
        data[sex] = dict(mesh=pack(m), sites=st)
        m.export(os.path.join(here, f'{sex}.preview.glb'))
    js = ('// Generated by tools/make_bodies.py. Original mannequins built for SkinMap: smooth signed-distance\n'
          '// figures on a simple skeleton. Positions are uint16-quantised to the bounding box.\n'
          'export const BODIES = ' + json.dumps(data, separators=(',', ':')) + ';\n')
    with open(os.path.join(here, '..', 'src', 'bodies.js'), 'w') as f:
        f.write(js)
    print('wrote src/bodies.js', os.path.getsize(os.path.join(here, '..', 'src', 'bodies.js')) // 1024, 'KB')
