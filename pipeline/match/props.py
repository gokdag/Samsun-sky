"""
Things of the match, none taken from anywhere: brooms of delta reed with a small saddle and stirrups, the curved stick
of çevgan with a crook that holds the ball, the keeper's scoop made like an anchovy net, gloves, caps and goggles, and
the ball "Fındık", woven of hazel around a glowing core.

A mesh here is a dict: v (n, 3) metres, t triangles, uv (n, 3) coordinates for the pattern, m material number,
b, w bones and weights.
"""
from functools import lru_cache

import numpy as np
from scipy.spatial import ConvexHull

import body
import cloth
import pose
from body import NAMES

# material numbers, the same as in src/cevgan/kit.glsl.ts
MAT = dict(breeches=0, jacket=1, sash=2, boots=3, glove=4, leather=5, wood=6, reed=7, rope=8, metal=9, net=10, lens=11, felt=12, weave=13, core=14, tail=15)
BONE = {n: i for i, n in enumerate(NAMES)}
unit = lambda a: np.asarray(a, float) / np.linalg.norm(a, axis=-1, keepdims=True)


def merge(*parts):
    parts = [p for p in parts if p is not None and len(p['v'])]
    n = np.cumsum([0] + [len(p['v']) for p in parts])
    return dict(v=np.concatenate([p['v'] for p in parts]), t=np.concatenate([p['t'] + k for p, k in zip(parts, n)]), uv=np.concatenate([p['uv'] for p in parts]), m=np.concatenate([np.broadcast_to(p['m'], len(p['v'])) for p in parts]))


def mesh(v, q, uv, m):
    q = np.asarray(q)
    t = cloth.triangles(q) if q.shape[1] == 4 else q
    v = np.asarray(v, float)
    a = np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1)
    return dict(v=v, t=t[a > 1e-12], uv=np.asarray(uv, float), m=MAT[m] if isinstance(m, str) else m)


def grid(P, closed=False, flip=False):
    """Quads over a (rows, columns, 3) grid of points; closed: the columns run round, with a doubled seam."""
    r, c = P.shape[:2]
    i = np.arange(r * c).reshape(r, c)
    q = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 4)
    return q[:, ::-1] if flip else q


def frames(path, up=(0, 1, 0)):
    """Two directions across a path that turn as little as possible along it."""
    d = np.gradient(path, axis=0)
    d = unit(d)
    if abs(np.asarray(up, float) @ d[0]) > 0.98 * np.linalg.norm(up):
        up = (1, 0, 0) if abs(d[0][0]) < 0.8 else (0, 0, 1)  # along the path: no use as a reference
    a = np.asarray(up, float) - d[0] * (np.asarray(up, float) @ d[0])
    A = [a / np.linalg.norm(a)]
    for k in range(1, len(path)):
        a = A[-1] - d[k] * (A[-1] @ d[k])
        A.append(a / np.linalg.norm(a))
    A = np.array(A)
    return A, np.cross(d, A), d


def tube(path, radius, m, n=10, flat=1.0, up=(0, 1, 0), caps=True, twist=0.0, at=0.0):
    """A rod along a path; radius: a number or one a point; flat: width across the second direction."""
    path = np.asarray(path, float)
    r = np.broadcast_to(np.asarray(radius, float), len(path))
    fl = np.broadcast_to(np.asarray(flat, float), len(path))
    A, C, _ = frames(path, up)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))] + at
    a = np.linspace(0, 2 * np.pi, n + 1)
    k = a[None] + twist * s[:, None]
    P = path[:, None] + (A[:, None] * np.cos(k)[..., None] + (C * fl[:, None])[:, None] * np.sin(k)[..., None]) * r[:, None, None]
    uv = np.stack([np.broadcast_to(a[None] / (2 * np.pi), P.shape[:2]), np.broadcast_to(s[:, None], P.shape[:2]), np.broadcast_to(r[:, None], P.shape[:2])], -1)
    out = [mesh(P.reshape(-1, 3), grid(P), uv.reshape(-1, 3), m)]
    if caps:
        for e, f in ((0, False), (-1, True)):
            ring = P[e, :-1]
            v = np.r_[ring, ring.mean(0)[None]]
            t = np.array([[i, n, (i + 1) % n] for i in range(n)])
            out.append(mesh(v, t[:, ::-1] if f else t, np.c_[np.full(n + 1, 0.5), np.full(n + 1, s[e]), np.r_[np.full(n, r[e]), 0]], m))
    return merge(*out)


def curve(points, n):
    """Smooth line through some points (Catmull-Rom), n points at even steps."""
    p = np.asarray(points, float)
    p = np.r_[[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]]
    t = np.linspace(0, len(p) - 3 - 1e-9, 24 * n)
    i = t.astype(int)
    u = (t - i)[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    x = 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u ** 2 + (3 * b - a - 3 * c + d) * u ** 3)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(x, axis=0), axis=1))]
    g = np.linspace(0, s[-1], n)
    return np.stack([np.interp(g, s, x[:, k]) for k in range(3)], 1)


def bind(p, bone, weight=None):
    """Hang a mesh on one bone, or on several with weights (n, k)."""
    n = len(p['v'])
    bone = [bone] if np.isscalar(bone) else list(bone)
    b, w = np.zeros((n, 4), int), np.zeros((n, 4))
    b[:, :len(bone)] = bone
    w[:, :len(bone)] = 1 if weight is None else weight
    return dict(p, b=b, w=w)


# --- the broom -----------------------------------------------------------------------------------------------------------

SEAT = pose.SADDLE


@lru_cache(None)
def broom(level):
    """Origin under the seat, the nose at -z. level 0 is the full one."""
    side, n = (14, 10, 6)[level], (44, 22, 10)[level]
    z = np.linspace(-1.06, 0.62, n)
    path = np.c_[0.004 * np.sin(z * 5), 0.012 * np.sin((z + 1.06) * 3.1) - 0.012 * np.sin(1.06 * 3.1) * 0 - 0.006 + 0.050 * np.clip((-z - 0.72) / 0.34, 0, 1) ** 2, z]
    r = 0.0175 + 0.004 * np.exp(-((z + 0.1) / 0.5) ** 2) + 0.0012 * np.sin(z * 31) * (level == 0)
    out = [tube(path, r, 'wood', side)]
    head, tip = path[0], unit(path[0] - path[1])
    if level < 2:
        # a turned knob with a ring, the grip wound with leather, ropes and a ring at the tail
        k = np.array([0, 0.012, 0.03, 0.048, 0.060, 0.066])
        out.append(tube(head + tip * (k[:, None] - 0.012), [0.0195, 0.026, 0.030, 0.026, 0.014, 0.004], 'wood', side))
        out.append(tube(head + tip * np.array([[-0.018], [-0.004]]), 0.0225, 'metal', side))
        g = (z > -0.74) & (z < -0.34)
        gp = curve(path[g], 26 if level == 0 else 6)
        out.append(tube(gp, np.interp(gp[:, 2], z, r) + 0.0035 + 0.0012 * np.sin(gp[:, 2] * 240) * (level == 0), 'leather', side))
    rng = np.random.default_rng(5)
    count = (120, 46, 0)[level]
    # the tail: stems that leave the ring, swell and come together again, plumes at their ends
    env = lambda s: np.interp(s, [0, 0.10, 0.30, 0.55, 0.80, 1.0], [0.030, 0.050, 0.098, 0.106, 0.080, 0.052])
    LONG = 1.20
    for k in range(count):
        f = np.sqrt((k + 0.5) / count)
        a = k * 2.39996
        l = LONG * (0.80 + 0.20 * rng.random()) * (1.0 - 0.10 * f)
        s = np.linspace(0, 1, 6 if level == 0 else 4)
        w = rng.normal(0, 0.012, 2)
        e = env(s * l / LONG) * f
        c = np.c_[np.cos(a + 0.35 * s) * e + w[0] * s ** 2, np.sin(a + 0.35 * s) * e * 0.92 + w[1] * s ** 2 - 0.018 * s ** 2, 0.50 + s * l]
        out.append(tube(c, np.interp(s, [0, 0.7, 1], [0.0046, 0.0040, 0.0012]) * (1 if level == 0 else 1.6), 'reed', 4 if level == 0 else 3, caps=False, at=rng.random() * 1.5))
        if f > 0.35 and (level == 0 or k % 2 == 0):
            # a plume: two crossed blades
            d = unit(c[-1] - c[-2])
            for u in range(2 if level == 0 else 1):
                x = unit(np.cross(d, [np.sin(a + u * 1.6), np.cos(a + u * 1.6), 0.1]))
                g = np.linspace(0, 1, 4)[:, None]
                b = np.array([0.004, 0.017, 0.013, 0.001])[:, None]
                mid = c[-1] - d * 0.10 + d * g * 0.27 + np.array([0, -0.02, 0]) * g ** 2
                P = np.stack([mid - x * b, mid + x * b], 1)
                uv = np.stack([np.broadcast_to([[-1.0, 1.0]], (4, 2)), np.broadcast_to(g, (4, 2)), np.full((4, 2), 0.02 + 0.98 * rng.random())], -1)
                both = mesh(P.reshape(-1, 3), grid(P), uv.reshape(-1, 3), 'felt')
                out.append(both)
    s = np.linspace(0, 1, (12, 9, 6)[level])
    fill = 0.90 if level == 0 else 1.0 if level == 2 else 0.95
    out.append(tube(np.c_[0 * s, -0.018 * s ** 2, 0.50 + s * LONG * (0.80 if level < 2 else 0.98)], env(s * (0.80 if level < 2 else 0.98)) * fill, 'reed', (16, 12, 7)[level]))
    if level < 2:
        for zc, rr in ((0.545, 0.040), (0.575, 0.044), (0.70, 0.079), (0.722, 0.083)):
            a = np.linspace(0, 2 * np.pi, 25 if level == 0 else 13)
            out.append(tube(np.c_[np.cos(a) * rr, np.sin(a) * rr * 0.94 - 0.002, np.full(len(a), zc)], 0.0075, 'rope', 6 if level == 0 else 4, caps=False, up=(0, 0, 1)))
        out.append(tube([[0, 0, 0.485], [0, 0, 0.525]], [0.029, 0.036], 'metal', side))
    return merge(*out)


@lru_cache(None)
def saddle(level):
    """A light seat with a raised back, a girth round the shaft and the leathers of the stirrups are separate."""
    nz, na = ((25, 21), (11, 11), (5, 5))[level]
    z = np.linspace(-0.17, 0.20, nz)
    a = np.linspace(-1.0, 1.0, na)
    t = np.linspace(0, 1, nz)
    half = np.interp(t, [0, 0.12, 0.45, 0.8, 1.0], [0.018, 0.034, 0.060, 0.098, 0.070])
    top = np.interp(t, [0, 0.10, 0.35, 0.70, 0.92, 1.0], [0.036, 0.050, 0.043, 0.044, 0.068, 0.060])
    top = np.convolve(np.pad(top, 2, 'edge'), [0.1, 0.2, 0.4, 0.2, 0.1], 'valid')
    P = np.zeros((nz, na, 3))
    P[..., 0] = half[:, None] * np.sign(a) * np.abs(a) ** 0.9
    P[..., 1] = top[:, None] - 0.030 * np.abs(a) ** 2.6 - 0.030 * np.clip(np.abs(a) - 0.72, 0, 1) / 0.28
    P[..., 2] = z[:, None] + 0.02 * np.abs(a) ** 2
    uv = np.stack([P[..., 0], P[..., 2], np.broadcast_to(1 - np.abs(a), P.shape[:2])], -1)
    out = [mesh(P.reshape(-1, 3), grid(P), uv.reshape(-1, 3), 'leather')]
    if level < 2:
        # rolled edge and a girth
        edge = np.r_[P[:, 0], P[-1, 1:], P[::-1, -1][1:], P[0, ::-1][1:]]
        out.append(tube(edge[:: 1 if level == 0 else 2], 0.0045, 'leather', 5, caps=False, at=1.0))
        for zc in (-0.09, 0.09):
            b = np.linspace(0, 2 * np.pi, 21 if level == 0 else 11)
            ring = np.stack([np.stack([np.sin(b) * 0.026, np.cos(b) * 0.026, np.full(len(b), zc + d)], -1) for d in (-0.013, 0.013)])
            out.append(mesh(ring.reshape(-1, 3), grid(ring, flip=True), np.stack([np.sin(b) * 0.1, np.cos(b) * 0.1, 0 * b], -1)[None].repeat(2, 0).reshape(-1, 3), 'leather'))
    return merge(*out)


def stirrup(foot, R, side, hang, half, level):
    """Iron under the ball of the foot (hangs on the foot) and its leather from the saddle. foot: middle of the tread."""
    n = (17, 9, 5)[level]
    a = np.linspace(0, np.pi, n)
    arch = np.c_[np.cos(a) * half, 0.004 + np.sin(a) ** 0.72 * 0.118, 0 * a]
    iron = tube(arch @ R.T + foot, 0.0052, 'metal', 6 if level == 0 else 4, caps=False)
    x = np.linspace(-half - 0.003, half + 0.003, 5)
    tread = tube(np.c_[x, 0 * x, 0 * x] @ R.T + foot, 0.0075, 'metal', 8 if level == 0 else 5, flat=2.6, up=R @ np.array([0, 1.0, 0]))
    top = foot + R @ np.array([0, 0.122, 0])
    k = np.linspace(0, 1, (9, 5, 2)[level])[:, None]
    mid = hang * (1 - k) + top * k
    d = unit(top - hang)
    across = unit(np.cross(d, [side, 0.0, 0.0]))
    P = np.stack([mid - across * 0.012, mid + across * 0.012], 1)
    P = np.concatenate([P, P[:, ::-1] + np.array([side * -0.003, 0, 0])], 1)
    uv = np.stack([np.broadcast_to([-0.012, 0.012, 0.012, -0.012], P.shape[:2]), np.broadcast_to(k * np.linalg.norm(top - hang), P.shape[:2]), 0 * P[..., 0]], -1)
    strap = mesh(P.reshape(-1, 3), grid(P, flip=side < 0), uv.reshape(-1, 3), 'leather')
    return merge(iron, tread), strap, np.repeat(k[:, 0], 4)


# --- stick, scoop and ball -----------------------------------------------------------------------------------------------

CROOK = 1.02    # from the grip to the middle of the crook, where the ball lies
BOW = 0.186     # radius of the crook


@lru_cache(None)
def stick(level):
    """The hand at the origin, the shaft along +y, the crook open towards +x and its middle at (0, CROOK, 0)."""
    a = np.radians(np.linspace(188, 372, (22, 11, 6)[level]))  # half round, beginning at the shaft
    bow = np.c_[np.cos(a) * BOW, CROOK + np.sin(a) * -BOW, 0 * a]
    start = np.array([-0.006, -0.17, 0])
    joinp = curve([[0.0, 0.10, 0], [-0.03, 0.42, 0], [-0.11, 0.70, 0], [-0.165, 0.86, 0], bow[0] + [0, -0.03, 0]], (18, 9, 5)[level])
    low = curve([start, [0, -0.04, 0], [0.0, 0.10, 0]], (8, 4, 2)[level])
    # the crook is behind the ball: opening forwards
    bow = np.c_[-BOW * np.cos(np.radians(np.linspace(8, 178, len(a)))), CROOK + BOW * np.sin(np.radians(np.linspace(8, 178, len(a)))), 0 * a]
    path = np.r_[low, joinp[1:], bow]
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    r = np.interp(s, [0, 0.05, 0.4, 0.95, 1.2, s[-1] - 0.03, s[-1]], [0.0155, 0.0135, 0.0125, 0.0135, 0.0135, 0.0125, 0.006])
    f = np.interp(s, [0, 0.9, 1.15, s[-1]], [1, 1.1, 1.9, 1.8])
    out = [tube(path, r, 'wood', (10, 7, 4)[level], flat=f, up=(1, 0, 0), at=1.2)]
    if level < 2:
        m = s < 0.31
        gp = curve(path[m], 22 if level == 0 else 6)
        out.append(tube(gp, 0.0165 + 0.001 * np.sin(np.arange(len(gp)) * 2.1) * (level == 0), 'leather', (10, 7)[level]))
        for at in (0.40, 0.93, 1.05):
            i = np.searchsorted(s, at)
            d = unit(path[min(i + 1, len(path) - 1)] - path[i])
            out.append(tube(np.array([path[i] - d * 0.022, path[i] + d * 0.022]), r[i] + 0.0032, 'rope', (10, 6)[level], flat=f[i], up=(1, 0, 0)))
    return merge(*out)


@lru_cache(None)
def scoop(level):
    """The keeper's net: hand at the origin, pole along +y, ring round (0, CROOK, 0), bag towards -z."""
    a = np.linspace(-np.pi / 2, 1.5 * np.pi, (33, 17, 9)[level])
    r = 0.25
    out = [tube([[0, -0.20, 0], [0, 0.2, 0], [0, CROOK - r - 0.01, 0]], [0.0155, 0.0145, 0.0145], 'wood', (10, 7, 4)[level], at=1.2),
           tube(np.c_[np.cos(a) * r, CROOK + np.sin(a) * r, 0 * a], 0.0105, 'wood', (8, 6, 4)[level], caps=False, up=(0, 0, 1), at=1.2)]
    if level < 2:
        out.append(tube([[0, -0.19, 0], [0, 0.14, 0]], 0.0178, 'leather', (10, 7)[level]))
        out.append(tube([[0, CROOK - r - 0.10, 0], [0, CROOK - r + 0.01, 0]], 0.0185, 'rope', (10, 6)[level]))
    k = np.linspace(0, 1, (9, 6, 4)[level])
    P = np.stack([np.stack([np.cos(a) * r * np.sqrt(1 - q ** 2.4), CROOK + np.sin(a) * r * np.sqrt(1 - q ** 2.4) - 0.05 * q ** 2, np.full(len(a), -0.36 * q)], -1) for q in k])
    uv = np.stack([np.broadcast_to(a * r, P.shape[:2]), np.broadcast_to(k[:, None] * 0.42, P.shape[:2]), np.ones(P.shape[:2])], -1)
    out.append(mesh(P.reshape(-1, 3), grid(P), uv.reshape(-1, 3), 'net'))
    return merge(*out)


@lru_cache(None)
def ball(level):
    """Six bands of split hazel, over and under each other, round a core that glows."""
    R = 0.17
    g = (1 + 5 ** 0.5) / 2
    axes = unit(np.array([[0, 1, g], [0, 1, -g], [1, g, 0], [1, -g, 0], [g, 0, 1], [-g, 0, 1]]))
    n = (61, 31, 13)[level]
    out = []
    for k, z in enumerate(axes):
        x = unit(np.cross(z, [0.3, 0.8, 0.5]))
        # start where the first other band crosses, so that over and under alternate
        c = unit(np.cross(z, axes[(k + 1) % 6]))
        x = c
        y = np.cross(z, x)
        t = np.linspace(0, 2 * np.pi, n)
        w = np.array([-1.0, -0.86, 0.86, 1.0]) * 0.030
        lift = 0.0055 * np.cos(5 * t)
        h = np.array([-0.004, 0.001, 0.001, -0.004])
        P = (x[None] * np.cos(t)[:, None] + y[None] * np.sin(t)[:, None])[:, None] * (R - 0.004 + lift[:, None] + h[None])[..., None] + z[None, None] * w[None, :, None]
        uv = np.stack([np.broadcast_to(w[None] * 1.0, P.shape[:2]), np.broadcast_to(t[:, None] * R, P.shape[:2]), np.full(P.shape[:2], (k + 1) * 0.5)], -1)
        out.append(mesh(P.reshape(-1, 3), grid(P, flip=True), uv.reshape(-1, 3), 'weave'))
    th = np.linspace(0, np.pi, (13, 9, 6)[level])
    ph = np.linspace(0, 2 * np.pi, (25, 13, 9)[level])
    P = np.stack([np.sin(th)[:, None] * np.cos(ph)[None], np.broadcast_to(np.cos(th)[:, None], (len(th), len(ph))), -np.sin(th)[:, None] * np.sin(ph)[None]], -1) * (R - 0.030)
    out.append(mesh(P.reshape(-1, 3), grid(P, flip=True), (P / (R - 0.030)).reshape(-1, 3), 'core'))
    return merge(*out)


# --- gloves -----------------------------------------------------------------------------------------------------------------


@lru_cache(None)
def glove(side):
    """
    A gloved fist with a wide cuff, measured from the wrist of a neutral hand in the axes of the rest pose; how the
    fist sits on what it holds: middle and direction of the grip. Weights: hand, forearm.
    """
    import suit  # noqa: F401 (the same neutral body)
    v = body.base()[0]
    ps = pose.ride(v)
    s = pose.skin(v, ps)
    R, P = ps[0], ps[1]
    h = BONE['hand_' + side]
    w = body.weights()
    j = 0 if side == 'r' else 15
    hand = w[:, h] + w[:, len(NAMES) + j:len(NAMES) + j + 15].sum(1)
    f = body.base()[2]
    f = f[(f < body.BODY).all(1)]
    q = f[hand[f].mean(1) > 0.42]
    use = np.unique(q)
    back = np.full(body.BODY, -1)
    back[use] = np.arange(len(use))
    q = back[q]
    x = cloth.smooth(s[use], q, 3)
    x = x + cloth.normals(x, q) * 0.0032
    x = (x - P[h]) @ R[h]
    fist = mesh(x, q, x, 'glove')
    # the cuff: rings along the forearm, opening upwards, turned in at the rim
    e = BONE['fore_' + side]
    local = lambda a: (a - P[h]) @ R[h]
    d = unit(local(P[e]))
    o = np.where(hand[f].mean(1) > 0.0, 1, 0)
    del o
    arm = (w[:, e] > 0.5) & (np.abs(((s - P[h]) @ (R[h] @ d))) < 0.12)
    pts = (s[arm] - P[h]) @ R[h]
    a1 = unit(np.cross(d, [0.0, 1.0, 0.2]))
    a2 = np.cross(d, a1)
    t = np.linspace(0, 2 * np.pi, 29)
    rows = []
    for along, extra in ((-0.012, 0.0050), (0.012, 0.0095), (0.040, 0.0165), (0.070, 0.0230), (0.094, 0.0285), (0.099, 0.0290), (0.096, 0.0250), (0.070, 0.0150)):
        m = np.abs(pts @ d - np.clip(along, 0.012, 0.09)) < 0.014
        c = pts[m].mean(0)
        c = c - d * (c @ d) + d * along
        g = pts[m] - c
        ang = np.arctan2(g @ a2, g @ a1)
        rad = np.linalg.norm(g - np.outer(g @ d, d), axis=1)
        k = np.exp(-((np.angle(np.exp(1j * (t[:, None] - ang[None]))) / 0.35) ** 2))
        r = (k * rad).sum(1) / k.sum(1) + extra
        rows.append(c + np.outer(np.cos(t) * r, a1) + np.outer(np.sin(t) * r, a2))
    C = np.array(rows)
    l = np.array([-0.012, 0.012, 0.040, 0.070, 0.094, 0.099, 0.103, 0.13])
    uv = np.stack([np.broadcast_to(t[None] / (2 * np.pi), C.shape[:2]), np.broadcast_to(l[:, None], C.shape[:2]), np.full(C.shape[:2], 2.0)], -1)
    outward = np.cross(C[1, 1] - C[1, 0], C[2, 0] - C[1, 0]) @ (C[1, 0] - C[1].mean(0)) > 0
    cuff = mesh(C.reshape(-1, 3), grid(C, flip=not outward), uv.reshape(-1, 3), 'glove')
    whole = merge(fist, cuff)
    fore = np.r_[1 - np.clip(hand[use], 0, 1), np.clip((np.repeat(l, 29) + 0.012) / 0.03, 0, 1)]
    # the hole of the fist
    FP = (ps[3][j:j + 15] - P[h]) @ R[h]
    c = np.concatenate([FP[3:15].reshape(4, 3, 3).mean(1)]).mean(0)
    line = unit(FP[3:6].mean(0) - FP[12:15].mean(0))  # from the little finger to the index
    return whole, np.stack([1 - fore, fore], 1), c, line


# --- for the head ------------------------------------------------------------------------------------------------------------


def cap(points, centre, kind, rows=20, n=49):
    """
    A close cap over the outermost of the given points. 'pilot': leather, over the ears and buckled under the chin;
    'felt': a round felted cap with a rolled brim.
    """
    g = points - centre
    a = np.linspace(-np.pi, np.pi, n)  # 0 is in front
    if kind == 'pilot':
        low = np.radians(np.interp(np.abs(np.degrees(a)), [0, 28, 48, 62, 80, 100, 125, 150, 180], [52, 55, 72, 108, 134, 130, 112, 110, 112]))
    else:
        low = np.radians(np.interp(np.abs(np.degrees(a)), [0, 40, 80, 120, 180], [60, 64, 74, 82, 88]))
    k = np.exp(-((a[:, None] - a[None] + np.pi) % (2 * np.pi) - np.pi) ** 2 / 0.03)
    low = (k[:, :-1] @ low[:-1]) / k[:, :-1].sum(1)
    az, th = np.arctan2(g[:, 0], -g[:, 2]), np.arccos(g[:, 1] / np.linalg.norm(g, axis=1))
    rad = np.linalg.norm(g, axis=1)
    e = np.stack([np.sin(th) * np.sin(az), np.cos(th), -np.sin(th) * np.cos(az)], 1)
    s = np.linspace(0.0, 1, rows)
    T = low[None] * s[:, None]
    d = np.stack([np.sin(T) * np.sin(a), np.cos(T), -np.sin(T) * np.cos(a)], -1)
    near = d.reshape(-1, 3) @ e.T
    w = np.exp((near - 1) / 0.006)
    r = ((w * rad ** 40).sum(1) / w.sum(1)) ** (1 / 40)  # leans towards the largest: ears push it out
    r = r.reshape(rows, n)
    for _ in range(3):
        r[:, :-1] = (np.roll(r[:, :-1], 1, 1) + 2 * r[:, :-1] + np.roll(r[:, :-1], -1, 1)) / 4
        r[1:-1] = (r[:-2] + 2 * r[1:-1] + r[2:]) / 4
        r[:, -1] = r[:, 0]
    seam = 0.0011 * (np.exp(-((np.abs(a)[None] - 0.55) / 0.035) ** 2) + np.exp(-((np.abs(a)[None] - 1.9) / 0.035) ** 2)) if kind == 'pilot' else 0
    r = r + (0.0070 if kind == 'pilot' else 0.0065) - seam
    if kind == 'felt':
        r = r * (1 - 0.055 * np.cos(T * 1.15) ** 2 * (T < 1.35))  # a flat crown
    P = centre + d * r[..., None]
    out = []
    uv = np.stack([np.broadcast_to(a * 0.1, r.shape), np.broadcast_to(T * 0.1, r.shape), np.broadcast_to((1 - s[:, None]) * low * 0.1, r.shape)], -1)
    inner = centre + d[[-1]] * (r[[-1]] - 0.006)[..., None]
    P2 = np.concatenate([P, inner])
    uv2 = np.concatenate([uv, uv[[-1]]])
    out.append(mesh(P2.reshape(-1, 3), grid(P2, flip=True), uv2.reshape(-1, 3), 'leather' if kind == 'pilot' else 'felt'))
    rim = P[-1] - d[-1] * 0.002
    out.append(tube(rim, 0.0042 if kind == 'pilot' else 0.0085, 'leather' if kind == 'pilot' else 'felt', 7, caps=False, up=(0, 0, 1), at=1.0))

    def covers(x):
        """How deep under the cap a point of the skin lies, radians from the rim."""
        q = x - centre
        return np.interp(np.arctan2(q[:, 0], -q[:, 2]), a, low) - np.arccos(q[:, 1] / np.linalg.norm(q, axis=1))

    return merge(*out), P[-1], covers


def band(points, centre, height, rise, half, thick, m, n=49):
    """A strip round the head, lying on the outermost of the given points. rise: how much higher at the back than in front."""
    a = np.linspace(-np.pi, np.pi, n)
    d = np.stack([np.sin(a), 0 * a, -np.cos(a)], -1)
    rows = []
    for off in (-half, -half * 0.5, 0, half * 0.5, half):
        y = centre[1] + height + rise * (1 - np.cos(a)) / 2 + off
        g = points - centre
        ang = np.arctan2(g[:, 0], -g[:, 2])
        r = np.linalg.norm(g[:, [0, 2]], axis=1)
        # taut: it follows the convex outline of what it lies on
        near = np.abs(points[:, 1] - np.interp(ang, a, y)) < 0.010
        ring = g[near][:, [0, 2]]
        hull = ring[ConvexHull(ring).vertices]
        p, q = hull, np.roll(hull, -1, 0)
        e = d[:, [0, 2]]
        cr = lambda u, v: u[..., 0] * v[..., 1] - u[..., 1] * v[..., 0]
        den = cr(e[:, None], (q - p)[None])
        t = cr(p, q - p)[None] / np.where(np.abs(den) < 1e-12, 1e-12, den)
        out = np.where(t > 0, t, np.inf).min(1)
        k = np.exp(-((np.angle(np.exp(1j * (a[:, None] - a[None]))) / 0.10) ** 2))
        out = np.maximum((k * out).sum(1) / k.sum(1), out - 0.003) + thick
        rows.append(np.stack([centre[0] + d[:, 0] * out, y, centre[2] + d[:, 2] * out], -1))
    P = np.array(rows)
    inner = P[[0]] - d[None] * thick
    top = P[[-1]] - d[None] * thick
    P = np.concatenate([inner, P, top])
    l = np.r_[-half - thick, np.linspace(-half, half, 5), half + thick]
    uv = np.stack([np.broadcast_to(a * 0.1, P.shape[:2]), np.broadcast_to(l[:, None], P.shape[:2]), np.full(P.shape[:2], half)], -1)
    return mesh(P.reshape(-1, 3), grid(P), uv.reshape(-1, 3), m)


def goggles(points, eyes, up, rise, over=0.0022):
    """One wide lens in a padded frame, on the eyes or pushed up. points: head and hair; eyes: their middle; up: metres."""
    centre = np.array([0, 0, np.median(points[:, 2])])
    c = eyes + np.array([0, up, 0])
    n = 41
    a = np.linspace(0, 2 * np.pi, n)
    # outline: a rounded shape with a notch for the nose
    ox = 0.063 * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.72
    oy = 0.0275 * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.80 + 0.013 * np.exp(-((ox / 0.014) ** 2)) * (np.sin(a) < 0)

    def lie(x, y, off):
        """Out from the face at (x, y)."""
        g = points[(np.abs(points[:, 1] - c[1]) < 0.034)]
        z = np.zeros(np.shape(x))
        for i, (xx, yy) in enumerate(zip(np.ravel(x), np.ravel(y))):
            q = np.hypot(g[:, 0] - xx, g[:, 1] - c[1] - yy) < 0.012
            z.ravel()[i] = g[q][:, 2].min() if q.any() else np.nan
        return np.where(np.isnan(z), np.nanmax(z) if (~np.isnan(z)).any() else c[2], z) - off

    z0 = lie(ox, oy, 0.004)
    # a clean curve: parabola through the frame
    A = np.c_[np.ones(n), ox ** 2, oy]
    k, *_ = np.linalg.lstsq(A, z0, rcond=None)
    k[0] = min(k[0], (z0 - A[:, 1:] @ k[1:]).min() + 0.004)
    f = lambda x, y, off: np.stack([x, c[1] + y, k[0] + k[1] * x ** 2 + k[2] * y - off], -1)
    pad = tube(f(ox, oy, 0.004), 0.0085, 'felt', 8, caps=False, up=(0, 0, 1))
    rim = tube(f(ox * 0.985, oy * 0.985, 0.013), 0.0046, 'metal', 7, caps=False, up=(0, 0, 1))
    s = np.linspace(0, 1, 6)
    P = np.stack([f(ox * 0.97 * q, oy * 0.97 * q, 0.0155 + 0.006 * (1 - q * q)) for q in s])
    uv = np.stack([np.broadcast_to(ox[None], P.shape[:2]) * s[:, None], np.broadcast_to(oy[None], P.shape[:2]) * s[:, None], np.broadcast_to(s[:, None], P.shape[:2])], -1)
    lens = mesh(P.reshape(-1, 3), grid(P, flip=True), uv.reshape(-1, 3), 'lens')
    belt = band(points, np.array([0, c[1], centre[2]]), -0.11 * rise, rise, 0.0105, over, 'felt')
    keep = np.abs(np.arctan2(belt['v'][:, 0], -(belt['v'][:, 2] - centre[2]))) > 0.62
    belt['t'] = belt['t'][keep[belt['t']].all(1)]
    return merge(pad, rim, lens, belt)
