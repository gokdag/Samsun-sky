"""
Cloth for the players: quad meshes are split smoothly (Catmull-Clark), and a small position-based simulation lets a
garment that was cut for the standing body settle on the riding one, which puts the folds where a seat, a raised arm and
the wind put them.
"""
import numpy as np
from scipy import sparse
from scipy.spatial import cKDTree


def split(q, n):
    """Catmull-Clark: matrix from n vertices to the new ones (old vertices first, then edges, then faces) and the quads."""
    q = np.asarray(q)
    m = len(q)
    e = np.sort(np.stack([q, np.roll(q, -1, 1)], -1).reshape(-1, 2), 1)
    edges, inv, count = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(m, 4)
    k = len(edges)
    F = sparse.csr_matrix((np.full(4 * m, 0.25), (np.repeat(np.arange(m), 4), q.ravel())), (m, n))
    ends = sparse.csr_matrix((np.full(2 * k, 0.5), (np.repeat(np.arange(k), 2), edges.ravel())), (k, n))
    ef = sparse.csr_matrix((np.ones(4 * m), (inv.ravel(), np.repeat(np.arange(m), 4))), (k, m))
    inner = count == 2
    E = sparse.diags(np.where(inner, 0.5, 1.0)) @ ends + sparse.diags(np.where(inner, 0.25, 0.0)) @ ef @ F
    # old vertices
    val = np.bincount(edges.ravel(), minlength=n)
    rim = np.zeros(n, bool)
    rim[edges[~inner].ravel()] = True
    used = val > 0
    vf = sparse.csr_matrix((np.ones(4 * m), (q.ravel(), np.repeat(np.arange(m), 4))), (n, m))
    ve = sparse.csr_matrix((np.ones(2 * k), (edges.ravel(), np.repeat(np.arange(k), 2))), (n, k))
    d = np.maximum(val, 1).astype(float)
    nf = np.maximum(np.asarray(vf.sum(1)).ravel(), 1)
    a = used & ~rim
    V = sparse.diags(np.where(a, 1 / (nf * d), 0)) @ vf @ F + sparse.diags(np.where(a, 2 / (d * d), 0)) @ ve @ ends + sparse.diags(np.where(a, (d - 3) / d, np.where(rim, 0.5, 1.0)))
    b = edges[~inner]
    vb = sparse.csr_matrix((np.ones(2 * len(b)), (b.ravel(), np.repeat(np.arange(len(b)), 2))), (n, len(b)))
    eb = sparse.csr_matrix((np.full(2 * len(b), 0.5), (np.repeat(np.arange(len(b)), 2), b.ravel())), (len(b), n))
    V = V + 0.25 * vb @ eb
    M = sparse.vstack([V, E, F]).tocsr()
    c = np.arange(m) + n + k
    quads = np.concatenate([np.stack([q[:, i], inv[:, i] + n, c, inv[:, (i - 1) % 4] + n], 1) for i in range(4)])
    return M, quads


def triangles(q):
    return np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])


def normals(v, q):
    """Unit normals of the vertices of a quad mesh."""
    n = np.zeros_like(v)
    t = np.cross(v[q[:, 2]] - v[q[:, 0]], v[q[:, 3]] - v[q[:, 1]])
    for k in range(4):
        for a in range(3):
            n[:, a] += np.bincount(q[:, k], t[:, a], len(v))
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def smooth(v, q, times, keep=None, volume=True):
    """Even out a mesh; keep: 0..1 a vertex, how much of the old place stays."""
    n = len(v)
    e = np.unique(np.sort(np.stack([q, np.roll(q, -1, 1)], -1).reshape(-1, 2), 1), axis=0)
    A = sparse.csr_matrix((np.ones(2 * len(e)), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n, n))
    d = np.maximum(np.asarray(A.sum(1)).ravel(), 1)
    A = sparse.diags(1 / d) @ A
    k = np.ones(n) if keep is None else 1 - np.asarray(keep)
    o = v
    for i in range(times):
        for s in ((0.5, -0.53) if volume else (0.5,)):
            v = v + (s * k)[:, None] * (A @ v - v)
    return v if keep is None else np.where(np.asarray(keep)[:, None] >= 1, o, v)


class Weave:
    """Springs of a quad mesh, in groups that share no vertex, so that each group can be solved at once."""

    def __init__(self, q, n):
        q = np.asarray(q)
        e = np.sort(np.stack([q, np.roll(q, -1, 1)], -1).reshape(-1, 2), 1)
        stretch, inv = np.unique(e, axis=0, return_inverse=True)
        shear = np.concatenate([q[:, [0, 2]], q[:, [1, 3]]])
        # bending: across every inner edge, between the far corners of the two quads
        inv = inv.reshape(-1, 4)
        far = [[] for _ in stretch]
        for f, row in enumerate(inv.tolist()):
            for i, k in enumerate(row):
                far[k].append((q[f, (i + 3) % 4], q[f, (i + 2) % 4], q[f, i]))
        bend = []
        for w in far:
            if len(w) == 2:
                (a, b, s), (c, d, t) = w
                # a sits over the end s of the edge, c over its end t
                bend += [(a, c), (b, d)] if s == t else [(a, d), (b, c)]
        self.n = n
        self.parts = [np.array(p).reshape(-1, 2) for p in (stretch, shear, bend)]
        pairs = np.concatenate(self.parts)
        kind = np.repeat([0, 1, 2], [len(p) for p in self.parts])
        used = [0] * n
        colour = np.empty(len(pairs), int)
        for i, (a, b) in enumerate(pairs.tolist()):
            free = ~(used[a] | used[b])
            c = (free & -free).bit_length() - 1
            colour[i] = c
            used[a] |= 1 << c
            used[b] |= 1 << c
        self.groups = [(pairs[colour == c], kind[colour == c]) for c in range(colour.max() + 1)]

    def lengths(self, x):
        return [np.linalg.norm(x[p[:, 0]] - x[p[:, 1]], axis=1) for p, _ in self.groups]


def settle(weave, q, x, rest, collide, pin=None, hold=0.0, steps=160, sweeps=5, stiff=(1.0, 0.5, 0.08), ease=1.0, gravity=1.5, wind=4.0, rub=0.7, seed=1):
    """
    Let the cloth x come to rest. rest: lengths of its springs; collide(x) pushes it out of the body; pin: pull towards
    the given places with strength hold (0..1 a vertex); wind: push of the air from the front, m/s2.
    """
    rng = np.random.default_rng(seed)
    x = x + rng.normal(0, 0.0006, x.shape)
    v = np.zeros_like(x)
    dt = 1 / 60
    hold = np.broadcast_to(hold, len(x))[:, None]
    k = [np.array(stiff)[kind] for _, kind in weave.groups]
    for s in range(steps):
        n = normals(x, q)
        push = -wind * np.clip(-n[:, 2:3], -0.35, 1) * n
        v = v * 0.86 + dt * (push + np.array([0, -gravity, 0]) + rng.normal(0, 3.0, x.shape) * (s < steps * 0.6))
        y = x + v * dt
        for _ in range(sweeps):
            for (p, _k), l, w in zip(weave.groups, rest, k):
                a, b = p[:, 0], p[:, 1]
                d = y[b] - y[a]
                m = np.linalg.norm(d, axis=1)
                c = (0.5 * w * (1 - l * ease / np.maximum(m, 1e-9)))[:, None] * d
                y[a] += c
                y[b] -= c
            if pin is not None:
                y += hold * (pin - y)
        z = collide(y, s)
        # where it lies on the body it hardly slides
        touch = np.abs(z - y).sum(1) > 1e-7
        m = np.linalg.norm(z - y, axis=1, keepdims=True)
        u = (z - y) / np.maximum(m, 1e-12)
        slip = z - x
        slip = slip - u * (slip * u).sum(1, keepdims=True)
        y = np.where(touch[:, None], z - rub * slip, z)
        v = (y - x) / dt
        x = y
    return x


class Skin:
    """A closed surface to stay out of: the nearest of its points decides on which side a vertex is."""

    def __init__(self, v, n):
        self.v, self.n, self.tree = v, n, cKDTree(v)
        self.near = None

    def __call__(self, x, gap, fresh=True, k=3):
        if fresh or self.near is None:
            self.near = self.tree.query(x, k=k)[1].reshape(len(x), k)
        for j in range(k):
            b = self.near[:, j]
            d = ((x - self.v[b]) * self.n[b]).sum(1)
            out = np.maximum(0, gap - d)
            out = np.where(out > 0.09, 0, out)  # the far side of a limb is not in the way
            x = x + out[:, None] * self.n[b] * (1.0 if j == 0 else 0.5)
        return x
