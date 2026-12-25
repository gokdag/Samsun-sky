"""
Heads: the skin above the collar with a picture of its own in which the face gets most of the room, painted from the CC0
skins with brows, lashes, freckles, stubble and the red of the wind; and what a face can do, as shape offsets.
"""
from functools import lru_cache

import numpy as np
from scipy import ndimage

import asset
import body

SIZE = 1024
FACES = {
    'blink': {'eye-left-closure': 1.0, 'eye-right-closure': 1.0},
    'shout': {'mouth-open': 1.0, 'eyebrows-left-up': 0.25, 'eyebrows-right-up': 0.25, 'mouth-retraction': 0.25},
    'joy': {'mouth-corner-puller': 1.0, 'mouth-open': 0.30, 'eye-left-slit': 0.35, 'eye-right-slit': 0.35, 'eyebrows-left-extern-up': 0.3, 'eyebrows-right-extern-up': 0.3},
    'effort': {'eyebrows-left-down': 0.8, 'eyebrows-right-down': 0.8, 'eye-left-slit': 0.4, 'eye-right-slit': 0.4, 'mouth-retraction': 0.5, 'mouth-upward-retraction': 0.35, 'nose-compression': 0.4},
}


def island(ft):
    """Number of the connected piece of the picture each quad lies in."""
    up = np.arange(ft.max() + 1)
    while True:
        low = up[ft].min(1)
        new = up.copy()
        for k in range(4):
            np.minimum.at(new, ft[:, k], low)
        new = new[new]
        if (new == up).all():
            return up[ft[:, 0]]
        up = new


@lru_cache(None)
def mesh():
    """Quads of the head without the pockets behind the eyes: base vertices, new uv, quads into both."""
    v, vt, f, ft = body.base()
    g = body.game(v)
    w = body.weights()[:, [body.NAMES.index('head'), body.NAMES.index('neck')]].sum(1)
    m = (f < body.BODY).all(1)
    f, ft = f[m], ft[m]
    m = (w[f].mean(1) > 0.15) & (g[f][:, :, 1].mean(1) > 0.535)
    f, ft = f[m], ft[m]
    k = island(ft)
    names, count = np.unique(k, return_counts=True)
    uv = np.zeros((len(vt), 2))
    keep = np.zeros(len(f), bool)
    for n in names:
        q = k == n
        u = vt[ft[q]]
        c = g[f[q]].mean((0, 1))
        at = np.unique(ft[q])
        a, b = vt[at, 0], vt[at, 1]
        if q.sum() > 2000:  # face, ears and scalp: upright, the face twice as large as in the old picture
            uv[at, 0] = 0.005 + 0.99 * warp((b - 0.149) / 0.669, ((0.0, 0.62), (0.34, 0.75), (0.42, 1.75), (0.58, 1.75), (0.66, 0.75), (1.0, 0.62)))
            uv[at, 1] = 1 - (0.004 + 0.855 * warp((a - 0.641) / 0.353, ((0.0, 0.30), (0.22, 0.55), (0.32, 1.3), (0.80, 1.3), (0.90, 0.8), (1.0, 0.6))))
        elif abs(c[0]) > 0.01:
            continue  # behind the eyeballs
        elif u[:, :, 0].min() > 0.7:  # inside of the mouth
            uv[at, 0] = 0.01 + 0.23 * (a - 0.758) / 0.166
            uv[at, 1] = 0.01 + 0.115 * (b - 0.012) / 0.124
        else:  # the neck, part of the trunk in the old picture
            uv[at, 0] = 0.27 + 0.45 * (a - a.min()) / np.ptp(a)
            uv[at, 1] = 0.01 + 0.115 * (b - b.min()) / np.ptp(b)
        keep |= q
    return f[keep], ft[keep], uv


def warp(x, rate):
    """Running total of a stepwise linear density, from 0 to 1: more room where it is high."""
    t = np.linspace(0, 1, 2001)
    d = np.interp(t, *zip(*rate))
    c = np.r_[0, np.cumsum((d[1:] + d[:-1]) / 2)]
    return np.interp(x, t, c / c[-1])


def paint(uv, tri, values, size, out=None, mix=None):
    """Fill the triangles of a picture with values given at their corners (n, 3, c); mix(old, new) decides on overlap."""
    c = values.shape[2]
    out = np.full((size, size, c), np.nan) if out is None else out
    p = np.stack([uv[..., 0] * size - 0.5, (1 - uv[..., 1]) * size - 0.5], -1)
    for t, val in zip(p, values):
        x0, y0 = np.maximum(np.floor(t.min(0)).astype(int) - 1, 0)
        x1, y1 = np.minimum(np.ceil(t.max(0)).astype(int) + 1, size - 1)
        (ax, ay), (bx, by), (cx, cy) = t
        d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(d) < 1e-12 or x1 < x0 or y1 < y0:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        u = ((bx - X) * (cy - Y) - (by - Y) * (cx - X)) / d
        w = ((cx - X) * (ay - Y) - (cy - Y) * (ax - X)) / d
        e = 0.6 / max(1.0, abs(d) ** 0.5)
        m = (u >= -e) & (w >= -e) & (1 - u - w >= -e)
        if not m.any():
            continue
        new = u[m][:, None] * val[0] + w[m][:, None] * val[1] + (1 - u - w)[m][:, None] * val[2]
        view = out[y0:y1 + 1, x0:x1 + 1]
        view[m] = new if mix is None else mix(view[m], new)
    return out


def grow(img, times=12):
    """Fill what no triangle covers from the nearest that one does."""
    hole = np.isnan(img[..., 0])
    i = ndimage.distance_transform_edt(hole, return_distances=False, return_indices=True)
    del times
    return img[tuple(i)]


def corners(a):
    return np.concatenate([a[:, [0, 1, 2]], a[:, [0, 2, 3]]])


@lru_cache(None)
def atlas():
    """For every point of the new picture: its place in the old one, and on the neutral head."""
    v, vt, _, _ = body.base()
    f, ft, uv = mesh()
    a, b = corners(ft), corners(f)
    val = np.concatenate([vt[a], body.game(v)[b]], 2)
    return grow(paint(uv[a], None, val, SIZE))


@lru_cache(None)
def lids():
    """Distance to the edge of the eyelids on the neutral head for every point of the picture, and whether below it."""
    v, _, f, _ = body.base()
    g = body.game(v)
    F = mesh()[0]
    e = np.sort(np.stack([F, np.roll(F, -1, 1)], -1).reshape(-1, 2), 1)
    u, c = np.unique(e, axis=0, return_counts=True)
    r = np.unique(u[c == 1])
    r = r[(g[r, 1] > 0.70) & (g[r, 1] < 0.76) & (np.abs(g[r, 0]) < 0.06)]
    from scipy.spatial import cKDTree
    p = atlas()[..., 2:5]
    d, i = cKDTree(g[r]).query(p.reshape(-1, 3), distance_upper_bound=0.02)
    mid = {s: g[r][g[r, 0] * s > 0].mean(0) for s in (1, -1)}
    q = p.reshape(-1, 3)
    m = np.where(q[:, :1] > 0, mid[1], mid[-1])
    return np.minimum(d, 0.02).reshape(SIZE, SIZE), (q[:, 1] < m[:, 1] + 0.001).reshape(SIZE, SIZE)


def noise(seed, grain):
    r = np.random.default_rng(seed).normal(0, 1, (SIZE, SIZE))
    r = ndimage.gaussian_filter(r, grain, mode='wrap')
    return r / r.std()


blob = lambda p, c, r: np.exp(-(((p - np.array(c)) / np.array(r)) ** 2).sum(-1))


def on_head(x, v):
    """Picture coordinates of the points of the head nearest to x (both in MakeHuman's axes)."""
    from scipy.spatial import cKDTree
    f, ft, uv = mesh()
    t, tu = corners(f), corners(ft)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    near = cKDTree((a + b + c) / 3).query(x, k=16)[1]
    best, out = np.full(len(x), 1e9), np.zeros((len(x), 2))
    for k in range(16):
        i = near[:, k]
        p, q = b[i] - a[i], c[i] - a[i]
        r = x - a[i]
        d00, d01, d11, d20, d21 = (p * p).sum(1), (p * q).sum(1), (q * q).sum(1), (r * p).sum(1), (r * q).sum(1)
        m = np.maximum(d00 * d11 - d01 * d01, 1e-12)
        s, w = (d11 * d20 - d01 * d21) / m, (d00 * d21 - d01 * d20) / m
        s, w = np.clip(s, 0, 1), np.clip(w, 0, 1)
        o = np.maximum(s + w, 1)
        s, w = s / o, w / o
        d = np.linalg.norm(r - p * s[:, None] - q * w[:, None], axis=1)
        z = uv[tu[i]]
        new = z[:, 0] * (1 - s - w)[:, None] + z[:, 1] * s[:, None] + z[:, 2] * w[:, None]
        m = d < best
        out[m], best[m] = new[m], d[m]
    return out


def picture(p, v, seed):
    """The painted skin of a person, sRGB 0..1."""
    a, b, k = p['skin']
    src = [np.asarray(asset.Image.open(next((body.MH / 'assets/skins' / s).glob('*.png'))).convert('RGB'), float) / 255 for s in (a, b)]
    A = atlas()
    at = np.stack([(1 - A[..., 1]) * src[0].shape[0] - 0.5, A[..., 0] * src[0].shape[1] - 0.5])
    one = [np.stack([ndimage.map_coordinates(s[..., c], at, order=3, mode='nearest') for c in range(3)], -1) for s in src]
    img = np.clip(one[0] * (1 - k) + one[1] * k, 0, 1) * np.array(p['tone'])
    P = A[..., 2:5]
    x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]
    front = np.clip((-0.03 - z) / 0.06, 0, 1)
    dark = img[int(SIZE * 0.45), SIZE // 2].mean() < 0.42
    # a life in the wind: cheeks, nose and ears a little red, pores and uneven colour everywhere
    red = blob(np.stack([x, y, z], -1), (0.048, 0.700, -0.115), (0.022, 0.018, 0.03)) + 0.8 * blob(np.stack([x, y, z], -1), (0.0, 0.695, -0.165), (0.014, 0.014, 0.02)) + 0.6 * np.clip((x - 0.072) / 0.012, 0, 1) * (y > 0.67) * (y < 0.77)
    img = img * (1 - red[..., None] * np.array([0.00, 0.13, 0.12]) * (0.5 if dark else 1))
    img = img * (1 + 0.020 * noise(seed, 0.8) + 0.018 * noise(seed + 1, 6) + 0.012 * noise(seed + 2, 25))[..., None]
    if p.get('freckles'):
        rng = np.random.default_rng(seed + 7)
        m = np.zeros((SIZE, SIZE))
        where = (blob(np.stack([x, y, z], -1), (0.030, 0.708, -0.140), (0.032, 0.016, 0.05)) + 0.8 * blob(np.stack([x, y, z], -1), (0, 0.715, -0.155), (0.02, 0.014, 0.04)) + 0.12 * front * (y > 0.65))
        pick = rng.random((SIZE, SIZE)) < where * 0.0042 * p['freckles']
        for s, h in ((0.75, 0.9), (1.15, 1.0)):
            m += ndimage.gaussian_filter((pick & (rng.random((SIZE, SIZE)) < 0.5)).astype(float), s) * s * s * 6.3 * h
        img = img * (1 - np.clip(m, 0, 0.42)[..., None] * np.array([0.35, 0.60, 0.72]))
    if p.get('beard'):
        # upper lip, chin and jaw, thinning out towards the cheeks and the throat
        lip = blob(np.stack([x, y, z], -1), (0.014, 0.671, -0.157), (0.022, 0.0065, 0.05))
        jaw = np.clip((0.672 - y + 0.32 * np.maximum(x - 0.02, 0)) / 0.012, 0, 1) * np.clip((y - 0.608) / 0.012, 0, 1) * np.clip((-0.005 - z) / 0.03, 0, 1) * np.clip((0.082 - x) / 0.01, 0, 1)
        mouth = blob(np.stack([x, y, z], -1), (0.0, 0.6555, -0.158), (0.027, 0.0075, 0.06))
        m = np.clip(np.maximum(lip * 1.1, jaw) - 1.5 * mouth, 0, 1)
        n = noise(seed + 3, 0.7) + 0.7 * ndimage.gaussian_filter1d(noise(seed + 4, 0.6), 2.0, axis=0)
        # the throat has few texels: only a shadow there, no hairs as thick as straws
        size = np.linalg.norm(np.gradient(P, axis=0), axis=-1) + np.linalg.norm(np.gradient(P, axis=1), axis=-1)
        n *= np.clip(0.0009 / np.maximum(np.nan_to_num(size, nan=1), 1e-6), 0, 1) ** 2
        d = np.clip(m * (0.32 + 0.62 * p['beard'] + 0.24 * n) * p['beard'] ** 0.5, 0, 0.93)
        col = np.array(p['colour']) ** (1 / 2.2) * 0.95 + 0.03
        img = img * (1 - d[..., None]) + col * d[..., None]
    # roots of the hair on the scalp
    col = np.array(p['colour']) ** (1 / 2.2)
    scalp = np.clip((y - (0.792 + 0.34 * np.clip(-z - 0.10, -0.2, 0.1)) + 0.25 * np.clip(x - 0.062, 0, 1)) / 0.012 + 0.25 * noise(seed + 5, 1.0), 0, 1)
    scalp = np.maximum(scalp, np.clip((z + 0.015 - 0.4 * np.clip(0.70 - y, 0, 1)) / 0.02, 0, 1) * (y > 0.655) * (x < 0.079))
    if not dark:
        d = scalp * (0.62 if p['hair'] == 'shaved' else 0.80) * (1 + 0.10 * noise(seed + 6, 0.8))
        img = img * (1 - d[..., None]) + col * d[..., None]
    # brows, hair by hair, from the cards
    name = f"eyebrows/{p['brow']}/{p['brow']}"
    e = asset.load(name)
    uv = on_head(asset.fit(name, v), v)
    al = asset.picture(name)[..., 3].astype(float) / 255
    t = paint(uv[e['f']], None, e['vt'][e['ft']], SIZE)
    s = ~np.isnan(t[..., 0])
    cover = np.zeros((SIZE, SIZE))
    cover[s] = ndimage.map_coordinates(al, [(1 - t[s][:, 1]) * al.shape[0] - 0.5, t[s][:, 0] * al.shape[1] - 0.5], order=1, mode='constant')
    img = img * (1 - 0.92 * cover[..., None]) + (col * 0.75) * 0.92 * cover[..., None]
    # the roots of the lashes and the wet edge of the lids
    d, low = lids()
    img = img * (1 - np.where(low, 0.42, 0.78) * np.exp(-(d / np.where(low, 0.0011, 0.0015)) ** 2))[..., None]
    return np.clip(img, 0, 1)


def offsets():
    """What each expression does to the base vertices, MakeHuman's axes in decimetres."""
    out = {}
    for name, parts in FACES.items():
        d = np.zeros_like(body.base()[0])
        for t, k in parts.items():
            i, o = body.target('expression/units/caucasian/' + t)
            d[i] += o * k
        out[name] = d
    return out
