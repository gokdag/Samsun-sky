"""The pictures of a mesh: places on them, and what the fine surface looks like at every point of the coarse one."""
import heapq
import os
import subprocess
import tempfile

import numpy as np
from scipy import fft, ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

import tri

BLENDER = os.environ.get('BLENDER', '/Applications/Blender.app/Contents/MacOS/Blender')


def neighbours(t):
    """For each side of each triangle the triangle beyond it, or -1."""
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    f = np.tile(np.arange(len(t)), 3)
    k = np.tile(np.repeat(np.arange(3), len(t)).reshape(3, -1), 1).ravel()
    o = np.lexsort((e[:, 1], e[:, 0]))
    same = (e[o[1:]] == e[o[:-1]]).all(1)
    out = np.full((len(t), 3), -1)
    i, j = o[:-1][same], o[1:][same]
    out[f[i], k[i]] = f[j]
    out[f[j], k[j]] = f[i]
    return out


def charts(v, t, limit=62.0, rounds=6, least=0.0006, smooth=6):
    """Cuts a surface into few regions of similar direction (Cohen-Steiner, Alliez, Desbrun 2004: variational shape approximation).
    limit: largest angle to the middle direction of a region, degrees. least: regions smaller than this share of the whole join a neighbour."""
    p = v[t]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    a = np.linalg.norm(n, axis=1) / 2 + 1e-14
    n = n / a[:, None] / 2
    nb = neighbours(t)
    ok = nb >= 0
    s = n * a[:, None]
    for _ in range(smooth):
        s = s + np.where(ok[..., None], s[nb], 0).sum(1)
        s /= np.linalg.norm(s, axis=1, keepdims=True) + 1e-20
        s *= a[:, None]
    s /= np.linalg.norm(s, axis=1, keepdims=True) + 1e-20
    cos = np.cos(np.radians(limit))
    N, near = s.tolist(), nb.tolist()

    def flood(seeds, means):
        who = [-1] * len(t)
        q = [(0.0, f, i) for i, f in enumerate(seeds)]
        heapq.heapify(q)
        while q:
            _, f, i = heapq.heappop(q)
            if who[f] >= 0:
                continue
            who[f] = i
            m = means[i]
            for g in near[f]:
                if g >= 0 and who[g] < 0:
                    x = N[g]
                    d = m[0] * x[0] + m[1] * x[1] + m[2] * x[2]
                    if d > cos:
                        heapq.heappush(q, (1.0 - d, g, i))
        return np.array(who)

    seeds, means = [int(np.argmax(a))], None
    means = [s[seeds[0]].tolist()]
    for r in range(rounds):
        who = flood(seeds, means)
        while (who < 0).any():                                           # a new region where nobody came: at the triangle in the widest free place
            free = np.where(who < 0)[0]
            f = int(free[np.argmax(a[free])])
            seeds.append(f)
            means.append(s[f].tolist())
            part = flood_one(f, s, near, who, cos)
            who[part] = len(seeds) - 1
        k = len(seeds)
        m = np.stack([np.bincount(who, s[:, c] * a, k) for c in range(3)], 1)
        m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-20
        size = np.bincount(who, a, k)
        alive = np.where(size > (least * a.sum() if r < rounds - 1 else 0))[0]
        d = np.einsum('ij,ij->i', s, m[who])
        best = np.lexsort((-d, who))
        first = np.searchsorted(who[best], alive)
        if r < rounds - 1:
            seeds, means = best[first].tolist(), m[alive].tolist()
    # crumbs go to the neighbour with which they share the longest border
    for _ in range(12):
        k = who.max() + 1
        size = np.bincount(who, a, k)
        i, j = np.where(ok & (who[nb] != who[:, None]))
        side = np.linalg.norm(v[t[i, j]] - v[t[i, (j + 1) % 3]], axis=1)
        m = np.stack([np.bincount(who, s[:, c] * a, k) for c in range(3)], 1)
        m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-20
        x, y = who[i], who[nb[i, j]]
        small = size < least * a.sum()
        use = small[x] & (size[y] > size[x]) & (np.einsum('ij,ij->i', m[x], m[y]) > -0.1)
        if not use.any():
            break
        pair, at = np.unique(x[use] * k + y[use], return_inverse=True)
        w = np.bincount(at, side[use])
        o = np.lexsort((-w, pair // k))
        first = np.unique(pair[o] // k, return_index=True)[1]
        to = np.arange(k)
        to[pair[o][first] // k] = pair[o][first] % k
        for _ in range(8):
            to = to[to]
        who = np.unique(to[who], return_inverse=True)[1]
    # every region in one piece
    e = np.stack([np.repeat(np.arange(len(t)), 3), nb.ravel()], 1)
    e = e[(e[:, 1] >= 0)]
    e = e[who[e[:, 0]] == who[e[:, 1]]]
    return connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (len(t), len(t))), directed=False)[1]


def flood_one(f, s, near, who, cos):
    """The free triangles around f that look about the same way."""
    m = s[f].copy()
    out, seen, q = [], {f}, [(0.0, f)]
    while q:
        _, g = heapq.heappop(q)
        out.append(g)
        for h in near[g]:
            if h >= 0 and h not in seen and who[h] < 0:
                d = float(m @ s[h])
                if d > cos:
                    seen.add(h)
                    heapq.heappush(q, (1.0 - d, h))
    return out


def pack(v, t, uv, who, size, gap=3, angles=16, grid=640, scale=None):
    """Lays the regions side by side in a square, each turned so that it fits best. uv: places in any units; every region gets as much of the square as its surface
    is large, times the square of scale (a number a triangle: 2 is twice as sharp). gap: pixels free around each region in a picture of size pixels. Returns places between 0 and 1."""
    uv = np.nan_to_num(uv)
    # what hangs together is laid as one: a region that fell apart into islands would keep the emptiness between them
    fine = np.ptp(uv.reshape(-1, 2), axis=0).max() * 1e-6 + 1e-20
    corner = np.unique(np.c_[t.ravel(), np.repeat(who, 3), np.round(uv.reshape(-1, 2) / fine)].astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1, 3)
    link = coo_matrix((np.ones(2 * len(t)), (np.r_[corner[:, 0], corner[:, 1]], np.r_[corner[:, 1], corner[:, 2]])), (corner.max() + 1,) * 2)
    who = np.unique(connected_components(link, False)[1][corner[:, 0]], return_inverse=True)[1]
    weight = tri.area(v, t) * (1 if scale is None else scale ** 2)
    k = who.max() + 1
    real, flat = np.bincount(who, weight, k), np.bincount(who, np.abs(np.cross(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])) / 2, k)
    uv = uv * np.sqrt(real / np.maximum(flat, 1e-4 * real + 1e-20))[who][:, None, None]
    edge = np.sqrt(real.sum() / 0.66)
    # a cord or a seam can be longer than the square is wide: it comes in pieces
    split = lambda w: np.split(np.argsort(w, kind='stable'), np.searchsorted(np.sort(w), np.arange(1, w.max() + 1)))
    who = who.copy()
    for f in split(who):
        c = uv[f].mean(1)
        d = np.linalg.eigh((c - c.mean(0)).T @ (c - c.mean(0)))[1][:, 1]  # its long axis
        x = uv[f] @ d
        lo, long = x.min(), np.ptp(x)
        if long > 0.7 * edge:
            who[f] += k * np.floor((x.mean(1) - lo) / (0.5 * edge)).astype(int)
    who = np.unique(who, return_inverse=True)[1]
    k = who.max() + 1
    real, members = np.bincount(who, weight, k), split(who)
    step = edge / (grid * 0.8)                                           # metres of one cell
    rim = max(1, int(np.ceil(gap * grid * 0.8 / size)))
    n = 1 << int(np.ceil(np.log2(grid * 1.5)))
    full = np.zeros((n, n), bool)
    out = np.zeros_like(uv)
    top = 0
    ring = ndimage.generate_binary_structure(2, 2)

    def place(P, coarse, turns, keep):
        """The best places of one region with cells coarse times as large: [(key, y, x, cells, turn, corner)]. key: side of the square that is then needed, less the length of border shared."""
        h_, r_ = step * coarse, max(1, rim // coarse)
        m = min(fft.next_fast_len(int((top + 1.05 * np.linalg.norm(np.ptp(P, axis=0)) / step) / coarse) + 2 * r_ + 6, real=True), n // coarse)   # beyond it nothing would be better
        ground = full if coarse == 1 else full.reshape(n // coarse, coarse, n // coarse, coarse).any((1, 3))
        ground = ground[:m, :m]
        fr = lambda x: fft.rfft2(x.astype(np.float32), s=(m, m), workers=4)
        F, R = np.conj(fr(ground)), np.conj(fr(ndimage.binary_dilation(ground, ring, 2) & ~ground)) if top else None
        found = []
        for a in turns:
            r = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
            z = P @ r.T
            lo = z.min(0)
            c = ((z - lo) / h_).astype(int) + r_
            h, w = c[:, 1].max() + 1 + r_, c[:, 0].max() + 1 + r_
            if h >= m or w >= m:
                continue
            thin = np.zeros((h, w), bool)
            thin[c[:, 1], c[:, 0]] = True
            if not top:
                found.append(((max(h, w) * coarse, 0.0), 0, 0, thin, r, lo))
                continue
            M = fr(ndimage.binary_dilation(thin, ring, r_))              # free space is asked for by the newcomer only
            y, x = np.where(fft.irfft2(np.conj(F * M), s=(m, m), workers=4)[:m - h, :m - w] < 0.5)
            if not len(y):
                continue
            side = np.maximum(np.maximum(y + h, x + w) * coarse, top)
            e = side == side.min()
            touch = fft.irfft2(np.conj(R * M), s=(m, m), workers=4)[y[e], x[e]]
            j = np.argmax(touch - 0.02 * (x[e] + y[e]))
            found.append(((side.min(), -touch[j] / np.sqrt(thin.sum())), y[e][j], x[e][j], thin, r, lo))
        found.sort(key=lambda q: q[0])
        return found[:keep]

    for nth, i in enumerate(np.argsort(-real)):
        f = members[i]
        q = uv[f]
        if top and nth > 40 and real[i] < 0.002 * real.sum():            # small ones go as rectangles into what is left: there are hundreds of them
            z = q.reshape(-1, 2)
            turns = [np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]) for a in np.arange(12) * np.pi / 24]
            r = min(turns, key=lambda r: np.prod(np.ptp(z @ r.T, axis=0)))
            m = min(n, top + int(np.linalg.norm(np.ptp(z, axis=0)) / step) + 2 * rim + 3)
            S = np.zeros((m + 1, m + 1), np.int32)
            np.cumsum(np.cumsum(full[:m, :m], 0, dtype=np.int32), 1, out=S[1:, 1:])
            spot = None
            for r in (r, np.array([[0.0, -1], [1, 0]]) @ r):
                p = z @ r.T
                lo = p.min(0)
                w, h = np.ceil(np.ptp(p, axis=0) / step + 1e-6).astype(int) + 2 * rim
                y, x = np.where(S[h:, w:] - S[:-h, w:] - S[h:, :-w] + S[:-h, :-w] == 0)
                side = np.maximum(np.maximum(y + h, x + w), top)
                j = np.argmin(side * 4096 + x + y)
                if spot is None or side[j] < spot[0]:
                    spot = side[j], y[j], x[j], h, w, r, lo
            top, y, x, h, w, r, lo = spot
            full[y + rim:y + h - rim, x + rim:x + w - rim] = True
        else:
            # points on the region, closer than half a cell
            m = np.clip(np.ceil(np.linalg.norm(q - np.roll(q, 1, 1), axis=2).max(1) / (0.45 * step)).astype(int), 1, 400)
            P = [q.reshape(-1, 2)]
            for c in np.unique(m):
                g = q[m == c]
                x, y = np.meshgrid(np.arange(c + 1), np.arange(c + 1))
                x, y = x[x + y <= c] / c, y[x + y <= c] / c
                P.append((g[:, None, 0] * (1 - x - y)[None, :, None] + g[:, None, 1] * x[None, :, None] + g[:, None, 2] * y[None, :, None]).reshape(-1, 2))
            P = np.concatenate(P)
            some = place(P, 4, np.arange(angles) * 2 * np.pi / angles, 2)     # all directions roughly, the two best ones exactly
            _, y, x, thin, r, lo = place(P, 1, [np.arctan2(s[4][1, 0], s[4][0, 0]) for s in some], 1)[0]
            full[y:y + thin.shape[0], x:x + thin.shape[1]] |= thin
            top = max(top, y + thin.shape[0], x + thin.shape[1])
        out[f] = q @ r.T - lo + (np.array([x, y]) + rim) * step
    return out / (top * step)


def cut(t, who):
    """
    The surface taken apart along the borders of its regions and wherever more than two triangles share an edge (thin places the reducer has welded together): only a
    clean sheet can be laid flat. Returns triangles with vertices of their own for every sheet, the old number of each vertex, and the regions, now each in one piece.
    """
    f, k = np.repeat(np.arange(len(t)), 3), np.tile(np.arange(3), len(t))
    a, b = t[f, k], t[f, (k + 1) % 3]
    key = np.minimum(a, b) * (t.max() + 1) + np.maximum(a, b)
    o = np.argsort(key, kind='stable')
    _, first, many = np.unique(key[o], return_index=True, return_counts=True)
    i, j = o[first[many == 2]], o[first[many == 2] + 1]
    ok = (who[f[i]] == who[f[j]]) & (a[i] == b[j])
    i, j = i[ok], j[ok]
    here, there = 3 * f + k, 3 * f + (k + 1) % 3
    x, y = np.concatenate([here[i], there[i]]), np.concatenate([there[j], here[j]])
    corner = connected_components(coo_matrix((np.ones(len(x)), (x, y)), (3 * len(t),) * 2), directed=False)[1]
    back = np.empty(corner.max() + 1, np.int64)
    back[corner] = t.ravel()
    sheet = connected_components(coo_matrix((np.ones(len(i)), (f[i], f[j])), (len(t),) * 2), directed=False)[1]
    return corner.reshape(-1, 3), back, sheet


def stretched(v, t, uv, who):
    """For every region the share of its surface that is laid out much too large, much too small, or turned over."""
    k = who.max() + 1
    real = tri.area(v, t) + 1e-14
    flat = np.cross(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]) / 2
    turn = np.sign(np.bincount(who, flat, k))[who]
    ratio = flat * turn / real
    middle = np.empty(k)
    o = np.lexsort((ratio, who))
    first = np.searchsorted(who[o], np.arange(k + 1))
    for i in range(k):
        r, a = ratio[o[first[i]:first[i + 1]]], real[o[first[i]:first[i + 1]]]
        middle[i] = r[np.searchsorted(np.cumsum(a), a.sum() / 2).clip(0, len(r) - 1)]
    ratio /= np.maximum(middle, 1e-20)[who]
    big = np.bincount(who, np.maximum(ratio - 8, 0) * real, k)
    return (np.bincount(who, real * ((ratio < 0.12) | (ratio > 8)), k) + big) / np.bincount(who, real, k)


def twice(uv, who, pixel, inside=0.02):
    """Pairs of triangles of one region that lie on one another once laid flat: both claim the same pixel. pixel: its size in the units of uv."""
    q = uv / pixel
    o = np.argsort(who, kind='stable')
    q = q - np.floor(np.minimum.reduceat(q[o].min(1), np.searchsorted(who[o], np.arange(who.max() + 1)), axis=0))[who][:, None]
    lo = np.floor(q.min(1)).astype(np.int64)
    wide = (np.ceil(q.max(1)).astype(np.int64) - lo + 1).max(1)
    d1, d2 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    det = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]
    det = np.where(np.abs(det) < 1e-9, np.inf, det)
    keys, own = [], []
    for w in np.unique(wide):                                            # triangles of one size at once
        g, y, x = np.flatnonzero(wide == w), *(c.ravel() for c in np.mgrid[0:w, 0:w])
        for i in np.array_split(g, len(g) * w * w // 4_000_000 + 1):
            X, Y = lo[i, 0][:, None] + x, lo[i, 1][:, None] + y
            a, b = X + 0.5 - q[i, 0, 0][:, None], Y + 0.5 - q[i, 0, 1][:, None]
            r = (a * d2[i, 1][:, None] - b * d2[i, 0][:, None]) / det[i][:, None]
            s = (b * d1[i, 0][:, None] - a * d1[i, 1][:, None]) / det[i][:, None]
            m = (r > inside) & (s > inside) & (r + s < 1 - inside) & np.isfinite(det[i])[:, None]
            keys.append(((who[i][:, None] << 40) + (Y << 20) + X)[m])
            own.append(np.broadcast_to(i[:, None], m.shape)[m])
    keys, own = np.concatenate(keys), np.concatenate(own)
    o = np.argsort(keys, kind='stable')
    keys, own = keys[o], own[o]
    e = np.flatnonzero(keys[1:] == keys[:-1])
    return np.unique(np.c_[own[e], own[e + 1]], axis=0)


def unfold(v, t, uv, who, size, scale=None, rounds=12):
    """A region can be laid flat without stretching and still come to lie on itself, like a ribbon wound round an arm: two places would share their pixels and one would show the
    picture of the other. The smaller of the two becomes a region of its own. t: triangles of clean sheets (cut)."""
    who = np.unique(who, return_inverse=True)[1]
    area = tri.area(v, t) * (1 if scale is None else scale ** 2)
    pixel = np.sqrt(area.sum() / 0.6) / size / 1.6                          # stricter than the picture itself
    near = neighbours(t)
    for turn in range(rounds):
        real, flat = np.bincount(who, area), np.bincount(who, np.abs(np.cross(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])) / 2)
        pairs = twice(uv * np.sqrt(real / np.maximum(flat, 1e-4 * real + 1e-20))[who][:, None, None], who, pixel)
        if not len(pairs):
            break
        on = np.zeros(len(t), bool)
        on[pairs.ravel()] = True
        f, k = np.nonzero((near >= 0) & on[:, None])
        g = near[f, k]
        ok = on[g] & (who[f] == who[g])
        patch = connected_components(coo_matrix((np.ones(ok.sum()), (f[ok], g[ok])), (len(t),) * 2), directed=False)[1]
        large = np.bincount(patch, area * on)
        P = np.unique(np.sort(patch[pairs], axis=1), axis=0)
        P = P[np.argsort(large[P].min(1))]
        off, self_ = set(), set()
        for a, b in P:
            if a == b:
                self_.add(a)
            elif a not in off and b not in off:
                off.add(a if large[a] < large[b] else b)
        top = who.max() + 1
        for a in off - self_:
            who[patch == a] = top
            top += 1
        beside = [[] for _ in range(len(t))] if self_ else None
        for a, b in pairs if self_ else ():
            beside[a].append(b)
            beside[b].append(a)
        for a in self_:                                                  # so tightly folded that both leaves hang together: every triangle goes to the first leaf where it lies on none
            leaf, todo = {}, set(np.flatnonzero(patch == a).tolist())
            while todo:
                row = [min(todo)]
                todo.discard(row[0])
                for f in row:                                            # from neighbour to neighbour, so that a leaf stays in one piece
                    taken = {leaf[g] for g in beside[f] if g in leaf}
                    leaf[f] = next(k for k in range(len(taken) + 1) if k not in taken)
                    for g in near[f]:
                        if g in todo:
                            todo.discard(g)
                            row.append(g)
            f, w = np.array(list(leaf)), np.array(list(leaf.values()))
            who[f] = np.where(w > 0, top + w - 1, who[f]) if a not in off else top + w
            top += w.max() + 1
        print(f'  {len(pairs)} pairs of triangles lay on one another: {len(off)} patches taken apart, {len(self_)} cut', flush=True)
        who = np.unique(who, return_inverse=True)[1]
    else:
        print(f'  WARNING: {len(twice(uv, who, pixel))} pairs of triangles still lie on one another', flush=True)
    return who


def unwrap(v, t, size, who=None, gap=3, scale=None, grid=640):
    """Places (triangles, 3, 2) between 0 and 1, v upwards, for a picture of size pixels. A region that cannot be laid flat well is cut again."""
    who = charts(v, t) if who is None else who
    t, back, who = cut(t, who)
    v = v[back]
    uv, todo, limit = np.zeros((len(t), 3, 2)), np.arange(len(t)), 38.0
    for turn in range(4):
        x, y = np.unique(t[todo], return_inverse=True)
        some = np.unique(who[todo], return_inverse=True)[1]
        if turn == 3:                                                    # what is left goes in small pieces, each looked at from the side it faces
            for i in range(some.max() + 1):
                f = todo[some == i]
                x, y = np.unique(t[f], return_inverse=True)
                who[f] = who.max() + 1 + charts(v[x], y.reshape(-1, 3), limit=25.0, least=0.0)
            some = np.unique(who[todo], return_inverse=True)[1]
            n = np.cross(v[t[todo, 1]] - v[t[todo, 0]], v[t[todo, 2]] - v[t[todo, 0]])
            m = np.stack([np.bincount(some, n[:, c]) for c in range(3)], 1)
            m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-20
            a = np.cross(m, np.where(np.abs(m[:, 2:]) < 0.8, [[0.0, 0, 1]], [[1.0, 0, 0]]))
            a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-20
            b = np.cross(m, a)
            q = v[t[todo]]
            uv[todo] = np.stack([np.einsum('nkj,nj->nk', q, a[some]), np.einsum('nkj,nj->nk', q, b[some])], 2)
            break
        with tempfile.TemporaryDirectory() as d:
            tri.write_raw(f'{d}/a', v[x], y.reshape(-1, 3))
            np.save(f'{d}/c.npy', some)
            r = subprocess.run([BLENDER, '-b', '--factory-startup', '--disable-autoexec', '--python', str(tri.HERE / 'unwrap.py'), '--', f'{d}/a', f'{d}/c.npy', f'{d}/b.npy'], capture_output=True, text=True)
            assert 'unwrapped' in r.stdout, r.stdout[-2000:] + r.stderr[-2000:]
            uv[todo] = np.load(f'{d}/b.npy').astype(float)
        bad = np.where(stretched(v, t[todo], uv[todo], some) > 0.02)[0]
        if not len(bad):
            break
        keep = np.isin(some, bad)
        again, some, k = todo[keep], some[keep], who.max() + 1
        for i in bad:
            f = again[some == i]
            x, y = np.unique(t[f], return_inverse=True)
            w = charts(v[x], y.reshape(-1, 3), limit=limit, least=0.03)
            who[f] = k + w
            k += w.max() + 1
        print(f'  {len(bad)} regions did not lie flat and are cut again', flush=True)
        todo, limit = again, limit * 0.75
    return pack(v, t, uv, unfold(v, t, uv, who, size, scale), size, gap, grid=grid, scale=scale)


def split(v, t, uv, *more):
    """Vertices of their own on both sides of a seam. Returns v, t, uv a vertex, and the arrays of more a vertex."""
    key = np.c_[t.ravel().astype(np.int64), np.round(uv.reshape(-1, 2) * 65536).astype(np.int64)]
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    at = t.ravel()[first]
    return (v[at], back.reshape(-1, 3), uv.reshape(-1, 2)[first], *[a[at] for a in more])


def fill(uv, t, size):
    """For every pixel of the picture whose middle lies in a triangle: the triangle (or -1) and its weights."""
    p = uv[t] * size - 0.5
    p[..., 1] = size - 1 - p[..., 1]                                    # rows run downwards
    who = np.full(size * size, -1, np.int32)
    w = np.zeros((size * size, 2), np.float32)
    lo = np.maximum(np.ceil(p.min(1) - 1e-6), 0).astype(int)
    hi = np.minimum(np.floor(p.max(1) + 1e-6), size - 1).astype(int)
    n = (hi - lo + 1).clip(0)
    d = (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 2, 0] - p[:, 0, 0]) * (p[:, 1, 1] - p[:, 0, 1])
    d = np.where(np.abs(d) < 1e-12, 1e-12, d)
    order = np.argsort(n[:, 0] * n[:, 1])
    k = n[order, 0] * n[order, 1]
    order = order[k > 0]
    k = k[k > 0]
    cuts = np.searchsorted(np.cumsum(k), np.arange(4_000_000, k.sum() + 4_000_000, 4_000_000)) + 1
    for part in np.split(order, np.minimum(cuts, len(order))):
        if not len(part):
            continue
        m = n[part, 0] * n[part, 1]
        q = np.repeat(part, m)
        i = np.arange(m.sum()) - np.repeat(np.cumsum(m) - m, m)
        x = lo[q, 0] + i % n[q, 0]
        y = lo[q, 1] + i // n[q, 0]
        a, b, c = p[q, 0], p[q, 1], p[q, 2]
        w1 = ((x - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (y - a[:, 1])) / d[q]
        w2 = ((b[:, 0] - a[:, 0]) * (y - a[:, 1]) - (x - a[:, 0]) * (b[:, 1] - a[:, 1])) / d[q]
        ok = (w1 >= -1e-6) & (w2 >= -1e-6) & (w1 + w2 <= 1 + 1e-6)
        at = (y * size + x)[ok]
        who[at] = q[ok]
        w[at] = np.stack([w1[ok], w2[ok]], 1)
    return who, w


class Fine:
    """The fine surface: asked for the values of its vertices near any point, in the same connected piece and on the side a direction looks to.
    A strap that lies on another would lend it its own lower side otherwise."""
    APART = 100.0                                                        # metres between two pieces, as a fourth coordinate

    def __init__(self, v, t, n, values):
        self.v, self.n, self.x = v.astype(np.float32), n.astype(np.float32), values.astype(np.float32)
        self.piece = np.full(len(v), -1)
        self.piece[t.ravel()] = np.repeat(tri.shells(t, len(v)), 3)
        self.tree = cKDTree(np.c_[self.v, self.piece * self.APART])
        e = self.v[t[:, 0]] - self.v[t[:, 1]]
        self.h = float(np.median(np.linalg.norm(e, axis=1)))

    def pieces(self, v):
        """Which piece each of these vertices belongs to; the surface with fewer triangles keeps some of the fine one, where they were."""
        key = lambda a: np.ascontiguousarray(a.astype(np.float32) + 0.0).view(np.dtype((np.void, 12))).ravel()
        all_, some = key(self.v), key(v)
        order = np.argsort(all_)
        i = order[np.minimum(np.searchsorted(all_[order], some), len(order) - 1)]
        lost = np.flatnonzero((self.v[i] != v.astype(np.float32)).any(1))
        if len(lost):
            i[lost] = cKDTree(self.v).query(v[lost])[1]
        return self.piece[i]

    def near(self, p, n, piece, k):
        d, i = self.tree.query(np.c_[p.astype(np.float32), piece * self.APART], k=min(k, len(self.v)), workers=-1)
        same = np.clip(np.einsum('nkj,nj->nk', self.n[i], n), 0, 1) ** 4
        w = np.log(same + 1e-30) - 1.4 * (d / self.h) ** 2
        w = np.exp(w - w.max(1, keepdims=True))
        w /= w.sum(1, keepdims=True)
        return np.einsum('nk,nkj->nj', w, self.x[i]), (w * d).sum(1), same.max(1)

    def ask(self, p, n, piece, k=6):
        """Weighted mean of the nearest vertices, the more the better they look the same way as n; where none does, it is looked for further away. Also how far they are."""
        x, d, same = self.near(p, n, piece, k)
        poor = np.flatnonzero(same < 0.1)
        if len(poor):
            x[poor], d[poor] = self.near(p[poor], n[poor], piece[poor], 8 * k)[:2]
        return x, d


def spread(img, known):
    """Carries the colours at the edge of the islands on into the gaps, so that no foreign colour bleeds in when the picture is made smaller."""
    i = ndimage.distance_transform_edt(~known, return_distances=False, return_indices=True)
    return img[tuple(i)]
