"""
Spectators: a man and a woman who do not exist, from MakeHuman's base mesh (CC0), dressed by smoothing and lifting the skin, then
cut down to a thousand and to three hundred triangles. Both hang on the same small skeleton, so that one drawing call shows
them all. Hair, headscarf and caps are shells of which each spectator shows one. Twelve small faces, unrolled from the CC0 skins.
"""
import heapq
import json
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import body
import cloth
import head
from build import OUT, Pack

UNIT = 0.0005
MAN = dict(sex='male', old=0.30, muscle=0.50, weight=0.55, tall=1.75, race={'caucasian': 1.0}, face={})
WOMAN = dict(sex='female', old=0.25, muscle=0.40, weight=0.50, tall=1.70, race={'caucasian': 1.0}, face={})
# bones of the spectators and what they are made of
JOINTS = ['pelvis', 'waist', 'neck', 'arm_r', 'arm_l', 'fore_r', 'fore_l', 'thigh_r', 'thigh_l', 'calf_r', 'calf_l', 'foot_r', 'foot_l']
TAKES = [{'pelvis': 1, 'waist': .5}, {'waist': .5, 'back': 1, 'chest': 1, 'collar_r': 1, 'collar_l': 1, 'neck': .4}, {'neck': .6, 'head': 1}] + [{j: 1} for j in JOINTS[3:]]
FACE = 128  # pixels of a face, 220 degrees round the head and 30 cm high
LOW = 0.565  # height of its lower edge above the hip in the neutral shape


def weights():
    w = body.weights()
    out = np.zeros((body.BODY, len(JOINTS)))
    for i, t in enumerate(TAKES):
        for n, k in t.items():
            out[:, i] += k * w[:, body.NAMES.index(n)]
    for s, i in (('r', 5), ('l', 6)):
        out[:, i] += w[:, body.NAMES.index('hand_' + s)] + w[:, [len(body.BONES) + k for k, n in enumerate(body.FINGERS) if n.endswith('_' + s)]].sum(1)
    return out / out.sum(1, keepdims=True)


def closed():
    """Quads of the skin without the pockets behind eyes and lips, as triangles; the holes are filled."""
    f = body.base()[2]
    f = f[(f < body.BODY).all(1)]
    g = body.game(body.base()[0])
    H, ft, uv = head.mesh()
    mouth = uv[ft][:, :, 1].max(1) < 0.13
    mouth &= uv[ft][:, :, 0].max(1) < 0.26
    known = {tuple(sorted(q)) for q in H[~mouth].tolist()}
    w = body.weights()[:, [body.NAMES.index('head'), body.NAMES.index('neck')]].sum(1)
    near = (w[f].mean(1) > 0.15) & (g[f][:, :, 1].mean(1) > 0.535)
    f = f[[not n or tuple(sorted(q)) in known for n, q in zip(near, f.tolist())]]
    t = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    # each hole becomes a fan round one of its own points
    edges = {}
    for a, b, c in t.tolist():
        for e in ((a, b), (b, c), (c, a)):
            edges[e] = 1
    nxt = {b: a for a, b in edges if (b, a) not in edges}
    extra = []
    while nxt:
        a = next(iter(nxt))
        loop = [a]
        while nxt[loop[-1]] != a:
            loop.append(nxt[loop[-1]])
        for k in loop:
            del nxt[k]
        # a strip across the hole, better than a fan for eyes and lips
        i, j = 0, len(loop) - 1
        while j - i > 1:
            extra.append((loop[i], loop[i + 1], loop[j]))
            i += 1
            if j - i > 1:
                extra.append((loop[i], loop[j - 1], loop[j]))
                j -= 1
    return np.r_[t, np.array(extra, int).reshape(-1, 3)], f


def dressed(p, w, quads):
    """Body in clothes, game axes, and the joints."""
    v = body.shape(p)
    x = body.game(v)[:body.BODY].copy()
    J = body.skeleton(v)[0]
    j = np.array([J[body.NAMES.index(n)] for n in JOINTS + ['hand_r', 'hand_l']])
    g = body.game(body.base()[0])[:body.BODY]
    hands = np.maximum.reduce([body.weights()[:, body.NAMES.index(f'hand_{s}')] + body.weights()[:, [len(body.BONES) + k for k, n in enumerate(body.FINGERS) if n.endswith('_' + s)]].sum(1) for s in 'rl'])
    bare = np.maximum(np.clip(hands * 1.5, 0, 1), np.clip((g[:, 1] - 0.545) / 0.02, 0, 1))
    trunk = w[:, 0] + w[:, 1]
    y = cloth.smooth(x, quads, 14, keep=bare > 0.5)
    # a pullover hangs over what is under it
    y = y + np.clip(trunk * 1.4, 0, 1)[:, None] * (cloth.smooth(y, quads, 45, keep=bare > 0.5, volume=False) - y)
    foot = w[:, 11] + w[:, 12]
    y = np.where((foot > 0.6)[:, None], cloth.smooth(y, quads, 40, keep=foot < 0.6, volume=False), y)
    n = cloth.normals(y, quads)
    lift = 0.012 + 0.012 * trunk + 0.006 * (w[:, 9] + w[:, 10]) + 0.004 * foot
    return y + n * (lift * (1 - bare))[:, None], j, n


def reduce(x, t, weight, goals):
    """Half-edge collapses, cheapest first by quadric error. Returns the triangles left at each goal."""
    n = len(x)
    X = x.tolist()
    a, b, c = x[t[:, 0]], x[t[:, 1]], x[t[:, 2]]
    m = np.cross(b - a, c - a)
    area = np.linalg.norm(m, axis=1)
    m /= np.maximum(area, 1e-15)[:, None]
    d = -(m * a).sum(1)
    q = np.c_[m, d]
    k = (area * weight[t].mean(1))[:, None]
    ten = np.stack([q[:, i] * q[:, j] for i in range(4) for j in range(i, 4)], 1) * k
    Q = np.zeros((n, 10))
    for i in range(3):
        np.add.at(Q, t[:, i], ten)
    Q = Q.tolist()
    tris = {i: tuple(q) for i, q in enumerate(t.tolist())}
    of = [set() for _ in range(n)]
    for i, q in tris.items():
        for v in q:
            of[v].add(i)

    def cost(u, v):
        q = [p + r for p, r in zip(Q[u], Q[v])]
        x, y, z = X[v]
        e = q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9]
        o = X[u]
        # a little against long edges, so that flat parts stay even
        return e + 1e-7 * ((o[0] - x) ** 2 + (o[1] - y) ** 2 + (o[2] - z) ** 2)

    def around(u):
        return {v for i in of[u] for v in tris[i]} - {u}

    stamp = [0] * n
    heap = [(cost(u, v), u, v, 0, 0) for u in range(n) for v in around(u)]
    heapq.heapify(heap)

    def normal(p, q, r):
        a, b = [q[i] - p[i] for i in range(3)], [r[i] - p[i] for i in range(3)]
        return a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]

    out, goals = [], list(goals)
    while goals and heap:
        _, u, v, su, sv = heapq.heappop(heap)
        if stamp[u] != su or stamp[v] != sv or not of[u] or not of[v]:
            continue
        shared = of[u] & of[v]
        if len(shared) != 2 or len(around(u) & around(v)) != 2:
            continue
        ok = True
        for i in of[u] - shared:
            q = tris[i]
            o = normal(*(X[k] for k in q))
            m = normal(*(X[v if k == u else k] for k in q))
            s = sum(a * b for a, b in zip(o, m))
            if s <= 0.25 * (sum(a * a for a in o) * sum(a * a for a in m)) ** 0.5:
                ok = False
                break
        if not ok:
            continue
        for i in shared:
            for k in tris[i]:
                of[k].discard(i)
            del tris[i]
        for i in list(of[u]):
            tris[i] = tuple(v if k == u else k for k in tris[i])
            of[v].add(i)
        of[u] = set()
        Q[v] = [p + r for p, r in zip(Q[u], Q[v])]
        near = around(v)
        for k in near | {v}:
            stamp[k] += 1
        for k in near | {v}:
            for l in around(k):
                heapq.heappush(heap, (cost(k, l), k, l, stamp[k], stamp[l]))
                heapq.heappush(heap, (cost(l, k), l, k, stamp[l], stamp[k]))
        while goals and len(tris) <= goals[0]:
            out.append(np.array(list(tris.values())))
            goals.pop(0)
    return out


def shells(x, j, wide, rows):
    """Hair short, full and long, headscarf, cap with a peak, knitted hat: a net of points round the head for each."""
    g = body.game(body.base()[0])[:body.BODY]
    skull = x[(g[:, 1] > 0.60) & (np.abs(g[:, 0]) < 0.079)]
    c = np.array([0, np.percentile(skull[:, 1], 62), (skull[:, 2].min() + skull[:, 2].max()) / 2 + 0.004])
    d = skull - c
    r = np.linalg.norm(d, axis=1)
    u = d / r[:, None]

    def far(way):
        """Radius of the head in a direction."""
        a = u @ way
        near = r[a > 0.975]
        return near.max() if len(near) else r[np.argmax(a)]

    out = []
    for style in range(6):
        P, T = [], []
        for i in range(rows + 1):
            s = i / rows
            for k in range(wide + 1):
                e = k / wide * 2 - 1  # from one edge of the face round the back to the other
                # how far down it goes, and the edge that frames the face
                down = [0.62, 0.70, 0.62, 0.72, 0.50, 0.46][style] * np.pi
                pol = down * s
                front = [0.30, 0.36, 0.36, 0.36, 0.30, 0.31][style] * np.pi  # polar angle of the hairline over the forehead
                open_ = np.clip((pol - front) / 0.35, 0, 1)
                side = [1.18, 1.00, 0.95, 0.80, 0.0, 0.0][style]
                az = e * (np.pi - open_ * side)
                if style in (4, 5):
                    pol = pol * (1 if abs(az) < 1.6 else 1 - 0.04 * (abs(az) - 1.6))
                # az counts from the back of the head
                way = np.array([np.sin(pol) * np.sin(az), np.cos(pol), np.sin(pol) * np.cos(az)])
                edge = min(1.0, (1 - abs(e)) * 3.5) if open_ > 0.3 and style < 3 else 1.0
                thick = [0.013, 0.034, 0.022, 0.012, 0.013, 0.012][style]
                thick *= 0.25 + 0.75 * edge
                if style == 0:
                    thick *= 1.25 - 0.55 * s
                if style == 1:
                    thick *= 1 + 0.22 * np.sin(7 * az + 3 * i) * np.sin(5 * pol + k)
                if style < 3 and s > 0.93 and style != 2:
                    thick *= 0.3
                q = c + way * (far(way) + thick)
                if style in (2, 3) and s > 0.72:
                    # hangs down on the shoulders, the headscarf also over the chest
                    k2 = (s - 0.72) / 0.28
                    y0 = c[1] - 0.085
                    reach = 0.20 if style == 2 else 0.17
                    rad = 0.088 + 0.05 * k2 + (0.03 * k2 if style == 3 else 0)
                    a2 = e * (np.pi - (1.05 if style == 2 else 0.22))
                    q = np.array([rad * 1.05 * np.sin(a2), y0 - reach * k2, c[2] - 0.004 + rad * 0.92 * np.cos(a2) - (0.018 * k2 if style == 3 else 0)])
                P.append(q)
        P = np.array(P)
        w1 = wide + 1
        for i in range(rows):
            for k in range(wide):
                a = i * w1 + k
                T += [(a, a + 1, a + w1), (a + 1, a + w1 + 1, a + w1)]
        if style == 4:  # the peak
            b = len(P)
            z = far(np.array([0, 0.3, -1]) / np.linalg.norm([0, 0.3, -1]))
            for i in range(2):
                for k in range(5):
                    a = (k / 4 * 2 - 1) * 1.05
                    P = np.r_[P, [c + np.array([np.sin(a) * (0.079 + 0.012 * i), 0.052 - 0.020 * i * np.cos(a), -np.cos(a) * (z + 0.004 + 0.062 * i)])]]
            for k in range(4):
                T += [(b + k, b + k + 5, b + k + 1), (b + k + 1, b + k + 5, b + k + 6)]
        T = np.array(T)
        T = T[np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1) > 1e-7]
        # outwards
        n = np.zeros_like(P)
        m = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
        mid = P[T].mean(1) - c
        if (np.einsum('ij,ij->i', m, mid) > 0).mean() < 0.5:
            T, m = T[:, ::-1], -m
        for i in range(3):
            np.add.at(n, T[:, i], m)
        # the net closes at the back of the crown
        n[:w1] = n[:w1].sum(0)
        out.append((P, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12), T))
    return out


def faces():
    """Twelve faces in a picture of 4 by 3, each unrolled round the head."""
    men = [('young_caucasian_male', 'young_caucasian_male2', .3, 1.0), ('middleage_caucasian_male', 'young_caucasian_male2', .3, .97), ('young_caucasian_male2', 'middleage_caucasian_male', .3, .92),
           ('young_asian_male', 'young_caucasian_male', .5, .98), ('middleage_caucasian_male', 'middleage_asian_male', .4, .9), ('young_caucasian_male', 'middleage_caucasian_male', .5, .86)]
    women = [(a.replace('male', 'female').replace('female2', 'female'), b.replace('male', 'female'), k, s) for a, b, k, s in men]
    women = [(a, 'young_caucasian_female2' if b == a or b == 'young_caucasian_female' else b.replace('middleage_caucasian_female2', 'middleage_caucasian_female'), k, s) for a, b, k, s in women]
    brows = ['eyebrow009', 'eyebrow008', 'eyebrow012', 'eyebrow004', 'eyebrow010', 'eyebrow001', 'eyebrow002', 'eyebrow011', 'eyebrow004', 'eyebrow001', 'eyebrow010', 'eyebrow002']
    beards = [0.3, 0.9, 0.0, 0.15, 0.75, 0.45] + [0] * 6
    v = body.base()[0]
    A = head.atlas()
    P = A[..., 2:5]
    H, W = head.SIZE, head.SIZE
    row, col = np.mgrid[:H, :W]
    front = (row < H * 0.86)  # face, ears and scalp; the rest is mouth and neck
    zc = -0.055
    U = (np.arctan2(P[..., 0], -(P[..., 2] - zc)) / np.radians(110) * 0.5 + 0.5) * FACE
    V = (1 - (P[..., 1] - LOW) / 0.30) * FACE
    m = front & (np.hypot(P[..., 0], P[..., 2] - zc) > 0.045) & (U >= 0) & (U < FACE) & (V >= 0) & (V < FACE)
    at = (V[m].astype(int) * FACE + U[m].astype(int))
    count = np.bincount(at, minlength=FACE * FACE)
    # edges of the eyelids
    g = body.game(v)
    F = head.mesh()[0]
    e = np.sort(np.stack([F, np.roll(F, -1, 1)], -1).reshape(-1, 2), 1)
    u_, c_ = np.unique(e, axis=0, return_counts=True)
    r = np.unique(u_[c_ == 1])
    r = r[(g[r, 1] > 0.70) & (g[r, 1] < 0.76) & (np.abs(g[r, 0]) < 0.06)]
    yy, xx = np.mgrid[:FACE, :FACE] + 0.5
    sheet = np.zeros((3 * FACE, 4 * FACE, 3))
    for i, (a, b, k, s) in enumerate(men + women):
        rng = np.random.default_rng(i)
        p = dict(skin=(a, b, k), tone=(s, s * .96, s * .93), colour=(0.030, 0.021, 0.016), brow=brows[i], beard=beards[i], hair='bald')
        img = head.picture(p, v, 900 + i * 13)
        t = np.stack([np.bincount(at, img[..., c][m], minlength=FACE * FACE) for c in range(3)], 1) / np.maximum(count, 1)[:, None]
        t = t.reshape(FACE, FACE, 3)
        skin = np.median(t[int(FACE * .33):int(FACE * .42), int(FACE * .4):int(FACE * .6)].reshape(-1, 3), 0)
        neck = np.clip((yy - FACE * (0.80 - 0.10 * np.abs(xx / FACE * 2 - 1))) / 6, 0, 1)[..., None]
        t[count.reshape(FACE, FACE) == 0] = np.nan
        t = head.grow(t) * (1 - neck) + skin * 0.93 * neck
        for sd in (1, -1):
            q = g[r][g[r, 0] * sd > 0]
            qu = (np.arctan2(q[:, 0], -(q[:, 2] - zc)) / np.radians(110) * 0.5 + 0.5) * FACE
            qv = (1 - (q[:, 1] - LOW) / 0.30) * FACE
            cu, cv, ru, rv = qu.mean(), (qv.min() + qv.max()) / 2, np.ptp(qu) / 2, max(np.ptp(qv) / 2, 2.0)
            d = np.hypot((xx - cu) / ru, (yy - cv) / rv)
            white = np.clip((1.0 - d) * rv * 0.9, 0, 1)[..., None]
            iris = np.clip((rv * 1.05 - np.hypot(xx - cu, yy - cv + 0.2)) * 0.9, 0, 1)[..., None]
            t = t * (1 - white) + np.array([0.70, 0.67, 0.65]) * white
            t = t * (1 - white * iris) + (np.array([0.16, 0.10, 0.07]) * (0.7 + 0.8 * rng.random())) * white * iris
            lash = np.clip(1.2 - np.abs(d - 1.0) * rv, 0, 1) * (yy < cv + 0.3 * rv)
            t = t * (1 - 0.62 * lash)[..., None]
        sheet[(i // 4) * FACE:(i // 4 + 1) * FACE, (i % 4) * FACE:(i % 4 + 1) * FACE] = t
    from PIL import Image
    Image.fromarray((np.clip(sheet, 0, 1) * 255).round().astype(np.uint8)).save(OUT / 'crowd.webp', quality=88, method=6)
    print(f'faces: {(OUT / "crowd.webp").stat().st_size / 1e3:.0f} kB')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(1) as ex:
        painted = ex.submit(faces)
        shapes()
        painted.result()


def shapes():
    w = weights()
    t, quads = closed()
    (m, jm, nm), (f, jf, nf) = (dressed(p, w, quads) for p in (MAN, WOMAN))
    # both on the same skeleton
    J = (jm + jf) / 2
    m, f = m + w @ (J - jm)[:len(JOINTS)], f + w @ (J - jf)[:len(JOINTS)]
    x = (m + f) / 2
    g = body.game(body.base()[0])[:body.BODY]
    weight = np.ones(body.BODY)
    weight[g[:, 1] > 0.56] = 6
    weight[(g[:, 1] > 0.62) & (g[:, 2] < -0.06)] = 40
    weight[(w[:, 5] + w[:, 6] > 0.9) & (np.abs(x[:, 0]) > np.abs(J[13, 0]) - 0.01)] = 60
    levels = reduce(x, t, weight, [1450, 420])
    print('spectator:', [len(l) for l in levels], 'triangles')
    nor = nm + nf
    # normals from the full shape
    for y in (m, f):
        k = np.cross(y[t[:, 1]] - y[t[:, 0]], y[t[:, 2]] - y[t[:, 0]])
        o = np.zeros_like(y)
        for i in range(3):
            np.add.at(o, t[:, i], k)
        nor = nor + o / np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-12)
    nor /= np.linalg.norm(nor, axis=1, keepdims=True)
    zc = -0.055
    uv = np.clip(np.c_[np.arctan2(g[:, 0], -(g[:, 2] - zc)) / np.radians(110) * 0.5 + 0.5, (g[:, 1] - LOW) / 0.30], -0.5, 1.5)
    two = np.argsort(-w, 1)[:, :2]
    k = np.take_along_axis(w, two, 1)
    k = k[:, 0] / k.sum(1)
    pack = Pack()
    q = lambda v: np.round(np.asarray(v) / UNIT).astype(int)
    for l, tri in enumerate(levels):
        used = np.unique(tri)
        new = np.full(body.BODY, -1)
        new[used] = np.arange(len(used))
        parts = [[m[used], f[used], nor[used], uv[used], two[used], k[used], np.zeros(len(used)), new[tri]]]
        n = len(used)
        for s, (a, b) in enumerate(zip(shells(m, J, *((18, 9), (9, 5))[l]), shells(f, J, *((18, 9), (9, 5))[l]))):
            z = len(a[0])
            parts.append([a[0], b[0], a[1] + b[1], np.zeros((z, 2)), np.tile([2, 1], (z, 1)), np.clip((a[0][:, 1] - J[2, 1] + 0.09) / 0.12, 0, 1), np.full(z, s + 1), a[2] + n])
            n += z
        M, F, N, U, B, K, S, T = (np.concatenate([p[i] for p in parts]) for i in range(8))
        N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        pack.add(f'man.{l}', q(M), 'i16', 3)
        pack.add(f'woman.{l}', q(F - M), 'i16', 3)
        pack.add(f'nor.{l}', np.c_[np.round(N * 127), S], 'i8', 4)
        pack.add(f'uv.{l}', np.round(U * 8192), 'i16', 2)
        pack.add(f'bone.{l}', np.c_[B, np.round(K * 255), 0 * K], 'u8', 4)
        pack.add(f'index.{l}', T, 'u16', 3)
        print(f'  level {l}: {n} points, {len(T)} triangles with all hats')
    raw, z = pack.write(OUT / 'crowd.bin', dict(unit=UNIT, joints=np.round(J, 4).tolist(), ground=round(float(min(m[:, 1].min(), f[:, 1].min())), 4)))
    print(f'crowd.bin {raw / 1e3:.0f} -> {z / 1e3:.0f} kB; joints', json.dumps(np.round(J, 3).tolist()))


if __name__ == '__main__':
    main()
