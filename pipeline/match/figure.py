"""One whole player in the riding pose: suit, gloves, broom, saddle and stirrups; head with eyes, teeth and lashes; hair; gear."""
from functools import lru_cache

import numpy as np

import asset
import body
import cloth
import head
import pose
import props
import suit
from body import NAMES
from props import MAT, bind, merge, unit

B = {n: i for i, n in enumerate(NAMES)}
BROOM, STICK, EYE_R, EYE_L, HAIR = 20, 21, 22, 23, 24  # further bones, four of them for hair that swings
SKIN, EYE, TEETH, LASH, MOUTH = 0, 1, 2, 3, 4           # parts of a head


def normals(v, t, crease=0.35):
    """Normals of the corners, shared by all vertices at one place whose faces do not turn too sharply."""
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    own = np.zeros_like(v)
    for k in range(3):
        np.add.at(own, t[:, k], n)
    _, i = np.unique(np.round(v, 5), axis=0, return_inverse=True)
    i = i.ravel()
    all_ = np.zeros((i.max() + 1, 3))
    np.add.at(all_, i, own)
    size = lambda a: np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)
    a, b = all_[i] / size(all_[i]), own / size(own)
    return np.where(((a * b).sum(1) > crease)[:, None], a, b)


def join(*parts):
    out = merge(*parts)
    for k in ('b', 'w'):
        out[k] = np.concatenate([p[k] for p in parts])
    return out


def top4(w):
    """The four strongest bones of every vertex."""
    i = np.argsort(-w, 1)[:, :4]
    k = np.take_along_axis(w, i, 1)
    return np.where(k > 0, i, 0), k / k.sum(1, keepdims=True)


@lru_cache(None)
def cloths():
    """What all suits share: weights, rest places and the triangles of the three levels."""
    out, first = {}, 0
    for piece in suit.PIECES:
        c = suit.cut(piece)
        b, w = top4(c['S'] @ c['w'])
        n = c['S'].shape[0]
        out[piece] = dict(first=first, count=n, b=b, w=w, rest=c['S'] @ c['rest'], t=[cloth.triangles(q) for q in c['q']])
        first += n
    return out


def rig(v, ps):
    """Places of all bones in the riding pose."""
    P = np.zeros((28, 3))
    P[:20] = ps[1]
    at = lambda x: ps[1][B['head']] + ps[0][B['head']] @ (x - ps[4][B['head']])
    for bone, s in ((EYE_R, 'r-eye'), (EYE_L, 'l-eye')):
        P[bone] = at(eyeball(v)[s][0])
    P[STICK] = ps[1][B['hand_r']] + ps[0][B['hand_r']] @ pose.HOLE
    return P, at


def eyeball(v):
    """Middle and radius of both eyes, from the balls that fit the lids."""
    x = body.game(asset.fit('eyes/high-poly/high-poly', v))
    out = {}
    for s, side in (('r-eye', 1), ('l-eye', -1)):
        p = x[x[:, 0] * side > 0]
        A = np.c_[2 * p, np.ones(len(p))]
        k = np.linalg.lstsq(A, (p ** 2).sum(1), rcond=None)[0]
        out[s] = k[:3], np.sqrt(k[3] + k[:3] @ k[:3])
    return out


def kit(v, ps, dressed):
    """Everything drawn with the material of clothes that all ten have alike. Three levels of triangles."""
    c = cloths()
    parts, levels = [], [[], [], []]
    n = 0
    for piece in suit.PIECES:
        d = c[piece]
        parts.append(dict(v=dressed[piece], t=np.zeros((0, 3), int), uv=d['rest'], m=np.full(d['count'], MAT[piece]), b=d['b'], w=d['w']))
        for l in range(3):
            levels[l].append(d['t'][2 - l] + n)
        n += d['count']

    def add(p, on):
        nonlocal n
        parts.append(p)
        for l in on:
            levels[l].append(p['t'] + n)
        n += len(p['v'])

    R, P = ps[0], ps[1]
    for s in 'rl':
        g, w, hole, _ = props.glove(s)
        h, e = B['hand_' + s], B['fore_' + s]
        add(bind(dict(g, v=g['v'] @ R[h].T + P[h]), [h, e], w), (0, 1, 2))
    feet = {}
    for s, side in (('r', 1), ('l', -1)):
        x, r = dressed['boots'], c['boots']['rest']
        m = r[:, 0] * side > 0
        f = R[B['foot_' + s]]
        q = (x[m] - P[B['foot_' + s]]) @ f
        q = q[q[:, 1] < 0.0]  # not the leg of the boot
        front, back = q[:, 2].min(), q[:, 2].max()
        sole = (q[:, 2] > front + 0.28 * (back - front)) & (q[:, 2] < front + 0.40 * (back - front))
        low = q[sole]
        under = np.array([(low[:, 0].min() + low[:, 0].max()) / 2, low[:, 1].min() - 0.004, low[:, 2].mean()])
        feet[s] = P[B['foot_' + s]] + f @ under, np.ptp(low[:, 0]) / 2 + 0.007
    for l in range(3):
        add(bind(props.broom(l), BROOM), (l,))
        add(bind(props.saddle(l), BROOM), (l,))
        for s, side in (('r', 1), ('l', -1)):
            iron, strap, k = props.stirrup(feet[s][0], R[B['foot_' + s]], side, np.array([side * 0.068, 0.018, -0.015]), feet[s][1], l)
            foot = B['foot_' + s]
            add(bind(iron, foot), (l,))
            k = np.clip(k * 1.05, 0, 1)
            add(bind(strap, [BROOM, foot], np.stack([1 - k, k], 1)), (l,))
    out = join(*parts)
    t = [np.concatenate(l) for l in levels]
    return out, t


def arcs(v):
    """Upper and lower teeth as two curved strips, fitted to the helper teeth of a body (so they follow the jaw)."""
    x = body.game(asset.fit('teeth/teeth_base/teeth_base', v))
    return x


@lru_cache(None)
def teeth_mesh():
    """Which vertices of the CC0 teeth to keep: a coarse version by clustering, the same for all people."""
    a = asset.load('teeth/teeth_base/teeth_base')
    x = body.game(asset.fit('teeth/teeth_base/teeth_base', body.base()[0]))
    k = np.round(x / 0.0021).astype(int)
    _, first, i = np.unique(k, axis=0, return_index=True, return_inverse=True)
    t = i.ravel()[a['f']]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    t = np.unique(np.sort(t, 1), axis=0, return_index=True)[1]
    f = i.ravel()[a['f']]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])][t]
    # colour from the picture that comes with them
    uv = np.zeros((len(x), 2))
    uv[a['f'].ravel()] = a['vt'][a['ft'].ravel()]
    img = asset.picture('teeth/teeth_base/teeth_base', next((body.MH / 'assets/teeth/teeth_base').glob('*.png')).name).astype(float) / 255
    at = lambda q: img[np.clip(((1 - q[:, 1]) * img.shape[0]).astype(int), 0, img.shape[0] - 1), np.clip((q[:, 0] * img.shape[1]).astype(int), 0, img.shape[1] - 1), :3]
    return first, f, at(uv[first])


LASHES = 'eyelashes/eyelashes02/eyelashes02'
LASH_BOX = (0.745, 0.012, 0.245, 0.110)  # where the lashes lie in the picture of the head


def face(v, ps):
    """The head as drawn: skin, eyes, teeth, lashes, with the offsets of the expressions."""
    f, ft, uv = head.mesh()
    key, inv = np.unique(np.c_[f.ravel(), ft.ravel()], axis=0, return_inverse=True)
    q = inv.reshape(-1, 4)
    off = head.offsets()
    names = list(off)
    bodies = [v] + [v + off[n] for n in names]
    full = body.base()[2]
    full = full[(full < body.BODY).all(1)]
    rest = [body.game(b)[:body.BODY] for b in bodies]
    n = cloth.normals(rest[0], full)[key[:, 0]]
    w = body.weights()[:, :20][key[:, 0]].copy()
    parts = [dict(v=[r[key[:, 0]] for r in rest], n=n, uv=np.c_[uv[key[:, 1]], np.zeros(len(key))], t=cloth.triangles(q), part=SKIN, w=w)]
    one = lambda k, b: np.eye(28)[[b]].repeat(k, 0)
    # teeth, rigid with the skull except for what the expressions do to them
    i, t, col = teeth_mesh()
    x = [arcs(b)[i] for b in bodies]
    parts.append(dict(v=x, n=normals(x[0], t), uv=col, t=t, part=TEETH, w=one(len(i), B['head'])))
    # lashes
    a = asset.load(LASHES)
    X = [body.game(asset.fit(LASHES, b)) for b in bodies]
    _, u, t, k = asset.split_uv(a, X[0])
    n = normals(X[0], a['f'])[k]
    box = LASH_BOX
    parts.append(dict(v=[y[k] for y in X], n=n, uv=np.c_[box[0] + u[:, 0] * box[2], box[1] + u[:, 1] * box[3], np.zeros(len(u))], t=t, part=LASH, w=one(len(k), B['head'])))
    # eyeballs, looking to the front
    for s, bone in (('r-eye', EYE_R), ('l-eye', EYE_L)):
        c, r = eyeball(v)[s]
        th = np.radians([0, 7, 14, 21, 28, 34, 42, 55, 72, 95, 120])
        ph = np.linspace(0, 2 * np.pi, 25)
        d = np.stack([np.sin(th)[:, None] * np.cos(ph), np.sin(th)[:, None] * np.sin(ph), -np.broadcast_to(np.cos(th)[:, None], (len(th), 25))], -1)
        bulge = 1 + 0.045 * np.clip(1 - (th / np.radians(30)) ** 2, 0, 1) ** 1.2
        g = c + d * r * bulge[:, None, None]
        p = props.mesh(g.reshape(-1, 3), props.grid(g), d.reshape(-1, 3), 0)
        if ((p['v'][p['t']].mean(1) - c) * np.cross(p['v'][p['t'][:, 1]] - p['v'][p['t'][:, 0]], p['v'][p['t'][:, 2]] - p['v'][p['t'][:, 0]])).sum() < 0:
            p['t'] = p['t'][:, ::-1]
        parts.append(dict(v=[p['v']] * len(bodies), n=d.reshape(-1, 3), uv=d.reshape(-1, 3), t=p['t'], part=EYE, w=one(len(p['v']), bone)))
    # to the riding pose: with their bones, the offsets with the head
    R, P, h = ps[0], ps[1], ps[4]
    H = B['head']
    out = dict(v=[], d=[], n=[], uv=[], t=[], part=[], b=[], w=[])
    count = 0
    for p in parts:
        w = p['w']
        if w.shape[1] == 20:
            m = np.zeros((len(w), 28))
            m[:, :20] = w / w.sum(1, keepdims=True)
            w = m
        x, nn = np.zeros_like(p['v'][0]), np.zeros_like(p['n'])
        for j in np.nonzero(w.max(0) > 0)[0]:
            r, a, o = (R[H], P[H], h[H]) if j >= 20 else (R[j], P[j], h[j])
            x += w[:, [j]] * ((p['v'][0] - o) @ r.T + a)
            nn += w[:, [j]] * (p['n'] @ r.T)
        i, k = top4(w)
        out['v'].append(x)
        out['n'].append(unit(nn))
        out['d'].append(np.stack([(y - p['v'][0]) @ R[H].T for y in p['v'][1:]], 1))
        out['uv'].append(p['uv'])
        out['t'].append(p['t'] + count)
        out['part'].append(np.full(len(x), p['part']))
        out['b'].append(i)
        out['w'].append(k)
        count += len(x)
    return {k: np.concatenate(a) for k, a in out.items()}, names


def lashes(img):
    """Write the cards of the lashes into a free corner of a head's picture: white where there is a lash."""
    x, y, w, h = (np.array(LASH_BOX) * head.SIZE).astype(int)
    al = asset.picture(LASHES)[..., 3]
    al = np.asarray(asset.Image.fromarray(al).resize((w, h), asset.Image.LANCZOS), float) / 255
    y0 = head.SIZE - y - h
    img[y0 - 4:y0 + h + 4, x - 4:x + w + 4] = 0
    img[y0:y0 + h, x:x + w] = al[..., None]
    return img


def hair(p, v, at):
    """Cards of the hair in the riding pose. The last column of uv: how far from a cut (ragged there), metres."""
    name = {'shaved': None}.get(p['hair'], p['hair'])
    if not name:
        return None
    path = f'hair/{name}/{name}'
    a = asset.load(path)
    x = body.game(asset.fit(path, v))
    n = normals(x, a['f'], -2)
    X, uv, t, k = asset.split_uv(a, x)
    n = n[k]
    neck = body.game(body.joint(v, 'neck'))
    ear = body.game(body.joint(v, 'head'))
    fade = np.full(len(X), 0.2)
    w = np.zeros((len(X), 28))
    chain = None
    if name in ('braid01', 'ponytail01'):
        tail = X[:, 2] > (0.055 if name == 'ponytail01' else 0.048) + ear[2]
        # the tail hangs apart from the head: find it as the piece that goes down behind the neck
        low = X[tail]
        top = low[low[:, 1] > low[:, 1].max() - 0.03].mean(0)
        if name == 'ponytail01':
            top = np.array([0, X[tail][:, 1].max() - 0.055, ear[2] + 0.085])
        else:
            top = np.array([X[X[:, 1] < neck[1] + 0.02][:, 0].mean(), neck[1] + 0.035, X[X[:, 1] < neck[1] + 0.02][:, 2].mean() - 0.004])
        end = X[X[:, 1].argmin()]
        if p.get('cap'):
            # gathered in a short tuft under the cap
            fade = 0.10 - np.linalg.norm(X - top, axis=1) * (X[:, 2] > top[2] - 0.02)
        chain = curveline(X, top, end)
    elif name == 'long01':
        cut = neck[1] + 0.050 - 0.18 * np.clip(-X[:, 2] - 0.01, 0, 1)
        fade = X[:, 1] - cut
        top = np.array([0, ear[1] + 0.045, ear[2] + 0.055])
        end = np.array([0, neck[1] + 0.03, ear[2] + 0.075])
        chain = np.linspace(0, 1, 5)[:, None] * (end - top) + top
    t = t[(fade[t] > 0).any(1)]
    coarse = len(t)
    if chain is not None:
        # along the chain: which of its four bones, softly
        seg = np.linalg.norm(np.diff(chain, axis=0), axis=1)
        best = np.full(len(X), 1e9)
        s = np.zeros(len(X))
        for j in range(4):
            d = chain[j + 1] - chain[j]
            u = np.clip((X - chain[j]) @ d / (d @ d), 0, 1)
            e = np.linalg.norm(X - chain[j] - u[:, None] * d, axis=1)
            m = e < best
            best[m], s[m] = e[m], (j + u)[m]
        del seg
        free = np.clip(s / 0.35, 0, 1) if name != 'long01' else np.clip((ear[1] + 0.03 - X[:, 1]) / 0.06, 0, 1) * np.clip((X[:, 2] - ear[2] + 0.085) / 0.05, 0, 1)
        if name != 'long01':
            free = free * (best < 0.085) * (X[:, 2] > chain[0][2] - 0.045)
        for j in range(4):
            w[:, HAIR + j] = np.clip(1 - np.abs(s - j - 0.5), 0, 1) * free
        w[:, HAIR] += np.clip(0.5 - s, 0, 1) * free
        w[:, HAIR + 3] += np.clip(s - 3.5, 0, 1) * free
        w[:, B['head']] = 1 - w[:, HAIR:HAIR + 4].sum(1)
        chain = np.array([at(c) for c in chain])
    else:
        w[:, B['head']] = 1
    # a finer second set of triangles, bulged so that the outline is round
    X, n, uv, w, fade, fine = rounder(X, n, uv, w, fade, t)
    t = np.concatenate([fine, t])
    b, k4 = top4(np.maximum(w, 0))
    use = np.unique(t)
    back = np.full(len(X), -1)
    back[use] = np.arange(len(use))
    r = pose.turn(pose.X, np.radians(-6))
    return dict(v=at_all(X[use], at), n=n[use] @ r.T, uv=np.c_[uv, np.clip(fade, -0.3, 0.3)][use], t=back[t], b=b[use], w=k4[use], chain=chain, raw=X[use], coarse=coarse)


def rounder(X, n, uv, w, fade, t):
    """Split every triangle in four; new points are pulled onto the planes their ends lie in (Phong tessellation)."""
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    u, i = np.unique(e, axis=0, return_inverse=True)
    i = i.reshape(3, -1) + len(X)
    a, b = u[:, 0], u[:, 1]
    m = (X[a] + X[b]) / 2
    on = lambda k: m - ((m - X[k]) * n[k]).sum(1, keepdims=True) * n[k]
    same = np.clip(((n[a] * n[b]).sum(1, keepdims=True) - 0.2) / 0.4, 0, 1)
    y = m + ((on(a) + on(b)) / 2 - m) * 0.8 * same
    mid = lambda k: (k[a] + k[b]) / 2
    f = np.concatenate([np.stack(q, 1) for q in ((t[:, 0], i[0], i[2]), (i[0], t[:, 1], i[1]), (i[2], i[1], t[:, 2]), (i[0], i[1], i[2]))])
    return np.r_[X, y], np.r_[n, unit(mid(n) + 1e-9)], np.r_[uv, mid(uv)], np.r_[w, mid(w)], np.r_[fade, mid(fade)], f


def at_all(x, at):
    o = at(np.zeros(3))
    M = np.stack([at(e) - o for e in np.eye(3)], 1)
    return x @ M.T + o


def curveline(X, top, end):
    """Five points down the middle of a tail."""
    out = [top]
    for k in (0.25, 0.5, 0.75):
        y = top[1] + (end[1] - top[1]) * k
        m = (np.abs(X[:, 1] - y) < 0.02) & (X[:, 2] > top[2] - 0.05) & (np.abs(X[:, 0] - (top[0] + (end[0] - top[0]) * k)) < 0.06)
        q = X[m]
        q = q[q[:, 2] > np.percentile(q[:, 2], 45)] if len(q) else np.array([[end[0], y, top[2]]])
        out.append([q[:, 0].mean(), y, q[:, 2].mean()])
    out.append(end)
    return np.array(out)


def gear(p, v, at, locks):
    """What a player wears on the head: cap, headband, goggles."""
    f, _, _ = head.mesh()
    skin = body.game(v)[np.unique(f)]
    skin = skin[skin[:, 1] > 0.6 + (body.game(v)[:body.BODY, 1].max() - 0.849)]
    top = body.game(v)[:body.BODY, 1].max()
    eyes = np.mean([eyeball(v)[s][0] for s in ('r-eye', 'l-eye')], 0)
    pts = skin
    if locks is not None:
        h = locks['raw']
        h = h[(locks['uv'][:, 2] > 0.02) & (h[:, 1] > eyes[1] - 0.05) & (locks['w'][:, 0] > 0.6) & (locks['b'][:, 0] == B['head'])]
        from scipy.spatial import cKDTree
        h = h[cKDTree(skin).query(h)[0] < (0.016 if p.get('cap') else 0.05)]
        pts = np.r_[skin, h]
    out, covers = [], None
    centre = np.array([0, eyes[1] + 0.012, np.median(skin[:, 2])])
    if p.get('cap'):
        c, rim, covers = props.cap(pts, centre, p['cap'])
        out.append(c)
        pts = np.r_[skin, c['v']]
        if p['cap'] == 'pilot':
            # the strap under the chin
            m = np.argmin(np.abs(np.linspace(-np.pi, np.pi, 49) - np.radians(82)))
            a, b = rim[m], rim[48 - m]
            m = (np.abs(skin[:, 0]) < 0.012) & (np.abs(skin[:, 2] - eyes[2] - 0.004) < 0.026)
            low = np.array([0, skin[m][:, 1].min() - 0.0025, eyes[2] + 0.024])
            jaw = skin[(np.abs(skin[:, 1] - (a[1] + low[1]) / 2) < 0.008) & (np.abs(skin[:, 2] - (a[2] + low[2]) / 2) < 0.014)]
            wide = np.abs(jaw[:, 0]).max() + 0.0025
            half = [(a[k] + low[k]) / 2 for k in (1, 2)]
            line = props.curve([a, [wide, *half], low, [-wide, *half], b], 25)
            out.append(props.tube(line, 0.0022, 'leather', 6, flat=3.6, up=(0, 0, 1), at=1.0))
    if p.get('band'):
        out.append(props.band(pts, centre, 0.050, -0.030, 0.0165, 0.0026, 'sash'))
    if p.get('goggles'):
        up = 0.0 if p['goggles'] == 'on' else 0.078 if not p.get('cap') else 0.070
        out.append(props.goggles(pts, eyes, up, -0.045 if up else 0.035, 0.0065 if p['hair'] == 'long01' else 0.0022))
    del top
    if not out:
        return None
    g = merge(*out)
    return dict(bind(dict(g, v=at_all(g['v'], at)), B['head']), covers=covers, centre=at(centre))


def shade(points, n, solids, dirs=64, cell=0.0125, reach=0.42, step=0.017):
    """
    Share of the sky a point sees past the figure itself, 0..1: rays through a grid of the cells the figure fills.
    solids: list of (vertices, triangles).
    """
    lo = np.min([s[0].min(0) for s in solids], 0) - 0.05
    size = np.ceil((np.max([s[0].max(0) for s in solids], 0) + 0.05 - lo) / cell).astype(int)
    full = np.zeros(size, bool)
    rng = np.random.default_rng(1)
    for v, t in solids:
        a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
        k = np.maximum(1, np.ceil(area / (cell * cell) * 2.5)).astype(int)
        i = np.repeat(np.arange(len(t)), k)
        r = rng.random((len(i), 2))
        r = np.where(r.sum(1, keepdims=True) > 1, 1 - r, r)
        q = a[i] + (b - a)[i] * r[:, :1] + (c - a)[i] * r[:, 1:]
        full[tuple(((q - lo) / cell).astype(int).T)] = True
    i = np.arange(dirs) + 0.5
    y = 1 - 2 * i / dirs
    s, ph = np.sqrt(1 - y * y), np.pi * (1 + 5 ** 0.5) * i
    D = np.stack([np.cos(ph) * s, y, np.sin(ph) * s], 1)
    out, tot = np.zeros(len(points)), np.zeros(len(points))
    start = points + n * cell * 1.9
    for d in D:
        c = n @ d
        m = np.nonzero(c > 0.05)[0]
        free = np.ones(len(m))
        for q in np.arange(step, reach, step):
            x = ((start[m] + d * q - lo) / cell).astype(int)
            ok = ((x >= 0) & (x < size)).all(1)
            hit = np.zeros(len(m), bool)
            hit[ok] = full[tuple(x[ok].T)]
            # what is farther away hides less
            free = np.minimum(free, np.where(hit, (q / reach) ** 1.5 * 0.7, 1))
        out[m] += c[m] * free
        tot[m] += c[m]
    return out / np.maximum(tot, 1e-6)


def player(p):
    """All meshes of one player."""
    v = body.shape(p)
    dressed, ps, skin = suit.dress(v)
    P, at = rig(v, ps)
    k, levels = kit(v, ps, dressed)
    h, names = face(v, ps)
    locks = hair(p, v, at)
    g = gear(p, v, at, locks)
    if g is not None and g['covers'] is not None:
        # ears and skull give way to the cap
        o = at(np.zeros(3))
        M = np.stack([at(e) - o for e in np.eye(3)], 1)
        deep = np.clip(g['covers']((h['v'] - o) @ M) / 0.10, 0, 1) * (h['part'] == SKIN)
        h['v'] = g['centre'] + (h['v'] - g['centre']) * (1 - 0.12 * deep)[:, None]
    return dict(body=v, pose=ps, joints=P, kit=k, levels=levels, face=h, expressions=names, hair=locks, gear=g)
