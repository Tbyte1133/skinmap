"""
Build SkinMap's male and female bodies from MakeHuman's CC0 assets.

MakeHuman's base mesh and morph targets were released as CC0 (public domain) in
September 2020: https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md
This script applies MakeHuman's default young-adult shape for each sex (the three
ethnic targets mixed equally, with average muscle, weight, height and proportions,
which is how the MakeHuman app starts), keeps only the skin surface, and writes
src/bodies.js. MakeHuman's joint helpers place SkinMap's preset skin sites, so a
site lands in the same anatomical spot on both bodies.

Units are metres. y is up, the body faces +z, and the body's left side is +x.

    git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman mh
    git -C mh sparse-checkout set --no-cone /makehuman/data/3dobjs/ /makehuman/data/targets/macrodetails/
    pip install numpy trimesh rtree
    python tools/make_bodies.py mh/makehuman/data
"""
import base64
import json
import os
import sys

import numpy as np
import trimesh

RACES = ('african', 'asian', 'caucasian')


def read_obj(path):
    verts, groups = [], {}
    group = None
    with open(path) as f:
        for line in f:
            if line.startswith('v '):
                verts.append([float(x) for x in line.split()[1:4]])
            elif line.startswith('g '):
                group = line.split(None, 1)[1].strip()
            elif line.startswith('f '):
                idx = [int(tok.split('/')[0]) - 1 for tok in line.split()[1:]]
                groups.setdefault(group, []).append(idx)
    return np.array(verts, float), groups


def read_target(path):
    rows = [l.split() for l in open(path) if l.strip() and not l.startswith('#')]
    if not rows:
        return np.zeros(0, int), np.zeros((0, 3))
    a = np.array(rows, float)
    return a[:, 0].astype(int), a[:, 1:4]


def shaped(data, sex):
    verts, groups = read_obj(os.path.join(data, '3dobjs', 'base.obj'))
    v = verts.copy()
    for race in RACES:  # MakeHuman's default mixes the three ethnic targets equally
        idx, d = read_target(os.path.join(data, 'targets', 'macrodetails', f'{race}-{sex}-young.target'))
        v[idx] += d / len(RACES)
    idx, d = read_target(os.path.join(data, 'targets', 'macrodetails', f'universal-{sex}-young-averagemuscle-averageweight.target'))
    v[idx] += d
    return v * 0.1, groups  # MakeHuman works in decimetres


def joints(v, groups):
    out = {}
    for name, faces in groups.items():
        if name and name.startswith('joint-'):
            ids = np.unique(np.concatenate([np.array(f) for f in faces]))
            out[name[6:]] = v[ids].mean(axis=0)
    return out


def body_mesh(v, groups):
    tris = []
    for f in groups['body']:
        for k in range(1, len(f) - 1):
            tris.append([f[0], f[k], f[k + 1]])
    m = trimesh.Trimesh(v, np.array(tris), process=True)
    m = max(m.split(only_watertight=False), key=lambda c: len(c.faces))
    trimesh.repair.fix_normals(m)
    return m

# ---------------------------------------------------------------- preset sites

def unit(x):
    x = np.asarray(x, float)
    return x / np.linalg.norm(x)


def sites(J, m):
    """Each site: a ray from inside the body (built from MakeHuman's joints) out to the skin."""
    out = []

    def add(key, label, o, d):
        out.append(dict(key=key, label=label, o=np.asarray(o, float), d=unit(d)))

    head, neck = J['head'], J['neck']
    top = m.bounds[1][1]
    add('forehead', 'Forehead', [0, head[1] + (top - head[1]) * 0.45, head[2]], [0, 0.1, 1])
    add('neck', 'Neck (back)', [0, (neck[1] + head[1]) / 2 - 0.01, neck[2]], [0, 0, -1])
    sp3, sp1 = J['spine-3'], J['spine-1']
    chest_y = (J['l-clavicle'][1] + sp3[1]) / 2 - 0.035
    for side, sx, nm in (('L', 1, 'left'), ('R', -1, 'right')):
        s = lambda k: J[f'{side.lower()}-{k}']
        add(f'chest_{side}', f'Upper chest, {nm}', [sx * 0.075, chest_y, sp3[2]], [0, 0.1, 1])
        add(f'scapula_{side}', f'Scapula, {nm}', [sx * 0.08, chest_y + 0.01, sp3[2]], [0, 0, -1])
        S, E, W, H = s('shoulder'), s('elbow'), s('hand'), s('hand-2')
        add(f'upperarm_{side}', f'Upper arm, {nm}', S + (E - S) * 0.45, [sx, 0, 0.25])
        add(f'forearm_{side}', f'Forearm, {nm}', E + (W - E) * 0.35, [sx * 0.2, 0, 1])
        add(f'hand_{side}', f'Hand (back), {nm}', W + (H - W) * 0.6, [sx, 0, -0.15])
        Hp, K, A = s('upper-leg'), s('knee'), s('ankle')
        mid = Hp + (K - Hp) * 0.5
        add(f'thigh_{side}', f'Thigh (front), {nm}', mid, [0, 0, 1])
        add(f'hamstring_{side}', f'Thigh (back), {nm}', mid, [0, 0, -1])
        add(f'shin_{side}', f'Shin, {nm}', K + (A - K) * 0.4, [0, 0, 1])
        add(f'calf_{side}', f'Calf, {nm}', K + (A - K) * 0.3, [sx * 0.25, 0, -1])
        add(f'foot_{side}', f'Foot (top), {nm}', A + (s('foot-1') - A) * 0.6, [0, 1, 0.35])
    add('abdomen', 'Abdomen', [-0.04, (sp1[1] + J['pelvis'][1]) / 2 + 0.01, sp1[2]], [0, 0, 1])
    add('lowerback', 'Lower back', [0.04, (sp1[1] + J['pelvis'][1]) / 2, sp1[2]], [0, 0, -1])

    placed = []
    for st in out:
        locs, _, _ = m.ray.intersects_location([st['o']], [st['d']])
        if len(locs) == 0:
            raise RuntimeError(f'site {st["key"]} missed the body')
        t = (locs - st['o']) @ st['d']
        t = np.where(t > 1e-4, t, np.inf)
        p = locs[np.argmin(t)]
        vi = int(np.argmin(np.linalg.norm(m.vertices - p, axis=1)))
        placed.append(dict(key=st['key'], label=st['label'], vertex=vi))
    return placed


def mirror_map(m):
    """For each vertex, the vertex nearest its mirror image (x -> -x). MakeHuman's mesh is symmetric."""
    flipped = m.vertices * np.array([-1, 1, 1])
    _, idx = m.kdtree.query(flipped)
    return idx.astype(np.uint16)


def pack(m, mirror):
    v = m.vertices.astype(np.float64)
    lo, hi = v.min(0), v.max(0)
    q = np.round((v - lo) / (hi - lo) * 65535).astype(np.uint16)
    assert len(v) < 65536, 'too many vertices for uint16 indices'
    return dict(
        min=[round(x, 6) for x in lo], max=[round(x, 6) for x in hi], count=int(len(v)),
        positions=base64.b64encode(q.tobytes()).decode(),
        indices=base64.b64encode(m.faces.astype(np.uint16).tobytes()).decode(),
        mirror=base64.b64encode(mirror.tobytes()).decode(),
    )


def build(data, sex):
    v, groups = shaped(data, sex)
    J = joints(v, groups)
    m = body_mesh(v, groups)
    # stand on the ground, centred left-right, pelvis at z = 0
    shift = np.array([-(m.bounds[0][0] + m.bounds[1][0]) / 2, -m.bounds[0][1], -J['pelvis'][2]])
    m.apply_translation(shift)
    J = {k: p + shift for k, p in J.items()}
    if J['l-shoulder'][0] < 0:
        raise RuntimeError("expected the body's left side at +x")
    return m, sites(J, m), mirror_map(m)


if __name__ == '__main__':
    data = sys.argv[1] if len(sys.argv) > 1 else 'mh/makehuman/data'
    here = os.path.dirname(os.path.abspath(__file__))
    out = {}
    for sex in ('male', 'female'):
        m, st, mir = build(data, sex)
        h = m.bounds[1][1] - m.bounds[0][1]
        print(f'{sex}: {len(m.vertices)} vertices, {len(m.faces)} faces, height {h:.3f} m, watertight={m.is_watertight}')
        out[sex] = dict(mesh=pack(m, mir), sites=st)
        m.export(os.path.join(here, f'{sex}.preview.glb'))
    js = ("// Generated by tools/make_bodies.py from MakeHuman's CC0 base mesh and macro targets\n"
          '// (https://github.com/makehumancommunity/makehuman). Positions are uint16-quantised to the\n'
          '// bounding box; "mirror" maps each vertex to its left/right counterpart.\n'
          'export const BODIES = ' + json.dumps(out, separators=(',', ':')) + ';\n')
    path = os.path.join(here, '..', 'src', 'bodies.js')
    with open(path, 'w') as f:
        f.write(js)
    print('wrote src/bodies.js', os.path.getsize(path) // 1024, 'KB')
