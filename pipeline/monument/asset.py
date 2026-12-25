"""
From fine sculpted parts to what the app loads: levels of detail with places on common pictures, and those pictures.
A part: dict(name, v, t, look, sharp=1.0, texel=0.8, c=None, solid=True, hide=True)
  v      metres: x where it looks, y its left, z up. The app has x right, y up, and looks along -z: TURN.
  look   which material the shader uses (LOOK in src/world/monuments.glsl.ts)
  sharp  how much finer than the rest this part is kept in triangles; the same to the power of texel in the pictures
  c      colours a vertex, linear light, for painted figures
  solid  whether it throws shade on the others; hide: whether what nobody can see is left out
"""
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import sparse
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

sys.path.append(str(Path(__file__).resolve().parent.parent))

import atlas  # noqa: E402
import light  # noqa: E402
import tri  # noqa: E402
from arrays import Pack  # noqa: E402

T0 = time.time()
SKY = int(os.environ.get('MONUMENT_SKY', 160))                              # directions looked into for the shade; fewer for a trial
TURN = np.array([[0.0, -1, 0], [0, 0, 1], [-1, 0, 0]])


def log(*a):
    print(f'{time.time() - T0:7.1f}', *a, flush=True)


def pieces(t, n, limit=65500):
    """Triangles in groups that need fewer than limit vertices each; neighbours in space stay together because the index is sorted by the reducer."""
    out, start = [], 0
    while start < len(t):
        lo, hi = 1, len(t) - start
        while lo < hi:
            m = (lo + hi + 1) // 2
            if len(np.unique(t[start:start + m])) <= limit:
                lo = m
            else:
                hi = m - 1
        out.append(t[start:start + lo])
        start += lo
    return out


def order(v, t):
    """Triangles along a curve that keeps neighbours together, and vertices in the order of their first use: smaller files, faster drawing."""
    c = v[t].mean(1)
    q = ((c - c.min(0)) / np.ptp(c, axis=0).max() * 1023).astype(np.int64)
    key = np.zeros(len(t), np.int64)
    for b in range(10):
        for k in range(3):
            key |= ((q[:, k] >> b) & 1) << (3 * b + k)
    t = t[np.argsort(key, kind='stable')]
    first = np.unique(t.ravel(), return_index=True)
    rank = np.argsort(np.argsort(first[1]))
    at = np.empty(len(v), np.int64)
    at[first[0]] = rank
    back = np.empty(len(first[0]), np.int64)
    back[rank] = first[0]
    return at[t], back


def facing(n, own, v, t):
    """Sums of normals to length one. Where thin sheets meet back to back the sum is nothing: there a vertex keeps its own, or takes that of its largest triangle."""
    c, face = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), np.zeros_like(v)
    last = np.argsort(np.linalg.norm(c, axis=1))
    face[t[last].ravel()] = np.repeat(c[last], 3, 0)
    for other in (own, face / (np.linalg.norm(face, axis=1, keepdims=True) + 1e-20)):
        n = np.where(np.linalg.norm(n, axis=1, keepdims=True) < 0.3, other, n)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-20)


def sweep(v, t, least=1e-6):
    """Without triangles that have no area, and without crumbs: loose pieces smaller than a square millimetre."""
    a = np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1) / 2
    e = np.concatenate([t[:, :2], t[:, 1:]])
    _, who = connected_components(sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (len(v), len(v))), directed=False)
    return light.drop(v, t[(a > 1e-12) & (np.bincount(who[t[:, 0]], a, len(v))[who[t[:, 0]]] > least)])


def share(parts, count, first):
    """The error in metres that leaves about count triangles in all parts together, each kept finer by its own sharpness.
    first: an error far below that one. What it takes away is gone before the search, which then is several times as fast."""
    with ThreadPoolExecutor(3) as ex:
        parts = [dict(p, v=r[0], t=r[1]) for p, r in zip(parts, ex.map(lambda p: tri.simplify(p['v'], p['t'], 4, first / p['sharp']), parts))]
    log('  left to search in', sum(len(p['t']) for p in parts))
    lo, hi, best = 2 * first, 0.03, None
    for _ in range(7):
        e = (lo * hi) ** 0.5
        with ThreadPoolExecutor(3) as ex:
            r = list(ex.map(lambda p: tri.simplify(p['v'], p['t'], 4, e / p['sharp']), parts))
        n = sum(len(x[1]) for x in r)
        log(f'  error {e * 1e3:.2f} mm -> {n} triangles')
        if best is None or abs(n - count) < abs(best[0] - count):
            best = n, e, r
        if abs(n / count - 1) < 0.04:
            break
        lo, hi = (e, hi) if n > count else (lo, e)
    return best[1], best[2]


def hang(tufts, at, colour, uv):
    """
    Tufts of hair are thinner than the error of the finest level and have no pictures of their own. Each takes the light and colour of one point of the surface
    close to its root: the one whose colour is most like its own. at, colour, uv: points of the pictures. Gives vertices, triangles and places in the pictures.
    """
    v, t = np.asarray(tufts['v'], float), np.asarray(tufts['t'], np.int64)
    e = np.concatenate([t[:, :2], t[:, 1:]])
    many, who = connected_components(sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (len(v), len(v))), directed=False)
    tree = cKDTree(at)
    d, _ = tree.query(v, workers=3)
    root = np.lexsort((d, who))
    root = root[np.unique(who[root], return_index=True)[1]]
    own = np.stack([np.bincount(who, tufts['c'][:, c], many) / np.bincount(who, minlength=many) for c in range(3)], 1)
    far, i = tree.query(v[root], k=80, distance_upper_bound=d[root].max() + 0.004, workers=3)
    miss = i == len(at)
    i[miss] = 0
    off = np.linalg.norm(np.sqrt(colour[i]) - np.sqrt(own)[:, None], axis=2) + 8 * (far - far[:, :1]) + np.where(miss, 9, 0) + np.random.default_rng(3).random(i.shape) * 0.03
    return v, t, uv[i[np.arange(many), off.argmin(1)]][who]


def fit(size):
    """The finest step in which places up to this far from the middle fit into 16 bits."""
    return next(u for u in (2e-5, 5e-5, 1e-4, 2e-4, 4e-4) if size < 32000 * u)


def crowd(level, who, homes, stand):
    """
    Many figures out of few bodies and heads, which share their pictures, as one surface for the far level. who: the figure or head that each part belongs to;
    homes: where that one was built; stand: dict(who=(numbers), at=(x, y, z), turn=degrees to its left, scale). Also says for every vertex how far it is turned (2048 steps).
    """
    v, t, uv, part, n, ao, tint = level
    out, turns, first = [], [], 0
    for s in stand:
        step = int(round(s.get('turn', 0) / 360 * 2048)) % 2048
        a = step / 2048 * 2 * np.pi
        R = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
        own = who[part]
        for i in s['who']:
            f = t[own[t[:, 0]] == i]
            use, g = np.unique(f, return_inverse=True)
            p = (v[use] @ TURN - homes[i]) * s.get('scale', 1.0) @ R.T + np.asarray(s['at'], float)      # TURN is a rotation: its transpose turns back
            out.append((p @ TURN.T, g.reshape(-1, 3) + first, uv[use], part[use], n[use] @ TURN @ R.T @ TURN.T, ao[use], tint[use]))
            turns.append(np.full(len(use), step))
            first += len(use)
    return tuple(np.concatenate(k) for k in zip(*out)), np.concatenate(turns)


def build(name, parts, out, *how, **more):
    """The four files of one set, see files(). They change at one stroke, because the pictures of one build do not fit the surfaces of another."""
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.', dir=out) as d:
        r = files(name, parts, Path(d), *how, **more)
        for f in Path(d).iterdir():
            os.replace(f, out / f.name)
    return r


def files(name, parts, out, size, levels, obstacles=(), sky=SKY, cell=0.005, colour=False, quality=90, plain=False, lamps=(), tufts=None, stand=None):
    """Writes name.bin (all levels but the last), name-far.bin (the last one), name-form.webp (normal and shade), and name-look.webp (hollows and edges, or colour;
    half as large, like the hollows, if the colours are plain). With lamps the picture of the hollows (green) also says what the floodlights reach: red those above, blue
    those that shine up from the ground. tufts: a part of fine hair that only the first level shows, as it is.
    stand: many figures made of the parts, see crowd(); a part then also has who (a number) and home (the place it was built at). name.bin then holds each
    of them once and says where they stand, so that the app draws every figure on its own, as fine as it is near."""
    solids = np.concatenate([light.points(p['v'], p['t'], cell) for p in parts if p.get('solid', True)] + [light.points(v, t, 1.8 * cell) for v, t in obstacles])
    solids = solids[np.unique(np.floor((solids - solids.min(0)) / (0.7 * cell)).astype(np.int64) @ np.array([1 << 42, 1 << 21, 1]), return_index=True)[1]]
    log('points in the way', len(solids))
    todo = []
    for p in parts:
        p['v'], p['t'] = np.asarray(p['v'], float), np.asarray(p['t'], np.int64)
        p.setdefault('sharp', 1.0)
        more = [p['c']] if p.get('c') is not None else []
        # long thin triangles are cut up: the pictures ask the points nearby, and along the edge of a strap those would lie on its face here and on its side there
        p['v'], p['t'], n, *more = tri.refine(p['v'], p['t'], p.get('grain', 1.0) * cell, tri.normals(p['v'], p['t']), *more)
        if more:
            p['c'] = more[0]
        p['n'] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    # all parts in one go: what is in the way is then sorted once for each direction
    v, n = np.concatenate([p['v'] for p in parts]).astype(np.float32), np.concatenate([p['n'] for p in parts]).astype(np.float32)
    rays = [*light.sky(v, n, solids, cell=cell, k=sky)] + ([light.reach(v, n, solids, lamps, cell)] if len(lamps) and not colour else [])
    log('light on', len(v), 'points')
    rays = [np.split(r, np.cumsum([len(p['v']) for p in parts])[:-1]) for r in rays]
    del v, n
    for p, s, seen, *r in zip(parts, *rays):
        G = light.graph(p['t'], len(p['v']))
        s, *r = light.uncover(G, s, *r)
        p['ao'] = 0.5 * s + 0.5 * (G @ s)
        p['hollow'] = np.clip(sum(light.cavity(p['v'], p['t'], p['n'], a / p['sharp'], G) * w for a, w in ((0.008, 2.2), (0.025, 2.6))), -1, 1)
        more = p['c'] if p.get('c') is not None else np.zeros((len(p['v']), 3))
        if r:
            more[:, :2] = 0.5 * r[0] + 0.5 * (G @ r[0])
        fine = np.c_[p['n'] @ TURN.T, p['ao'], p['hollow'], more]
        # what can be seen from nowhere is left out; the pictures ask the whole fine surface
        t = light.visible_part(p['v'], p['t'], seen, 4 * cell) if p.get('hide', True) else p['t']
        if len(t) == 0:
            log(p['name'], 'cannot be seen at all')
            continue
        p['ask'] = atlas.Fine(p['v'], p['t'], p['n'], fine)
        v, t = light.drop(p['v'], t)
        log(p['name'], len(p['t']), 'triangles,', len(t), 'can be seen')
        todo.append(dict(p, v=v, t=t))
    e, coarse = share(todo, levels[0], 0.04 * cell)
    coarse = [sweep(r[0], r[1]) for r in coarse]
    for p, r in zip(todo, coarse):
        if len(r[1]) == 0:
            log(f"WARNING: nothing is left of {p['name']}, it is thinner than {e / p['sharp'] * 1e3:.2f} mm")
    todo, coarse = zip(*[(p, r) for p, r in zip(todo, coarse) if len(r[1])])
    V, F, LOOK, WHO, SC, PIECE, k = [], [], [], [], [], [], 0
    uvs = []
    first = 0
    for p, r in zip(todo, coarse):
        v, t = r[0], r[1]
        w = atlas.charts(v, t, limit=p.get('bend', 50.0), least=p.get('least', 0.0008))
        V.append(v)
        F.append(t + first)
        first += len(v)
        WHO.append(w + k)
        k += w.max() + 1
        SC.append(np.full(len(t), p['sharp'] ** p.get('texel', 0.8)))
        LOOK.append(np.full(len(t), len(uvs)))
        PIECE.append(p['ask'].pieces(v)[t[:, 0]])
        uvs.append(p)
    v, t, who, sc, of, piece = [np.concatenate(k) for k in (V, F, WHO, SC, LOOK, PIECE)]
    log('regions', k)
    uv = atlas.unwrap(v, t, size, who, scale=sc, **(dict(gap=2, grid=1200) if sky >= 160 else {}))         # laid out more closely, which takes a minute
    cover = np.abs(np.cross(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])).sum() / 2
    part = np.zeros(len(v), np.int64)
    part[t.ravel()] = np.repeat(of, 3)
    v, t, uv, part = atlas.split(v, t, uv, part)
    n = tri.normals(v, t)
    # a seam must not show: both sides get the same normal
    _, same = np.unique(np.c_[np.round(v * 1e6).astype(np.int64), part], axis=0, return_inverse=True)
    same = same.ravel()
    n = facing(np.stack([np.bincount(same, n[:, c]) for c in range(3)], 1)[same], n, v, t)
    at, w = atlas.fill(uv, t, size)
    on = np.where(at >= 0)[0]
    q = t[at[on]]
    W = np.c_[1 - w[on].sum(1), w[on]]
    P, N = np.einsum('nk,nkj->nj', W, v[q]), np.einsum('nk,nkj->nj', W, n[q])
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-20
    X = np.zeros((len(on), 8), np.float32)
    own = part[q[:, 0]]
    worst = 0.0
    for i, p in enumerate(todo):
        m = own == i
        X[m], d = p['ask'].ask(P[m], N[m], piece[at[on[m]]])
        worst = max(worst, float(np.quantile(d, 0.999)) if m.any() else 0)
    log(f'pictures: {cover:.2f} covered, {np.sqrt(tri.area(v, t).sum() / len(on)) * 1e3:.2f} mm a pixel, fine surface within {worst * 1e3:.1f} mm')
    if tufts is not None:
        near = np.isin(np.array([p['look'] for p in todo])[own], tufts['on'])
        tufts = hang(tufts, P[near], X[near, 5:8], np.stack([(on % size + 0.5) / size, 1 - (on // size + 0.5) / size], 1)[near]) + (tufts['look'],)       # rows of a picture run downwards
    img = np.zeros((size * size, 8), np.float32)
    img[on] = X
    img = atlas.spread(img.reshape(size, size, 8), (at >= 0).reshape(size, size))
    m = img[..., :3] / (np.linalg.norm(img[..., :3], axis=2, keepdims=True) + 1e-9)
    rng = np.random.default_rng(1)
    form = np.concatenate([m * 0.5 + 0.5, np.clip(img[..., 3:4], 0, 1)], 2) * 255
    form = np.clip(np.floor(form + rng.random(form.shape)), 0, 255).astype(np.uint8)
    form[..., 3] = np.maximum(form[..., 3], 1)                           # fully clear pixels would lose their colour
    Image.fromarray(form).save(out / f'{name}-form.webp', lossless=True, quality=70, method=4, exact=True)
    if colour:
        look = np.clip(img[..., 5:8], 0, 1) ** (1 / 2.2) * 255 + 0.5
        look = Image.fromarray(look.astype(np.uint8))
        (look.resize((size // 2, size // 2), Image.LANCZOS) if plain else look).save(out / f'{name}-look.webp', quality=quality, method=6)
    else:
        up, down = img[..., 5:7].transpose(2, 0, 1) if len(lamps) else (np.ones((size, size)),) * 2
        look = np.stack([up * 255, img[..., 4] * 127.5 + 128, down * 255], 2)
        Image.fromarray(np.clip(look, 0, 255).astype(np.uint8)).resize((size // 2, size // 2), Image.LANCZOS).save(out / f'{name}-look.webp', quality=quality, method=6)
    log('pictures written', [round((out / f'{name}-{k}.webp').stat().st_size / 1e6, 2) for k in ('form', 'look')], 'MB')
    looks = np.array([p['look'] for p in todo])
    ao, tint, ofv = np.zeros(len(v)), np.zeros((len(v), 3)), np.zeros(len(v), np.int64)
    ofv[t.ravel()] = np.repeat(piece, 3)
    for i, p in enumerate(todo):
        m = part == i
        if m.any():
            r = p['ask'].ask(v[m], n[m], ofv[m])[0]
            ao[m], tint[m] = r[:, 3], r[:, 5:8]
    v, n = v @ TURN.T, n @ TURN.T
    radius = 1.0 if stand else float(np.linalg.norm(v - (v.min(0) + v.max(0)) / 2, axis=1).max())        # figures in a row are not one large one
    now = (v, t, uv, part, n, ao, tint)
    chain, off = [now], [0.0]                                            # off: how far the surface of each level can lie beside that of the first
    for c, limit in zip(levels[1:-1], (0.003, 0.01, 0.03)):              # along the seams of the pictures there is a limit to how coarse it can get
        v0, t0, uv0, p0, n0, a0, c0 = now
        x, y, u, src, err = tri.simplify(v0, t0, c, limit * max(1, radius), np.c_[uv0, 0.02 * n0], 1.0)
        log(f'level of {len(y)} triangles, error {err * 1e3:.1f} mm')
        now = (x, y, uv0[src], p0[src], n0[src], a0[src], c0[src])
        chain.append(now)
        off.append(off[-1] + err)
    # the last level is drawn without pictures, so it has no seams either
    v0, t0, uv0, p0, n0, a0, c0 = chain[0]
    one, back = np.unique(np.c_[np.round(v0 * 2e4).astype(np.int64), p0], axis=0, return_index=True, return_inverse=True)[1:]
    x, y = v0[one], back.ravel()[t0]
    y = y[(y[:, 0] != y[:, 1]) & (y[:, 1] != y[:, 2]) & (y[:, 2] != y[:, 0])]
    for limit in (0.01, 0.02, 0.04, 0.08, 0.16):                        # what is smaller than the limit may vanish, so it starts low
        got = tri.simplify(x, y, levels[-1], limit * max(1, radius), prune=True)
        if len(got[1]) <= 1.1 * levels[-1]:
            break
    x, y, _, src, err = got
    log(f'last level: {len(y)} triangles, error {err * 1e3:.1f} mm')
    src = one[src]
    off.append(err)
    chain.append((x, y, uv0[src], p0[src], n0[src], a0[src], c0[src]))
    if tufts is not None:
        tv, tt, tu, look = tufts
        v0, t0, u0, p0, n0, a0, c0 = chain[0]
        chain[0] = (np.concatenate([v0, tv @ TURN.T]), np.concatenate([t0, tt + len(v0)]), np.concatenate([u0, tu]), np.r_[p0, np.full(len(tv), len(looks))],
                    np.concatenate([n0, tri.normals(tv, tt) @ TURN.T]), np.r_[a0, np.ones(len(tv))], np.concatenate([c0, np.zeros((len(tv), 3))]))
        looks = np.r_[looks, look]
        log(len(tt), 'triangles of fine hair')
    turn = [np.zeros(len(c[0]), int) for c in chain]
    who = np.array([p.get('who', 0) for p in todo])
    if tufts is not None:
        who = np.r_[who, 0]
    more = {}
    if stand:
        homes = {p.get('who', 0): np.asarray(p.get('home', (0, 0, 0)), float) for p in todo}
        chain[-1], turn[-1] = crowd(chain[-1], who, homes, stand)
        back_home = np.array([homes[w] for w in who]) @ TURN.T
        chain[:-1] = [(c[0] - back_home[c[3]], *c[1:]) for c in chain[:-1]]
        more = dict(stand=[[int(i), *np.round(TURN @ np.asarray(s['at'], float), 4).tolist(), round(float(np.radians(s.get('turn', 0))), 5), s.get('scale', 1.0)] for s in stand for i in s['who']])
    sizes, balls = [], []
    for suffix, some, by in (('', chain[:-1], turn[:-1]), ('-far', chain[-1:], turn[-1:])):
        all_v = some[0][0]
        if not stand:
            all_v = chain[0][0]                                          # both files of one figure have the same middle and step
        middle = (all_v.min(0) + all_v.max(0)) / 2
        radius, unit = float(np.linalg.norm(all_v - middle, axis=1).max()), fit(np.abs(all_v - middle).max())
        area = float(tri.area(*(some if stand else chain)[0][:2]).sum())
        balls.append((middle, radius))
        f = Pack()
        counts, of = [], []
        for l, (v1, t1, u1, p1, n1, a1, c1) in enumerate(some):
            tt, back = order(v1, t1)
            v2, u2, p2, n2, a2, c2 = v1[back], u1[back], p1[back], n1[back], a1[back], c1[back]
            kind = looks[p2] + 16 * by[l][back]
            if stand and not suffix:
                whose = who[p2[tt[:, 0]]]
                groups = [(g, int(b)) for b in np.unique(whose) for g in pieces(tt[whose == b], len(v2))]
                of.append([b for _, b in groups])
                groups = [g for g, _ in groups]
            else:
                groups = pieces(tt, len(v2))
            counts.append(len(groups))
            for i, g in enumerate(groups):
                use = np.unique(g)
                re = np.empty(len(v2), np.int64)
                re[use] = np.arange(len(use))
                f.add(f'pos.{l}.{i}', np.c_[np.round((v2[use] - middle) / unit).astype(int), kind[use]], 'i16', 4)
                f.add(f'nor.{l}.{i}', np.round(np.c_[np.clip(n2[use], -1, 1), np.clip(a2[use], 0, 1)] * 127).astype(int), 'i8', 4)
                f.add(f'uv.{l}.{i}', np.round(np.clip(u2[use], 0, 1) * 16384).astype(int), 'i16', 2)
                f.add(f'index.{l}.{i}', re[g], 'u16', 3)
                if colour and suffix:
                    f.add(f'tint.{l}.{i}', np.round(np.clip(c2[use], 0, 1) ** 0.5 * 255).astype(int), 'u8', 3)
        sizes.append(f.write(out / f'{name}{suffix}.bin', dict(unit=unit, middle=np.round(middle, 5).tolist(), radius=round(radius, 4), area=round(area, 2), stray=[round(float(q), 5) for q in (off[-1:] if suffix else off[:-1])], sky=sky, parts=counts, **(dict(more, of=of) if of else {})))[1])
    log('files', sizes)
    return dict(levels=[len(c[1]) for c in chain], vertices=[len(c[0]) for c in chain], middle=balls[-1][0].tolist(), radius=balls[-1][1], solids=solids)
