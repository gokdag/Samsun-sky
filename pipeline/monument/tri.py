"""Meshes as arrays: reading, writing, normals, coarser versions."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def write_raw(path, v, t, a=None):
    a = np.zeros((len(v), 0), '<f4') if a is None else np.asarray(a, '<f4')
    with open(path, 'wb') as f:
        f.write(np.array([len(v), len(t), a.shape[1]], '<u4').tobytes() + np.asarray(v, '<f4').tobytes() + np.asarray(t, '<u4').tobytes() + a.tobytes())


def read_raw(path):
    b = Path(path).read_bytes()
    nv, nt, na = np.frombuffer(b, '<u4', 3)
    at = 12
    out = []
    for kind, n, w in (('<f4', nv, 3), ('<u4', nt, 3), ('<f4', nv, na), ('<u4', nv, 1)):
        out.append(np.frombuffer(b, kind, int(n) * int(w), at).reshape(int(n), int(w)))
        at += int(n) * int(w) * 4
    v, t, a, src = out
    return v.astype(float), t.astype(np.int64), a.astype(float), src[:, 0].astype(np.int64)


def simplify(v, t, count, error, a=None, weight=0.0, prune=False):
    """At most count triangles or a surface that has moved by error (metres). Returns vertices, triangles, attributes, the number each vertex had, and the error.
    prune: bodies smaller than the error may vanish as a whole."""
    with tempfile.TemporaryDirectory() as d:
        write_raw(f'{d}/a', v, t, a)
        r = subprocess.run(['node', '--max-old-space-size=6000', str(HERE / 'simplify.mjs'), f'{d}/a', f'{d}/b', str(int(count)), str(error), str(weight), *(['prune'] if prune else [])], cwd=ROOT, capture_output=True, text=True, env={**os.environ, 'NODE_NO_WARNINGS': '1'})
        if r.returncode:
            raise RuntimeError(r.stderr)
        return (*read_raw(f'{d}/b'), json.loads(r.stdout)['error'])


def normals(v, t):
    """Mean of the faces around a vertex, weighted by their angle there."""
    p = v[t]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-20
    out = np.zeros_like(v)
    for k in range(3):
        a, b = p[:, (k + 1) % 3] - p[:, k], p[:, (k + 2) % 3] - p[:, k]
        w = np.arccos(np.clip((a * b).sum(1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1) + 1e-20), -1, 1))
        for c in range(3):
            out[:, c] += np.bincount(t[:, k], n[:, c] * w, len(v))
    return out / (np.linalg.norm(out, axis=1, keepdims=True) + 1e-20)


def refine(v, t, longest, *more, rounds=14):
    """Halves every edge longer than longest (metres), in all triangles that share it. more: values a vertex. Large flat triangles would otherwise know the light
    at their corners only."""
    more = list(more)
    for _ in range(rounds):
        e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
        key, first, at = np.unique(e[:, 0] * len(v) + e[:, 1], return_index=True, return_inverse=True)
        a, b = e[first].T
        cut = np.linalg.norm(v[a] - v[b], axis=1) > longest
        if not cut.any():
            break
        new = np.where(cut, len(v) + np.cumsum(cut) - 1, -1)
        v = np.concatenate([v, (v[a[cut]] + v[b[cut]]) / 2])
        more = [np.concatenate([m, ((m[a[cut]].astype(float) + m[b[cut]]) / 2).astype(m.dtype)]) for m in more]
        x = new[at.ravel()].reshape(3, -1).T                             # the new point on each side of each triangle
        n = (x >= 0).sum(1)
        out = [t[n == 0]]
        for k in range(3):                                               # turned so that the cut sides come first
            p, q, r = np.roll(t, -k, 1).T
            i, j, l = np.roll(x, -k, 1).T
            one, two = (n == 1) & (i >= 0), (n == 2) & (l < 0)
            out += [np.stack([p, i, r], 1)[one], np.stack([i, q, r], 1)[one]]
            out += [np.stack([i, q, j], 1)[two], np.stack([p, i, j], 1)[two], np.stack([p, j, r], 1)[two]]
        p, q, r, i, j, l = *t[n == 3].T, *x[n == 3].T
        out += [np.stack(z, 1) for z in ((p, i, l), (i, q, j), (l, j, r), (i, j, l))]
        t = np.concatenate(out)
    return (v, t, *more)


def area(v, t):
    p = v[t]
    return np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) / 2


def shells(t, n):
    """For each triangle the number of the piece it belongs to; pieces share no vertex."""
    who = connected_components(coo_matrix((np.ones(2 * len(t), bool), (t[:, [0, 1]].ravel(), t[:, [1, 2]].ravel())), (n, n)), directed=False)[1]
    return who[t[:, 0]]


def join(parts):
    """One mesh out of several (v, t, ...) with arrays a vertex behind."""
    first = np.cumsum([0] + [len(p[0]) for p in parts])
    rest = [np.concatenate(k) for k in zip(*[p[2:] for p in parts])] if len(parts[0]) > 2 else []
    return (np.concatenate([p[0] for p in parts]), np.concatenate([p[1] + f for p, f in zip(parts, first)]), *rest)
