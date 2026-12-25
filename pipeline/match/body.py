"""
Bodies of the players: MakeHuman's base mesh (CC0), shaped by its targets into ten people who do not exist, with a small
skeleton and one riding pose. Axes as in the game: x right, y up, z back, metres; the ground is y = 0 in the rest pose.
"""
import gzip
import json
from functools import lru_cache
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MH = ROOT / 'data-cache/makehuman'
BODY = 13380  # the first vertices are skin, the rest are helpers


@lru_cache(None)
def base():
    """Vertices (decimetres, MakeHuman's axes), uv, quads and their uv indices, of the whole base mesh."""
    v, vt, f, ft = [], [], [], []
    for line in open(MH / 'data/3dobjs/base.obj'):
        a = line.split()
        if not a:
            continue
        if a[0] == 'v':
            v.append([float(x) for x in a[1:4]])
        elif a[0] == 'vt':
            vt.append([float(x) for x in a[1:3]])
        elif a[0] == 'f':
            q = [x.split('/') for x in a[1:]]
            q = q if len(q) == 4 else q + [q[2]]
            f.append([int(x[0]) - 1 for x in q])
            ft.append([int(x[1]) - 1 for x in q])
    return np.array(v), np.array(vt), np.array(f), np.array(ft)


@lru_cache(None)
def target(name):
    """Index and offset of the vertices a shape target moves."""
    i, d = [], []
    with gzip.open(MH / f'data/targets/{name}.target.gz', 'rt') as f:
        for line in f:
            a = line.split()
            if len(a) == 4 and a[0] != '#':
                i.append(int(a[0]))
                d.append([float(x) for x in a[1:]])
    return np.array(i, int), np.array(d, float).reshape(-1, 3)


def shape(p):
    """The base mesh with the build and the face of a person, as tall as they are."""
    a, b = (np.ptp(build(p, h)[:BODY, 1]) / 10 for h in (0, 1))
    low = np.ptp(build(p, -1)[:BODY, 1]) / 10
    return build(p, (p['tall'] - a) / (b - a) if p['tall'] > a else (p['tall'] - a) / (a - low))


def build(p, tall):
    v = base()[0].copy()

    def move(name, k):
        if abs(k) > 1e-4:
            i, d = target(name)
            v[i] += d * k

    g, old = p['sex'], p.get('old', 0.0)
    for race, k in p.get('race', {'caucasian': 1}).items():
        move(f'macrodetails/{race}-{g}-young', k * (1 - old))
        move(f'macrodetails/{race}-{g}-old', k * old)

    def levels(x):
        """Weights of min, average and max for a value from 0 to 1."""
        return {'min': max(0, 1 - 2 * x), 'average': 1 - abs(2 * x - 1), 'max': max(0, 2 * x - 1)}

    for m, a in levels(p.get('muscle', 0.6)).items():
        for w, b in levels(p.get('weight', 0.5)).items():
            move(f'macrodetails/universal-{g}-young-{m}muscle-{w}weight', a * b * (1 - old))
    move(f'macrodetails/universal-{g}-old-averagemuscle-averageweight', old)
    m = max(0, 2 * p.get('muscle', 0.6) - 1)
    for kind, k in (('average', 1 - m), ('max', m)):
        move(f'macrodetails/height/{g}-young-{kind}muscle-averageweight-{"max" if tall > 0 else "min"}height', abs(tall) * k)
        move(f'macrodetails/proportions/{g}-young-{kind}muscle-averageweight-idealproportions', 0.6 * k)
    for name, k in p.get('face', {}).items():
        both = [name] if '/' in name and not name.split('/')[1].startswith('*') else [name.replace('*', s) for s in 'lr']
        for n in both:
            # a value below zero is the opposite target
            if k < 0:
                for a, b in (('incr', 'decr'), ('up', 'down'), ('out', 'in'), ('forward', 'backward'), ('convex', 'concave')):
                    if n.endswith(a):
                        n = n[:-len(a)] + b
                        break
            move(n, abs(k))
    return v


@lru_cache(None)
def groups():
    g = json.load(open(MH / 'data/mesh_metadata/basemesh_vertex_groups.json'))
    return {k: np.concatenate([np.arange(a, b + 1) for a, b in v]) for k, v in g.items()}


def joint(v, name):
    """Middle of one of the little cubes that mark the joints."""
    return v[groups()['joint-' + name]].mean(0)


# The skeleton: name, parent, joint at its head, bones of MakeHuman's game rig it takes over.
BONES = [
    ('pelvis', None, 'pelvis', ['Root', 'pelvis']),
    ('waist', 'pelvis', 'spine-4', ['spine_01']),
    ('back', 'waist', 'spine-3', ['spine_02']),
    ('chest', 'back', 'spine-2', ['spine_03']),
    ('neck', 'chest', 'neck', ['neck_01']),
    ('head', 'neck', 'head', ['head']),
    ('collar_r', 'chest', 'r-clavicle', ['clavicle_r']),
    ('arm_r', 'collar_r', 'r-shoulder', ['upperarm_r']),
    ('fore_r', 'arm_r', 'r-elbow', ['lowerarm_r']),
    ('hand_r', 'fore_r', 'r-hand', ['hand_r']),
    ('collar_l', 'chest', 'l-clavicle', ['clavicle_l']),
    ('arm_l', 'collar_l', 'l-shoulder', ['upperarm_l']),
    ('fore_l', 'arm_l', 'l-elbow', ['lowerarm_l']),
    ('hand_l', 'fore_l', 'l-hand', ['hand_l']),
    ('thigh_r', 'pelvis', 'r-upper-leg', ['thigh_r']),
    ('calf_r', 'thigh_r', 'r-knee', ['calf_r']),
    ('foot_r', 'calf_r', 'r-ankle', ['foot_r', 'ball_r']),
    ('thigh_l', 'pelvis', 'l-upper-leg', ['thigh_l']),
    ('calf_l', 'thigh_l', 'l-knee', ['calf_l']),
    ('foot_l', 'calf_l', 'l-ankle', ['foot_l', 'ball_l']),
]
NAMES = [b[0] for b in BONES]
PARENT = [NAMES.index(b[1]) if b[1] else -1 for b in BONES]
FINGERS = [f'{f}_0{k}_{s}' for s in 'rl' for f in ('thumb', 'index', 'middle', 'ring', 'pinky') for k in (1, 2, 3)]


@lru_cache(None)
def weights():
    """Weights of the skin vertices for BONES and then FINGERS, one row a vertex."""
    raw = json.load(open(next((MH / 'data/rigs').rglob('weights.game_engine.json'))))['weights']
    w = np.zeros((BODY, len(BONES) + len(FINGERS)))
    rows = [(i, n) for i, b in enumerate(BONES) for n in b[3]] + [(len(BONES) + i, n) for i, n in enumerate(FINGERS)]
    for i, n in rows:
        a = np.array(raw.get(n, [])).reshape(-1, 2)
        a = a[a[:, 0] < BODY]
        np.add.at(w[:, i], a[:, 0].astype(int), a[:, 1])
    return w / np.maximum(w.sum(1, keepdims=True), 1e-9)


def game(v):
    """From MakeHuman's axes in decimetres to the game's in metres."""
    return np.asarray(v) * np.array([-0.1, 0.1, -0.1])


def skeleton(v):
    """Heads of BONES in game axes, and of the finger bones with the way each finger points."""
    heads = np.array([game(joint(v, b[2])) for b in BONES])
    fingers = []
    for s in 'rl':
        for f in range(1, 6):
            q = [game(joint(v, f'{s}-finger-{f}-{k}')) for k in (1, 2, 3, 4)]
            fingers += [(q[k], q[k + 1]) for k in range(3)]
    return heads, np.array(fingers)


# --- rotations -----------------------------------------------------------------------------------------------------------


def turn(axis, angle):
    """Rotation matrix about an axis, right-handed, radians."""
    a = np.asarray(axis, float)
    x, y, z = a / np.linalg.norm(a)
    c, s = np.cos(angle), np.sin(angle)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + s * k + (1 - c) * k @ k


def between(a, b):
    """The smallest rotation that turns direction a into b."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    n = np.cross(a, b)
    s = np.linalg.norm(n)
    return np.eye(3) if s < 1e-9 else turn(n, np.arctan2(s, a @ b))
