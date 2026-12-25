"""
The statues, from their sculpted parts to the files of the app: python pipeline/monument/build.py [horse rider plates stone officer face pasha pier pier-heads]
Reads data-cache/monument/parts/*.npz and writes public/data/monuments. The parts are not in the repository: together they have some fifty million triangles, and the
scripts that sculpt them need the photographs and models named in docs/DATA_SOURCES.md. Without the parts this stage leaves the files in public/data/monuments as they are.

The Statue of Honour is by Heinrich Krippel (1883-1945), cast in Vienna in 1931, unveiled in Samsun on 15 January 1932. The officer on the ship and the
figures on the pier are our own work after photographs of 1919.
"""
import os
import sys
import time
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parent.parent)]

import asset  # noqa: E402
import lamps  # noqa: E402
import light  # noqa: E402
import pier  # noqa: E402
import tri  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
PARTS = Path(os.environ.get('MONUMENT_PARTS', ROOT / 'data-cache/monument/parts'))
OUT = ROOT / 'public/data/monuments'
LOOK = dict(BRONZE=0, GOLDEN=1, STONE=2, SKIN=3, CLOTH=4, LEATHER=5, GILT=6, FUR=7, EYE=8, HAIR=9, STEEL=10, WOOD=11)   # as in src/world/monuments.glsl.ts


def load(name):
    d = np.load(PARTS / f'{name}.npz')
    return {k: d[k] for k in d.files}


def linear(c):
    """sRGB bytes to linear light."""
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def part(name, look, sharp=1.0, **k):
    d = load(name)
    if 'c' in d:
        k['c'] = linear(d['c'][:, :3])
    return dict(name=name, v=d['v'].astype(float), t=d['f'].astype(np.int64), look=LOOK[look], sharp=sharp, **k)


def fill(x, known, t):
    """Values of the vertices that were added later: the mean of their neighbours, from the known ones outwards."""
    x, known = np.where(known.reshape((-1,) + (1,) * (x.ndim - 1)), x, 0.0), known.copy()
    a, b = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]).T
    a, b = np.r_[a, b], np.r_[b, a]
    while not known.all():
        m = known[b] & ~known[a]
        if not m.any():
            break
        n = np.bincount(a[m], minlength=len(x))
        s = np.stack([np.bincount(a[m], c[b[m]], len(x)) for c in x.reshape(len(x), -1).T], 1).reshape(x.shape)
        on = n > 0
        x[on] = s[on] / n[on].reshape((-1,) + (1,) * (x.ndim - 1))
        known |= on
    return x


def horse():
    """Body and head come from two hands. Both started from the same mesh (src: number of a vertex there, -1: added later) and left it as it was near a plane through
    the neck: along that plane the triangles are taken from the one or the other. Where the two necks lie apart as a whole, the head follows the body, less and less
    over 28 cm; what is still between them is blended over 5 cm on either side."""
    b, h = load('horse_body'), load('horse_head')
    base = np.load(PARTS / 'horse_fine.npz')['v'].astype(float)
    axis, low = np.array([1, 0, 0.55]) / np.hypot(1, 0.55), 7.5         # the plane, and the height below which the throat belongs to the body
    ahead = lambda x: (x - [0.5, 0, 7.9]) @ axis
    soft = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
    away = np.where(base[:, 2] > low, ahead(base), -9.0)
    k = np.minimum(soft((away + 0.05) / 0.10), soft((base[:, 2] - low) / 0.10))       # share of the head
    at = [np.full((len(base), 3), np.nan) for _ in 'bh']
    for q, d in zip(at, (b, h)):
        q[d['src'][d['src'] >= 0]] = d['v'][d['src'] >= 0]
    both = np.isfinite(at[0]).all(1) & np.isfinite(at[1]).all(1)
    rim = np.flatnonzero(both & (base[:, 2] > low - 0.03) & (ahead(base) > -0.035) & ((ahead(base) < 0.035) | (base[:, 2] < low + 0.03)))
    rim = rim[::max(1, len(rim) // 2000)]
    p, gap = at[0][rim], at[0][rim] - at[1][rim]

    def follow(x):
        fade = 1 - soft(np.minimum(ahead(x), x[:, 2] - low) / 0.28)
        out, near = np.zeros_like(x), np.flatnonzero((fade > 0) & (x[:, 2] > low - 0.2))
        for i in np.array_split(near, len(near) // 20000 + 1):
            d = ((x[i][:, None] - p[None]) ** 2).sum(-1)
            least = d.min(1, keepdims=True)
            w = np.exp(-(d - least) / (2 * (0.03 + 0.4 * np.sqrt(least)) ** 2))
            out[i] = (w @ gap) / w.sum(1, keepdims=True)
        return out * fade[:, None]
    h = dict(h, v=h['v'].astype(float))
    h['v'] += follow(h['v'])
    at[1][h['src'][h['src'] >= 0]] = h['v'][h['src'] >= 0]
    V, T, first = [], [], 0
    for d, q, other, share, side in ((b, at[0], at[1], k, -1), (h, at[1], at[0], 1 - k, 1)):
        src, t = d['src'], d['f'].astype(np.int64)
        old = src >= 0
        s = np.maximum(src, 0)
        far = fill(away[s], old, t)
        move = np.where((both & (share > 0))[:, None], (other - q) * share[:, None], 0.0)
        V.append(d['v'].astype(float) + fill(np.nan_to_num(move[s]), old, t))
        T.append(t[far[t].mean(1) * side >= (0 if side > 0 else 1e-12)] + first)
        first += len(src)
    v, t = np.concatenate(V), np.concatenate(T)
    # the seam: the same vertex of the start mesh in both is one vertex
    who = np.r_[b['src'], h['src']].astype(np.int64)
    use = np.unique(t)
    name = np.where(who[use] >= 0, who[use], len(base) + use)
    _, one, back = np.unique(name, return_index=True, return_inverse=True)
    re = np.zeros(len(v), np.int64)
    re[use] = back.ravel()
    return dict(name='horse', v=v[use[one]], t=re[t], look=LOOK['BRONZE'], sharp=1.0)


def bronze(names):
    return [part(n, 'BRONZE', s) for n, s in names]


RIDER = [('coat', 1.0), ('breeches', 1.0), ('boots', 1.0), ('stirrups', 1.3), ('saddle', 0.9), ('tack', 1.8), ('hands', 1.7), ('sabre', 1.5), ('rider_head', 2.6), ('rider_cap', 1.5), ('bridle', 2.0), ('reins', 1.8)]
BIG = 2.7                                                                # the bronze is so many times life size
HORSE = [('horse_eyes', 2.0), ('mane', 1.0), ('forelock', 1.2), ('tail', 1.0), ('ground', 0.8)]
OFFICER = [('officer_cloth', 'CLOTH', 1.0), ('officer_leather', 'LEATHER', 1.0), ('officer_gold', 'GILT', 2.0), ('officer_hands', 'SKIN', 1.8)]
FACE = [('officer_skin', 'SKIN', 1.6), ('officer_eyes', 'EYE', 2.2), ('officer_hair', 'HAIR', 2.2), ('officer_kalpak', 'FUR', 1.0)]
PIER_BODY = lambda b: [(f'{b}_cloth', 'CLOTH', 1.0), (f'{b}_leather', 'LEATHER', 1.0), (f'{b}_gold', 'GILT', 1.6), (f'{b}_hands', 'SKIN', 1.6)]
PIER_HEAD = lambda h: [(f'{h}_skin', 'SKIN', 1.6), (f'{h}_eyes', 'EYE', 2.0), (f'{h}_hair', 'HAIR', 1.8), (f'{h}_hat', 'FUR' if h in ('h1', 'h2', 'h3', 'h4') else 'CLOTH', 1.0)]
PLATES = [('relief_people', 1.0), ('relief_ammunition', 1.0), ('inscription_front', 1.0), ('inscription_rear', 1.0)]


def painted(names):
    return [part(n, *how, **({'kind': load(n)['kind']} if 'kind' in load(n) else {})) for n, *how in names]


def piped(parts):
    """The thin red edge line of a collar as a part of its own, kept much finer than the cloth it is sewn to: it would break up otherwise."""
    out = []
    for p in parts:
        c = p['c'][p['t']]
        red = ((c[..., 0] > 0.04) & (c[..., 1] < 0.15 * c[..., 0])).all(1)
        if p['look'] == LOOK['CLOTH'] and red.any():
            for m, k in ((~red, {}), (red, dict(name=p['name'] + ' edge', sharp=3.0, hide=False))):
                v, t, q = light.drop(p['v'], p['t'][m], p['c'])
                out.append(dict(p, v=v, t=t, c=q, **k))
        else:
            out.append(p)
    return out


def layers(parts, share=0.12, finer=4.0):
    """Straps, buckles, medals, flaps and collars lie on a coat as pieces of their own. They become parts of their own that are kept finer: the eye follows their edges."""
    out = []
    for p in parts:
        who = tri.shells(p['t'], len(p['v']))
        a = np.bincount(who, tri.area(p['v'], p['t']))
        small = a[who] < share * a.max()
        for m, k in ((~small, {}), (small, dict(name=p['name'] + ' layers', sharp=p['sharp'] * finer, texel=0.5, grain=0.6))):
            if m.any():
                v, t, *c = light.drop(p['v'], p['t'][m], *([p['c']] if p.get('c') is not None else []))
                out.append(dict(p, v=v, t=t, **({'c': c[0]} if c else {}), **k))
    return out


def tuck(parts, over=None, size=1.0, looks=('CLOTH', 'LEATHER'), rounds=2):
    """What lies under another layer is pressed down until it is 5 mm below it: drawn with fewer triangles it would otherwise come through flaps, cords and belts.
    over: vertices and triangles of the layers on top, without them the parts themselves; size: how many times life size the figure is."""
    clear, grain = 0.005 * size, 0.0013 * size
    for _ in range(rounds):
        nor = [tri.normals(p['v'], p['t']) for p in parts]
        top = [(p['v'], p['t'], n) for p, n in zip(parts, nor)]
        if over is not None:
            fine = [tri.refine(v, t, 3 * grain) for v, t in over]
            top = [(v, t, tri.normals(v, t)) for v, t in fine]
        at = np.concatenate([np.r_[v, v[t].mean(1)] for v, t, _ in top])
        way = np.concatenate([np.r_[n, n[t].mean(1)] for _, t, n in top])
        tree = cKDTree(at)
        for p, n in zip(parts, nor):
            if p['look'] not in [LOOK[k] for k in looks] or not p.get('hide', True):
                continue
            above = np.full(len(n), np.inf)
            for h in np.arange(1.15 * grain, clear + 0.5 * grain, 0.77 * grain):
                left = np.where(np.isinf(above))[0]
                d, i = tree.query(p['v'][left] + h * n[left], distance_upper_bound=grain, workers=4)
                on = np.where(np.isfinite(d))[0]
                on = on[(way[i[on]] * n[left[on]]).sum(1) > 0.4]
                above[left[on]] = np.maximum(((at[i[on]] - p['v'][left[on]]) * n[left[on]]).sum(1), 0)
            under, G = np.isfinite(above).astype(float), light.graph(p['t'], len(n))
            push = np.where(np.isfinite(above), np.clip(clear - above, 0, clear), 0)
            for _ in range(4):                                           # little at the edge of what covers it, where it comes into view
                under = np.minimum(under, G @ under)
                push = 0.5 * push + 0.5 * (G @ push)
            p['v'] = p['v'] - n * (push * under ** 2)[:, None]
    return parts


def shell(names):
    """Only as something that keeps light away."""
    return [(d['v'].astype(float), d['f'].astype(np.int64)) for d in map(load, names)]


def make(what):
    first = lambda q: [n for n, _ in q]
    lit = lamps.upright(lamps.ONUR)
    if what == 'horse':
        body = tuck([horse()], shell(['tack', 'bridle', 'reins', 'saddle']), BIG, ('BRONZE',))
        return asset.build('onur-horse', body + bronze(HORSE), OUT, 2048, (240000, 44000, 9000, 2600), shell(first(RIDER) + ['stone']), lamps=lit)
    if what == 'rider':
        coat, *belts = layers(bronze(RIDER[:1]))
        tuck([coat], [(p['v'], p['t']) for p in belts], BIG, ('BRONZE',))
        return asset.build('onur-rider', [coat, *belts] + bronze(RIDER[1:]), OUT, 2048, (330000, 60000, 14000, 4000), shell(['horse_body', 'horse_head', 'stone'] + first(HORSE)), lamps=lit)
    if what == 'plates':
        return asset.build('onur-plates', [part(n, 'GOLDEN', s) for n, s in PLATES], OUT, 2048, (90000, 20000, 3000, 600), shell(['stone']), lamps=lit)
    if what == 'stone':
        return asset.build('onur-stone', [part('stone', 'STONE')], OUT, 2048, (60000, 14000, 3200, 900), shell(['horse_body'] + first(HORSE) + first(PLATES)), colour=True, plain=True)
    if what == 'officer':
        return asset.build('bandirma', layers(piped(tuck(painted(OFFICER)))), OUT, 2048, (150000, 30000, 6000, 1500), shell(['officer_skin', 'officer_kalpak']), cell=0.0025, colour=True, quality=93)
    if what == 'face':                                                  # it has pictures of its own: people come close to it
        some, tufts = painted(FACE), None
        for p in some:
            if p.get('kind') is not None:
                body = p['kind'][p['t']].max(1) == 0
                tufts = dict(p, t=p['t'][~body], on=[LOOK['SKIN'], LOOK['HAIR']])
                tufts['v'], tufts['t'], tufts['c'] = light.drop(p['v'], tufts['t'], p['c'])
                p['v'], p['t'], p['c'] = light.drop(p['v'], p['t'][body], p['c'])
        some = [p for p in some if len(p['t'])]
        return asset.build('bandirma-head', some, OUT, 2048, (110000, 24000, 5000, 1200), shell(['officer_cloth', 'officer_gold']), cell=0.0014, colour=True, quality=94, tufts=tufts)
    if what == 'pasha':                                                 # Mustafa Kemal Pasha on the pier; his head is that of the officer on the ship
        his = pier.neck(PARTS, 'pasha')
        if np.abs(np.array([-his[1], his[2], -his[0]]) - pier.HIS).max() > 1e-4 or his[3]:
            print(f'WARNING: his head belongs at {his}, pipeline/monument/pier.py says {pier.HIS}')
        head = [(v + np.array(his[:3]), t) for v, t in shell(['officer_skin', 'officer_kalpak'])]
        return asset.build('pier-pasha', layers(piped(tuck(painted(PIER_BODY('pasha'))))), OUT, 2048, (150000, 30000, 6000, 1500), head, cell=0.0025, colour=True, quality=93)
    # his companions: each body and head once, apart from one another, then set down as often as it is needed
    if what in ('pier', 'pier-heads'):
        apart = lambda i: np.array([0, 3.0 * i, 0])
        some, near = [], []
        if what == 'pier':
            for i, b in enumerate(pier.BODIES):
                for p in layers(piped(tuck(painted(PIER_BODY(b))))):
                    # belts, straps and buttons are small: as coarse as the coats they would get jagged. The cords of the aide lie 6 mm above his tunic, which would swallow them
                    k = 1.8 if b == 'aide' or p['look'] != LOOK['CLOTH'] else 1.0
                    texel = p.get('texel', 0.8) * np.log(p['sharp']) / max(np.log(k * p['sharp']), 1e-9)        # but no larger share of the pictures
                    some.append(dict(p, v=p['v'] + apart(i), who=i, home=apart(i), sharp=k * p['sharp'], texel=texel))
                near += [(v * 1.0 + apart(i) + np.array(pier.neck(PARTS, b)[:3]), t) for v, t in shell(['h1_skin', 'h1_hat'])]
            return asset.build('pier', some, OUT, 2048, (520000, 130000, 26000, 1500), near, cell=0.004, colour=True, quality=92, plain=True, stand=pier.bodies())
        for i, h in enumerate(pier.HEADS):
            some += [dict(p, v=p['v'] + apart(i), who=i, home=apart(i)) for p in painted(PIER_HEAD(h))]
            near += [(v + apart(i), t) for v, t in shell(['rest_cloth'])]
        return asset.build('pier-heads', some, OUT, 2048, (110000, 27000, 6000, 700), near, cell=0.002, colour=True, quality=93, stand=pier.heads(PARTS))
    raise SystemExit(f'unknown: {what}')


if __name__ == '__main__':
    if not any(PARTS.glob('*.npz')):
        raise SystemExit(print(f'no sculpted parts in {PARTS}: the statues in {OUT} stay as they are'))
    for w in sys.argv[1:] or ('horse', 'rider', 'plates', 'stone', 'officer', 'face', 'pasha', 'pier', 'pier-heads'):
        t0 = time.time()
        r = make(w)
        print(w, {k: v for k, v in r.items() if k != 'solids'}, f'{time.time() - t0:.0f} s', flush=True)
