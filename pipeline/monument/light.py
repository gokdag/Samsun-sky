"""What the open sky sees of a surface: soft shade, and the parts that nobody can ever see."""
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from scipy import ndimage
from scipy import sparse as sp

import tri


def points(v, t, cell):
    """Points on a surface, closer together than a cell."""
    p = v[t]
    m = np.clip(np.ceil(np.linalg.norm(p - np.roll(p, 1, 1), axis=2).max(1) / (0.8 * cell)).astype(int), 1, 2000)
    out = [v[np.unique(t)]]
    for c in np.unique(m):
        if c == 1:
            continue
        x, y = np.meshgrid(np.arange(c + 1), np.arange(c + 1))
        x, y = x[x + y <= c] / c, y[x + y <= c] / c
        q = p[m == c]
        for part in np.array_split(q, max(1, len(q) * len(x) // 3_000_000)):
            out.append((part[:, None, 0] * (1 - x - y)[None, :, None] + part[:, None, 1] * x[None, :, None] + part[:, None, 2] * y[None, :, None]).reshape(-1, 3))
    out = np.concatenate(out).astype(np.float32)
    key = np.floor((out - out.min(0)) / (0.7 * cell)).astype(np.int64)      # one of those that share a small box is enough
    return out[np.unique((key[:, 0] << 42) | (key[:, 1] << 21) | key[:, 2], return_index=True)[1]]


def sphere(k):
    i = np.arange(k) + 0.5
    z = 1 - 2 * i / k
    a = np.pi * (1 + 5 ** 0.5) * i
    return np.stack([np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z], 1)


def sky(v, n, solids, cell=0.005, tol=None, k=192, below=0.35, workers=3):
    """For each vertex the share of an even sky it sees (weighted by the angle; from below only light of the ground, below times as bright), and the number of
    directions out of k from which it can be seen at all. solids: points of everything that is in the way, itself included."""
    tol = 1.6 * cell if tol is None else tol
    v, n = v.astype(np.float32), n.astype(np.float32)

    def one(d):
        d = d.astype(np.float32)
        x = np.cross(d, [0, 0, 1] if abs(d[2]) < 0.95 else [1, 0, 0]).astype(np.float32)
        x /= np.linalg.norm(x)
        y = np.cross(d, x)
        P = np.stack([solids @ x, solids @ y], 1)
        lo = P.min(0) - 2 * cell
        q = ((P - lo) / cell).astype(np.int32)
        w, h = q.max(0) + 3
        Z = np.full(int(w) * int(h), -np.inf, np.float32)
        np.maximum.at(Z, q[:, 1] * w + q[:, 0], solids @ d)
        Z = ndimage.maximum_filter(Z.reshape(h, w), footprint=np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], bool))
        i = ((np.stack([v @ x, v @ y], 1) - lo) / cell).astype(np.int32)
        slope = np.abs(n @ d)
        see = v @ d > Z[i[:, 1].clip(0, h - 1), i[:, 0].clip(0, w - 1)] - tol - cell * np.minimum(1.2 * np.sqrt(np.maximum(1 - slope * slope, 0)) / np.maximum(slope, 0.12), 4.0)
        c = np.maximum(n @ d, 0) * (1.0 if d[2] > 0 else below)
        return c * see, c, see

    S, W, N = np.zeros(len(v), np.float32), np.zeros(len(v), np.float32), np.zeros(len(v), np.int32)
    with ThreadPoolExecutor(workers) as ex:
        for s, c, see in ex.map(one, sphere(k)):
            S += s
            W += c
            N += see
    return S / np.maximum(W, 1e-6), N


def reach(v, n, solids, lamps, cell=0.005, wide=0.3, workers=3):
    """For each vertex the share of the light of the lamps that nothing keeps away: once for those above the ground, once for those that shine up from it (negative strength).
    A lamp is a disc wide metres across, so shades have soft edges."""
    v, n = v.astype(np.float32), n.astype(np.float32)
    middle = solids.mean(0)

    def one(job):
        at, w = job
        a = middle - at
        a /= np.linalg.norm(a)
        x = np.cross(a, [0, 0, 1])
        x /= np.linalg.norm(x)
        y = np.cross(x, a)
        axes = np.stack([x, y, a], 1).astype(np.float32)
        fine = cell / 5.0
        flat = lambda p: (lambda q: (q[:, :2] / np.maximum(q[:, 2:], 0.05), q[:, 2]))((p - at).astype(np.float32) @ axes)
        P, far = flat(solids)
        ok = far > 0.3
        P, far = P[ok], far[ok]
        lo = np.maximum(P.min(0), -2.5) - 2 * fine
        q = ((P - lo) / fine).astype(np.int32)
        W, H = np.minimum(q.max(0) + 3, 5000)
        ok = ((q >= 0) & (q < (W, H))).all(1)
        Z = np.full(int(W) * int(H), np.inf, np.float32)
        np.minimum.at(Z, q[ok, 1] * W + q[ok, 0], far[ok])
        Z = ndimage.minimum_filter(Z.reshape(H, W), size=3)
        P, far = flat(v)
        i = ((P - lo) / fine).astype(np.int32)
        inside = ((i >= 0) & (i < (W, H))).all(1) & (far > 0.3)
        l = at - v
        d = np.linalg.norm(l, axis=1)
        c = np.einsum('ij,ij->i', n, l) / d
        tol = 2.2 * cell + cell * np.minimum(1.6 * np.sqrt(np.maximum(1 - c * c, 0)) / np.maximum(np.abs(c), 0.12), 5.0)
        see = ~inside | (far < Z[i[:, 1].clip(0, H - 1), i[:, 0].clip(0, W - 1)] + tol)
        return int(w < 0), see, (np.maximum(c, 0) + 0.03) * abs(w) / d ** 2

    jobs = []
    for *at, w in lamps:
        at = np.array(at, float)
        a = middle - at
        x = np.cross(a, [0, 0, 1])
        x /= np.linalg.norm(x)
        y = np.cross(x, a) / np.linalg.norm(a)
        jobs += [(at + wide / 2 * r * (np.cos(b) * x + np.sin(b) * y), w) for r, b in [(0, 0)] + [(0.45, k * 2.1) for k in range(3)] + [(0.9, 0.5 + k * 1.2566) for k in range(5)]]
    lit, all_ = np.zeros((2, len(v)), np.float32), np.zeros((2, len(v)), np.float32)
    with ThreadPoolExecutor(workers) as ex:
        for k, see, e in ex.map(one, jobs):
            lit[k] += see * e
            all_[k] += e
    return (lit / np.maximum(all_, 1e-9)).T


def graph(t, n):
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    a = sp.coo_matrix((np.ones(len(e), np.float32), (e[:, 0], e[:, 1])), (n, n)).tocsr()
    a = a + a.T
    a.data[:] = 1
    return sp.diags(1 / np.maximum(np.asarray(a.sum(1)).ravel(), 1).astype(np.float32)) @ a


def uncover(G, s, *more, rings=3, share=0.35, far=12):
    """
    Where one layer dives under another it turns black from one point to the next. Such points take the light of their neighbours in view, because a little of them
    shows along the edge once the surface is drawn with fewer triangles. s: light of each vertex, more: other values that go with it. G: graph() of the surface.
    """
    full = np.flatnonzero(np.diff(G.indptr))
    most = s.copy()
    for _ in range(rings):
        most[full] = np.maximum(most[full], np.maximum.reduceat(most[G.indices], G.indptr[full]))
    known, out = s > share * most, [x.astype(np.float32, copy=True) for x in (s, *more)]
    for _ in range(far):
        w = G @ known.astype(np.float32)
        new = ~known & (w > 0)
        if not new.any():
            break
        for x in out:
            on = known if x.ndim == 1 else known[:, None]
            x[new] = ((G @ (x * on))[new].T / w[new]).T
        known |= new
    return out


def cavity(v, t, n, size, G=None):
    """How far each point lies in a hollow (towards -1) or on an edge (towards +1), for hollows about as wide as size metres."""
    G = graph(t, len(v)) if G is None else G
    e = np.median(np.linalg.norm(v[t[:, 0]] - v[t[:, 1]], axis=1))
    s = v.astype(np.float32)
    for _ in range(int(np.clip((size / e) ** 2 / 4, 2, 400))):
        s = s + 0.9 * (G @ s - s)
    return np.einsum('ij,ij->i', v - s, n) / size


def visible_part(v, t, seen, rim):
    """The triangles that can be seen from somewhere, and those next to them as far as rim metres: a narrow slit is easily missed by all directions."""
    keep = seen > 0
    for _ in range(max(4, int(np.ceil(rim / np.median(np.linalg.norm(v[t[:, 0]] - v[t[:, 1]], axis=1)))))):
        keep[t[keep[t].any(1)]] = True
    return t[keep[t].all(1)]


def drop(v, t, *more):
    """Without the vertices that no triangle uses."""
    use = np.unique(t)
    at = np.full(len(v), -1)
    at[use] = np.arange(len(use))
    return (v[use], at[t], *[a[use] for a in more])
