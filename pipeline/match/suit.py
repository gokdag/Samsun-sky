"""
What the players wear, cut from MakeHuman's clothing helper: a cropped flying jacket with a standing collar, riding
breeches, a sash and tall boots. Each piece keeps the few vertices of the helper as its frame; two smooth splits and an
offset for every new vertex, the outcome of the cloth simulation, are all that has to be stored for a player.
"""
import json
from functools import lru_cache

import numpy as np
from scipy import sparse

import body
import cloth
import pose
from body import BONES, FINGERS, NAMES

B = {n: i for i, n in enumerate(NAMES)}
PIECES = ('breeches', 'jacket', 'sash', 'boots')
ramp = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1)
ease = lambda a, b, x: ramp(a, b, x) ** 2 * (3 - 2 * ramp(a, b, x))


@lru_cache(None)
def helper():
    """Quads of the clothing helper, its first vertex, its weights and its neutral shape (game axes, metres)."""
    g = body.groups()['helper-tights']
    a, b = g.min(), g.max()
    v, _, f, _ = body.base()
    q = f[((f >= a) & (f <= b)).all(1)] - a
    raw = json.load(open(next((body.MH / 'data/rigs').rglob('weights.game_engine.json'))))['weights']
    w = np.zeros((b - a + 1, len(BONES)))
    for i, bone in enumerate(BONES):
        for n in bone[3] + ([x for x in FINGERS if x.endswith(bone[0][-2:])] if bone[0].startswith('hand') else []):
            r = np.array(raw.get(n, [])).reshape(-1, 2)
            m = (r[:, 0] >= a) & (r[:, 0] <= b)
            np.add.at(w[:, i], r[m, 0].astype(int) - a, r[m, 1])
    return q, a, w / np.maximum(w.sum(1, keepdims=True), 1e-9), body.game(v)[a:b + 1]


def rim(q):
    """Edges that belong to one quad only."""
    e = np.sort(np.stack([q, np.roll(q, -1, 1)], -1).reshape(-1, 2), 1)
    u, c = np.unique(e, axis=0, return_counts=True)
    return u[c == 1]


@lru_cache(None)
def cut(piece):
    """A piece of the helper: which of its vertices, quads, weights, neutral places, and both splits."""
    q, _, w, s = helper()
    limb = w[:, [B[n + '_' + e] for n in ('arm', 'fore', 'hand') for e in 'rl']].sum(1)[q].mean(1) > 0.5
    y = s[q][:, :, 1].mean(1)
    m = {'jacket': (y > 0.118) | limb, 'breeches': (y < 0.215) & (y > -0.45) & ~limb, 'sash': (y > 0.17) & (y < 0.262) & ~limb, 'boots': (y < -0.415) & ~limb}[piece]
    q = q[m]
    use = np.unique(q)
    back = np.full(len(s), -1)
    back[use] = np.arange(len(use))
    q, w, s = back[q], w[use].copy(), s[use]
    if piece in ('jacket', 'sash'):
        # a hem does not follow the thighs
        for e in 'rl':
            w[:, 0] += w[:, B['thigh_' + e]]
            w[:, B['thigh_' + e]] = 0
    M1, q1 = cloth.split(q, len(use))
    M2, q2 = cloth.split(q1, M1.shape[0])
    return dict(use=use, q=(q, q1, q2), w=w, rest=s, M=(M1, M2), S=(M2 @ M1).tocsr())


@lru_cache(None)
def neutral():
    """Joints of the neutral body, for everything that is measured on it."""
    return dict(zip(NAMES, body.skeleton(body.base()[0])[0]))


def limb(rest, a, b):
    """Along a bone 0..1, distance from its axis."""
    d = b - a
    l = np.linalg.norm(d)
    t = (rest - a) @ d / l / l
    return t, np.linalg.norm(rest - a - np.outer(t, d), axis=1)


def shoulder_pad(rest):
    """Distance inside the woven pad on a shoulder, metres (negative outside)."""
    j = neutral()
    out = np.full(len(rest), -1.0)
    for s, e in ((1, 'r'), (-1, 'l')):
        c = j['arm_' + e] + np.array([-0.012 * s, 0.045, 0.0])
        d = np.linalg.norm((rest - c) * np.array([1.0, 0.9, 0.86]), axis=1)
        out = np.maximum(out, 0.108 - d)
    return out


def knee_pad(rest):
    j = neutral()
    out = np.full(len(rest), -1.0)
    for e in 'rl':
        c = j['calf_' + e] + np.array([0, 0.022, -0.05])
        d = np.linalg.norm((rest - c) * np.array([1.05, 0.70, 0.75]), axis=1)
        out = np.maximum(out, 0.070 - d)
    return out


def cuff(rest):
    """1 where the sleeve is gathered in the gauntlet."""
    j = neutral()
    out = np.zeros(len(rest))
    for e in 'rl':
        t, _ = limb(rest, j['fore_' + e], j['hand_' + e])
        m = rest[:, 0] * (1 if e == 'r' else -1) > 0.2
        out = np.maximum(out, ease(0.42, 0.68, t) * m)
    return out


def thickness(piece, r, w):
    """How far a piece stands off the skin, by its place on the neutral body, before it is allowed to fall."""
    arm = w[:, [B[n + '_' + e] for n in ('arm', 'fore') for e in 'rl']].sum(1)
    y = r[:, 1]
    if piece == 'jacket':
        t = 0.015 + 0.011 * arm - 0.018 * cuff(r) + 0.012 * ease(0.40, 0.28, y) * (1 - arm) - 0.012 * ease(0.29, 0.25, y) * (1 - arm) * ease(0.15, 0.19, y)
        return t + 0.005 * ease(0.555, 0.612, y) * (1 - arm)
    if piece == 'breeches':
        leg = ease(0.06, -0.06, y) * ease(-0.41, -0.22, y)
        inner = ease(0.10, 0.03, np.abs(r[:, 0])) * ease(-0.30, 0.0, y)
        return 0.009 + 0.034 * leg * (1 - 0.75 * inner)
    if piece == 'sash':
        return np.full(len(r), 0.019)
    return 0.008 + 0.010 * ease(-0.52, -0.42, y)


def boot(x, r, w):
    """Give the socks of the helper a sole, a heel and a round toe; x: standing on the ground."""
    x = x.copy()
    for s, e in ((1, 'r'), (-1, 'l')):
        m = x[:, 0] * s > 0
        ankle = x[m][np.argmin(np.abs(r[m][:, 1] + 0.735))]
        ground = x[m][:, 1].min()
        f = x[m]
        h = f[:, 1] - ground
        c = np.array([f[h < 0.05][:, 0].mean(), 0, f[h < 0.05][:, 2].mean()])
        toe = ease(0.02, -0.12, f[:, 2] - c[2])
        # room above the toes, a welt all round, and flat below
        f[:, 1] += 0.016 * toe * ease(0.0, 0.05, h)
        o = (f - c) * np.array([1, 0, 1])
        o /= np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-6)
        f += o * (0.0065 * ease(0.034, 0.020, h) * (1 - 0.6 * toe))[:, None]
        low = ease(0.030, 0.014, h)
        heel = ease(0.030, 0.045, f[:, 2] - c[2])
        f[:, 1] = f[:, 1] * (1 - low) + low * (ground - 0.013 - 0.016 * heel + 0.008 * toe)
        x[m] = f
        del ankle
    return x


def dress(v, frame=None):
    """All pieces on a person: positions of every vertex after two splits, in the riding pose."""
    ps = pose.ride(v)
    R, P, _, _, h, _ = ps
    f = body.base()[2]
    f = f[(f < body.BODY).all(1)]
    skin = pose.skin(v, ps)
    solid = [(skin, cloth.normals(skin, f))]
    _, first, _, _ = helper()
    tights = body.game(v)[first:first + len(helper()[2])]
    out = {}
    for piece in PIECES:
        c = cut(piece)
        q0, _, q = c['q']
        w = c['S'] @ c['w']
        w /= w.sum(1, keepdims=True)
        r = c['S'] @ c['rest']
        flat = cloth.smooth(tights[c['use']], q0, 8 if piece != 'boots' else 3)
        x = c['S'] @ flat
        x = x + cloth.normals(x, q) * thickness(piece, r, w)[:, None]
        if piece == 'boots':
            x = boot(x, r, w)
        y = sum(w[:, i:i + 1] * ((x - h[i]) @ R[i].T + P[i]) for i in range(len(NAMES)))
        if piece in ('jacket', 'breeches'):
            weave = weaves(piece)
            stop = cloth.Skin(np.concatenate([s[0] for s in solid]), np.concatenate([s[1] for s in solid]))
            edge = np.zeros(len(x))
            edge[np.unique(rim(q))] = 1
            arm = w[:, [B[n + '_' + e] for n in ('arm', 'fore') for e in 'rl']].sum(1)
            if piece == 'jacket':
                belt = ease(0.165, 0.19, r[:, 1]) * ease(0.268, 0.245, r[:, 1]) * (1 - arm)
                neck = ease(0.53, 0.57, r[:, 1]) * (1 - arm)
                hold = 0.012 + 0.25 * edge * (r[:, 1] > 0.3) + 0.06 * edge + 0.25 * np.maximum(belt, neck) + 0.30 * cuff(r) + 0.05 * ease(-0.005, 0.02, shoulder_pad(r))
            else:
                hold = 0.012 + 0.3 * edge + 0.10 * ease(0.0, 0.02, knee_pad(r))
            y = cloth.settle(weave, q, y, weave.lengths(x), lambda a, s: stop(a, 0.007, s % 4 == 0), pin=y, hold=np.minimum(hold, 0.5), steps=100, sweeps=9, stiff=(1.0, 0.5, 0.20))
            y = cloth.smooth(y, q, 1)
        n = cloth.normals(y, q)
        if piece == 'jacket':
            y = y + n * (0.0055 * ease(0.0, 0.006, shoulder_pad(r)))[:, None]
        elif piece == 'breeches':
            y = y + n * (0.0045 * ease(0.0, 0.005, knee_pad(r)))[:, None]
        elif piece == 'sash':
            y = sash(y, r, n, solid[-1])
        solid.append((y, cloth.normals(y, q)))
        out[piece] = y
    return out, ps, skin


@lru_cache(None)
def weaves(piece):
    c = cut(piece)
    return cloth.Weave(c['q'][2], c['S'].shape[0])


def sash(y, r, n, under):
    """The sash lies on the jacket in three turns that cross a little."""
    stop = cloth.Skin(*under)
    y = stop(y, 0.0075, True)
    a = np.arctan2(r[:, 0], -r[:, 2])
    t = ramp(0.170, 0.262, r[:, 1]) + 0.06 * np.sin(a * 1.0 + 0.6) + 0.03 * np.sin(2 * a)
    fold = np.abs(((t * 3.0) % 1.0) - 0.42)
    small = 0.35 * np.sin(t * 58 + 1.7 * np.sin(a * 2) + a) + 0.25 * np.sin(t * 91 - 2 * a)
    edge = ease(0.0, 0.10, ramp(0.170, 0.262, r[:, 1])) * ease(1.0, 0.90, ramp(0.170, 0.262, r[:, 1]))
    return y + n * ((0.0060 * (1 - fold * 1.7) + 0.0013 * small) * edge - 0.004 * (1 - edge))[:, None]
