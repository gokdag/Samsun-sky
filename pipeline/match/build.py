"""
The players of the match in the stadium: python pipeline/match/build.py [pack]
Writes public/data/match: figures.bin (read by src/cevgan/figures.ts) and the pictures of skins and hair. With "pack" it
takes the meshes of the last run from data-cache/work/match and only packs them again.
"""
import json
import pickle
import struct
import sys
import warnings
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parent))
warnings.filterwarnings('ignore', message='.*encountered in matmul')

import asset  # noqa: E402
import body  # noqa: E402
import cloth  # noqa: E402
import figure  # noqa: E402
import head  # noqa: E402
import pose  # noqa: E402
import props  # noqa: E402
import suit  # noqa: E402
from people import PEOPLE  # noqa: E402

OUT = body.ROOT / 'public/data/match'
KEEP = body.ROOT / 'data-cache/work/match'
UNIT = 1e-4  # metres of one step


def tails():
    """The two loose ends of the sash: the game moves them, so only where along and across is kept."""
    rows = np.linspace(0, 1, 15)
    v, t, r = [], [], []
    for k in range(2):
        P = np.stack([np.stack([np.full(3, 0.0), np.linspace(-1, 1, 3), np.full(3, y)], 1) for y in rows])
        q = props.grid(P) + len(v) * 45
        t.append(cloth.triangles(q))
        r.append(np.c_[np.tile([-1.0, 0, 1], 15), np.repeat(rows, 3), np.full(45, float(k))])
        v.append(np.zeros((45, 3)))
    n = 90
    return dict(v=np.concatenate(v), t=np.concatenate(t), uv=np.concatenate(r), m=np.full(n, props.MAT['tail']), b=np.zeros((n, 4), int), w=np.tile([1.0, 0, 0, 0], (n, 1)))


def loose():
    """How freely each vertex of the suit flaps, 0..1."""
    c = figure.cloths()
    out = []
    for piece in suit.PIECES:
        r = c[piece]['rest']
        if piece == 'jacket':
            k = suit.ease(0.0, -0.03, suit.shoulder_pad(r)) * (1 - suit.cuff(r)) * suit.ease(0.27, 0.33, r[:, 1]) * suit.ease(0.60, 0.55, r[:, 1] - 10 * (np.abs(r[:, 0]) > 0.15))
        elif piece == 'breeches':
            k = suit.ease(0.05, -0.08, r[:, 1]) * suit.ease(-0.42, -0.36, r[:, 1]) * suit.ease(0.0, -0.03, suit.knee_pad(r)) * 0.7
        else:
            k = np.zeros(len(r))
        out.append(k)
    return np.concatenate(out)


def one(i):
    """A player's meshes, ready to be packed; the pictures are written on the way."""
    p = PEOPLE[i]
    f = figure.player(p)
    img = figure.lashes(head.picture(p, f['body'], 100 * i))
    Image.fromarray((img * 255 + 0.5).astype(np.uint8)).save(OUT / f'skin-{i}.webp', quality=90, method=6)
    k, h = f['kit'], f['face']
    count = sum(c['count'] for c in figure.cloths().values())
    n = np.zeros_like(k['v'])
    first = 0
    for piece in suit.PIECES:
        c = figure.cloths()[piece]
        n[first:first + c['count']] = cloth.normals(k['v'][first:first + c['count']], suit.cut(piece)['q'][2])
        first += c['count']
    rest = figure.normals(k['v'], np.concatenate(f['levels']))
    n[count:] = rest[count:]
    k['n'] = n
    # shade by the figure itself; the right forearm moves too much to count
    moving = (np.isin(k['b'], [figure.B['fore_r'], figure.B['hand_r']]) * k['w']).sum(1) > 0.5
    t = f['levels'][1]
    solids = [(k['v'], t[~moving[t].any(1)]), (h['v'], h['t'])]
    if f['hair'] is not None:
        solids.append((f['hair']['v'], f['hair']['t'][-f['hair']['coarse']:]))
    if f['gear'] is not None:
        f['gear']['n'] = figure.normals(f['gear']['v'], f['gear']['t'])
        solids.append((f['gear']['v'], f['gear']['t']))
    for m in (k if i in (2, 6) else None, h, f['hair'], f['gear']):
        if m is not None:
            m['ao'] = figure.shade(m['v'], m['n'], solids)
    f['eyes'] = [figure.eyeball(f['body'])[s][1] for s in ('r-eye', 'l-eye')]
    for m in ('pose', 'body'):
        f.pop(m)
    if f['gear'] is not None:
        f['gear'].pop('covers')
    return f


def strands(k, name):
    """The way the hair runs at every point, read from the streaks in the picture of the locks."""
    g = np.asarray(Image.open(OUT / f'hair-{name}.webp').convert('RGBA')).astype(float) / 255
    light = ndimage.gaussian_filter(g[..., 0], 1.0)
    dy, dx = np.gradient(light)
    dy = -dy                                                             # v runs upwards
    m = g[..., 3]
    s = lambda a: ndimage.gaussian_filter(a * m, 9.0)
    along = 0.5 * np.arctan2(2 * s(dx * dy), s(dx * dx) - s(dy * dy)) + np.pi / 2
    n = g.shape[0]
    x = np.clip((k['uv'][:, 0] * n).astype(int), 0, n - 1)
    y = np.clip(((1 - k['uv'][:, 1]) * n).astype(int), 0, n - 1)
    a = along[y, x]
    t, v, uv = k['t'], k['v'], k['uv'][:, :2]
    e1, e2 = v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]
    u1, u2 = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]
    d = u1[:, 0] * u2[:, 1] - u1[:, 1] * u2[:, 0]
    d = np.where(np.abs(d) < 1e-12, 1e-12, d)
    pu, pv = (e1 * u2[:, 1:] - e2 * u1[:, 1:]) / d[:, None], (e2 * u1[:, :1] - e1 * u2[:, :1]) / d[:, None]
    # strands have no sense, only a direction: add up products, take the main axis
    m = np.zeros((len(v), 3, 3))
    for c in range(3):
        w = props.unit(pu * np.cos(a[t[:, c]])[:, None] + pv * np.sin(a[t[:, c]])[:, None])
        np.add.at(m, t[:, c], w[:, :, None] * w[:, None, :])
    out = np.linalg.eigh(m)[1][:, :, 2]
    out = props.unit(out - k['n'] * (out * k['n']).sum(1, keepdims=True))
    # one sense for neighbours, or nothing would be left between two that oppose
    out *= np.where(out @ np.array([0.05, -1.0, 0.75]) < 0, -1.0, 1.0)[:, None]
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    for _ in range(60):
        s = np.zeros(len(v))
        np.add.at(s, e[:, 0], (out[e[:, 0]] * out[e[:, 1]]).sum(1))
        turn = s < 0
        turn[np.random.default_rng(1).random(len(v)) < 0.3] = False
        if not turn.any():
            break
        out[turn] *= -1
    return out


def locks(name):
    """Brightness and cover of the hair cards."""
    src = next((body.MH / f'assets/hair/{name}').glob('*diffuse.png'))
    a = np.asarray(Image.open(src).convert('RGBA').resize((1024, 1024), Image.LANCZOS), float) / 255
    l = a[..., :3].mean(-1)
    al = a[..., 3]
    # brightness without the lighting painted into it: only what is finer than a lock
    w = ndimage.gaussian_filter(al, 24) + 1e-3
    wide = ndimage.gaussian_filter(l * al, 24) / w
    l = np.clip(0.5 * (l / np.maximum(wide, 0.02)), 0, 1)
    hole = al < 0.05
    i = ndimage.distance_transform_edt(hole, return_distances=False, return_indices=True)
    l = l[tuple(i)]
    g = (np.stack([l, l, l, al], -1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(g).save(OUT / f'hair-{name}.webp', quality=82, method=6, exact=True)


class Pack:
    """Arrays one after another, 16-bit ones with their low and high bytes apart, which deflates better."""

    def __init__(self):
        self.parts, self.table, self.at = [], {}, 0

    def add(self, name, a, kind, width=1):
        a = np.ascontiguousarray(a)
        if kind in ('i16', 'u16'):
            lo, hi = {'i16': (-32768, 32767), 'u16': (0, 65535)}[kind]
            assert a.min(initial=0) >= lo and a.max(initial=0) <= hi, (name, a.min(), a.max())
            x = a.astype({'i16': '<i2', 'u16': '<u2'}[kind]).ravel()
            # the same coordinate of neighbours side by side, as differences
            x = x.reshape(-1, width).T.ravel()
            d = np.r_[x[:1], np.diff(x.astype(np.int32))].astype('<i2' if kind == 'i16' else '<i4').astype('<u2')
            b = d.view(np.uint8).reshape(-1, 2).T.tobytes()
        else:
            x = a.astype({'i8': np.int8, 'u8': np.uint8}[kind]).ravel().reshape(-1, width).T.ravel()
            b = x.tobytes()
        self.table[name] = [kind, width, self.at, int(a.size)]
        b += b'\0' * (-len(b) % 4)
        self.parts.append(b)
        self.at += len(b)

    def write(self, path, meta):
        h = json.dumps(dict(meta, arrays=self.table), ensure_ascii=False, separators=(',', ':')).encode()
        h += b' ' * (-len(h) % 4)
        raw = struct.pack('<I', len(h)) + h + b''.join(self.parts)
        z = zlib.compress(raw, 9)
        path.write_bytes(z)
        return len(raw), len(z)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    KEEP.mkdir(parents=True, exist_ok=True)
    if sys.argv[1:] == ['pack']:
        people = [pickle.loads((KEEP / f'{i}.pickle').read_bytes()) for i in range(len(PEOPLE))]
    else:
        head.atlas()
        with ProcessPoolExecutor(5) as ex:
            people = list(ex.map(one, range(len(PEOPLE))))
            list(ex.map(locks, sorted({p['hair'] for p in PEOPLE if p['hair'] != 'shaved'})))
        for i, f in enumerate(people):
            (KEEP / f'{i}.pickle').write_bytes(pickle.dumps(f))
    q = lambda v: np.round(np.asarray(v) / UNIT).astype(int)
    snorm = lambda n: np.round(np.clip(n, -1, 1) * 127).astype(int)
    unorm = lambda a: np.round(np.clip(a, 0, 1) * 255).astype(int)

    def whole(w):
        """Weights as bytes that add up to 255."""
        k = np.floor(w * 255).astype(int)
        k[:, 0] += 255 - k.sum(1)
        return k

    pack = Pack()
    kit = people[0]['kit']
    count = sum(c['count'] for c in figure.cloths().values())
    end = tails()
    n0 = len(kit['v'])
    pos = np.stack([q(np.r_[f['kit']['v'], end['v']]) for f in people])
    mean = np.round(pos.mean(0)).astype(int)
    pack.add('kit.mean', mean, 'i16', 3)
    for i, a in enumerate(pos):
        pack.add(f'kit.pos.{i}', a - mean, 'i16', 3)
    aux = np.zeros(n0 + 90)
    aux[:count] = loose()
    pack.add('kit.rest', np.c_[q(np.r_[kit['uv'], end['uv']]), q(aux)], 'i16', 4)
    ao = np.mean([f['kit']['ao'] for f in people if 'ao' in f['kit']], 0)
    nor = np.mean([f['kit']['n'] for f in people], 0)
    pack.add('kit.nor', np.c_[snorm(np.r_[nor, np.zeros((90, 3))]), np.round(np.r_[ao, np.ones(90)] * 127)], 'i8', 4)
    pack.add('kit.mat', np.r_[kit['m'], end['m']], 'u8')
    pack.add('kit.bone', np.r_[kit['b'], end['b']], 'u8', 4)
    pack.add('kit.weight', whole(np.r_[kit['w'], end['w']]), 'u8', 4)
    cloths = figure.cloths()
    for l in range(3):
        t = np.concatenate([people[0]['levels'][l], end['t'] + n0])
        pack.add(f'kit.index.{l}', t, 'u16', 3)
    face = people[0]['face']
    fpos = np.stack([q(f['face']['v']) for f in people])
    fmean = np.round(fpos.mean(0)).astype(int)
    pack.add('head.mean', fmean, 'i16', 3)
    d = np.mean([f['face']['d'] for f in people], 0)  # vertices, expressions, 3
    for j in range(d.shape[1]):
        pack.add(f'head.morph.{j}', q(d[:, j] * 10), 'i16', 3)
    pack.add('head.uv', np.round(face['uv'] * 16384), 'i16', 3)
    pack.add('head.part', face['part'], 'u8')
    pack.add('head.bone', face['b'], 'u8', 4)
    pack.add('head.weight', whole(face['w']), 'u8', 4)
    pack.add('head.index', face['t'], 'u16', 3)
    meta = []
    for i, (p, f) in enumerate(zip(PEOPLE, people)):
        h = f['face']
        pack.add(f'head.pos.{i}', fpos[i] - fmean, 'i16', 3)
        pack.add(f'head.nor.{i}', np.c_[snorm(h['n']), np.round(h['ao'] * 127)], 'i8', 4)
        s = cloths['sash']
        r, x = s['rest'], f['kit']['v'][s['first']:s['first'] + s['count']]
        knot = x[np.argmin(np.linalg.norm((r - np.array([-0.085, 0.206, 0.2])) * np.array([1, 1, 0.2]), axis=1))]
        m = dict(name=p['name'], knot=np.round(knot, 4).tolist(), joints=np.round(f['joints'], 4).tolist(), eye=[round(float(e), 5) for e in f['eyes']], iris=p['eyes'], hair=None, colour=p['colour'], gear=False)
        k = f['hair']
        if k is not None:
            m['hair'] = p['hair']
            m['coarse'] = int(k['coarse'])
            m['chain'] = None if k['chain'] is None else np.round(k['chain'], 4).tolist()
            pack.add(f'hair.pos.{i}', q(k['v']), 'i16', 3)
            pack.add(f'hair.nor.{i}', np.c_[snorm(k['n']), np.round(k['ao'] * 127)], 'i8', 4)
            pack.add(f'hair.uv.{i}', np.c_[np.round(k['uv'][:, :2] * 16384), q(k['uv'][:, 2])], 'i16', 3)
            pack.add(f'hair.way.{i}', np.c_[snorm(strands(k, p['hair'])), np.zeros(len(k['v']))], 'i8', 4)
            pack.add(f'hair.bone.{i}', k['b'], 'u8', 4)
            pack.add(f'hair.weight.{i}', whole(k['w']), 'u8', 4)
            pack.add(f'hair.index.{i}', k['t'], 'u16', 3)
        g = f['gear']
        if g is not None:
            m['gear'] = True
            pack.add(f'gear.pos.{i}', q(g['v']), 'i16', 3)
            pack.add(f'gear.nor.{i}', np.c_[snorm(g['n']), np.round(g['ao'] * 127)], 'i8', 4)
            pack.add(f'gear.rest.{i}', np.c_[q(g['uv']), 0 * g['m']], 'i16', 4)
            pack.add(f'gear.mat.{i}', g['m'], 'u8')
            pack.add(f'gear.index.{i}', g['t'], 'u16', 3)
        meta.append(m)
    for name, make in (('stick', props.stick), ('scoop', props.scoop), ('ball', props.ball)):
        for l in range(3):
            g = make(l)
            n = figure.normals(g['v'], g['t'])
            pack.add(f'{name}.pos.{l}', q(g['v']), 'i16', 3)
            pack.add(f'{name}.nor.{l}', np.c_[snorm(n), np.full(len(n), 127)], 'i8', 4)
            pack.add(f'{name}.rest.{l}', np.c_[q(g['uv']), 0 * g['m']], 'i16', 4)
            pack.add(f'{name}.mat.{l}', g['m'], 'u8')
            pack.add(f'{name}.index.{l}', g['t'], 'u16', 3)
    first, spans = 0, {}
    for piece in suit.PIECES:
        spans[piece] = [first, cloths[piece]['count']]
        first += cloths[piece]['count']
    j = suit.neutral()
    rest = [np.round(j[n], 4).tolist() for n in ('arm_r', 'fore_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r', 'neck')]
    raw, z = pack.write(OUT / 'figures.bin', dict(unit=UNIT, rest=rest, line=np.round(props.unit(pose.STICK), 4).tolist(), people=meta, cloth=spans, expressions=people[0]['expressions'], crook=props.CROOK))
    total = sum(f.stat().st_size for f in OUT.iterdir())
    print(f'match: {len(PEOPLE)} players, {n0 + 90} vertices each, figures.bin {raw / 1e6:.1f} -> {z / 1e6:.2f} MB, with pictures {total / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
