"""Building parts shared by the landmark models: ground levels, walls with real openings, cornices, domes, railings, flags."""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union
import airfields as A, config as C, own
from mesh import F, FLOOD, Mesh, lettering, nrm, sculpt, triangulate, write
from structures import Terrain

GROUND = None
flags, movers = [], {}
UP = np.array([0, 1.0, 0])


def ground(x, z):
    global GROUND
    if GROUND is None: GROUND = Terrain()
    return GROUND(x, z)


def around(x, z, r, n=16):
    """Lowest and highest ground on a disc."""
    a = np.linspace(0, 2 * math.pi, n, endpoint=False); v = np.concatenate([ground(x + k * r * np.cos(a), z + k * r * np.sin(a)) for k in (.5, 1)] + [np.atleast_1d(ground(x, z))]); return float(v.min()), float(v.max())


_near = {}


def cover(x, z):
    """What detail.py found at a place: land cover class, metres into the water (negative on land), canopy height; nothing known: grass far from water."""
    import io
    import tiles
    from PIL import Image
    e, n = x + C.ORIGIN_E, C.ORIGIN_N - z; s = C.ROOT_SIZE / 2 ** 9; k = int((e - C.E_MIN) // s), int((C.N_MAX - n) // s)
    if k not in _near: q = [tiles.get(v, 9, *k) for v in ("CLS", "WAT", "CAN")]; _near[k] = [np.asarray(Image.open(io.BytesIO(v[0])).convert("RGB"))[..., 0] for v in q] if all(q) else None
    a = _near[k]
    if a is None: return 4, -999.0, 0.0
    i, j = int((C.N_MAX - n) % s / 2.5), int((e - C.E_MIN) % s / 2.5); w = float(a[1][i, j]) - 128; return int(a[0][i, j]) & 15, math.copysign(abs(w) if abs(w) <= 100 else 100 + 10 * (abs(w) - 100), w) * .1, float(a[2][i, j]) / 5


# parts of buildings -------------------------------------------------------------------------------------------------------
def arch(u, v, w, h, n=9, point=0.0):
    """Opening with a round head: middle of the sill at (u, v), width w, height h. point > 0 makes the head pointed."""
    r = w / 2
    if point: R = r * (1 + point); c = R - r; a1 = math.acos(c / R); a = np.linspace(0, a1, n); s = h - R * math.sin(a1); R_ = np.stack([R * np.cos(a) - c, s + R * np.sin(a)], 1); L = np.stack([-R_[::-1, 0], R_[::-1, 1]], 1); q = np.concatenate([[(-r, 0), (r, 0)], R_, L[1:]])
    else: a = np.linspace(0, math.pi, 2 * n - 1); q = np.concatenate([[(-r, 0), (r, 0)], np.stack([r * np.cos(a), h - r + r * np.sin(a)], 1)])
    return Polygon(q + (u, v))


def wall(m, o, right, face, holes=(), kind="STONE", col=(160, 146, 122), deep=.35, glass=(52, 60, 68), bars=None, rim=None, frame=.07, reveal=None):
    """A wall in the plane through o along `right`, with real openings: reveals, panes set back, white bars every bars = (across, up) metres, a moulded rim."""
    o = np.asarray(o, "f8"); right = nrm(right); n = np.cross(right, UP); X = lambda q, d=0.0: o + q[:, :1] * right + q[:, 1:2] * UP + n * d; holes = list(holes)
    g = face.difference(unary_union(holes)) if holes else face
    for g in getattr(g, "geoms", [g]): p, t = triangulate(g); m.add(X(p), n, t, kind, p, col)
    for h in holes:
        q = np.asarray(shapely.geometry.polygon.orient(h).exterior.coords); c = q.mean(0); e = q[1:] - q[:-1]
        for a, b, d in zip(q[:-1], q[1:], e): L = np.hypot(*d); m.add([*X(np.array([a, b])), *X(np.array([b, a]), -deep)], -(right * d[1] - UP * d[0]) / max(L, 1e-9), [(0, 1, 2), (0, 2, 3)], kind, [(0, 0), (L, 0), (L, deep), (0, deep)], reveal or col)
        if glass: p, t = triangulate(h); m.add(X(p, -deep), n, t, "GLASS", p, glass)
        if bars:
            x0, y0, x1, y1 = h.bounds; k, l = max(1, round((x1 - x0) / bars[0])), max(1, round((y1 - y0) / bars[1])); L = [LineString([(x0 + (x1 - x0) * i / k, y0), (x0 + (x1 - x0) * i / k, y1)]) for i in range(1, k)] + [LineString([(x0, y0 + (y1 - y0) * i / l), (x1, y0 + (y1 - y0) * i / l)]) for i in range(1, l)]
            f = unary_union([v.buffer(frame / 2, cap_style=2) for v in L] + [h.difference(h.buffer(-frame * 1.4))]).intersection(h)
            for f in getattr(f, "geoms", [f]):
                if f.geom_type == "Polygon": p, t = triangulate(f); m.add(X(p, -deep + .05), n, t, "SIGN", p, (222, 222, 218), fine=frame < .06)
        if rim:
            r = h.buffer(rim, join_style=2).difference(h); r = r.intersection(box(-1e3, h.bounds[1] + .02, 1e3, 1e3))
            for r in getattr(r, "geoms", [r]):
                if r.geom_type != "Polygon": continue
                p, t = triangulate(r); m.add(X(p, .09), n, t, kind, p, np.asarray(col) * 1.05); q = np.asarray(shapely.geometry.polygon.orient(r).exterior.coords)
                for a, b in zip(q[:-1], q[1:]): d = b - a; m.add([*X(np.array([a, b])), *X(np.array([b, a]), .09)], (right * d[1] - UP * d[0]) / max(np.hypot(*d), 1e-9), [(0, 1, 2), (0, 2, 3)], kind, None, col, fine=True)
    return m


def cornice(m, x0, x1, z0, z1, y, kind, col, steps=((.18, .22), (.34, .2)), skip=""):
    for o, h in steps: m.box(x0 - o, x1 + o, y, y + h, z0 - o, z1 + o, kind, col, skip=skip); y += h
    return y


def dome(m, x, z, r, y, h, col=(126, 132, 138), n=40, tip=True, kind="LEAD", alem=1.0):
    a = np.linspace(0, math.pi / 2, 12); m.lathe([(r * math.cos(t), y + h * math.sin(t)) for t in a], x, z, n, kind, col, sharp=60)
    if tip: s = alem; m.lathe([(.16 * s, y + h - .05), (.1 * s, y + h + .3 * s), (.24 * s, y + h + .5 * s), (.08 * s, y + h + .75 * s), (.17 * s, y + h + .95 * s), (.04 * s, y + h + 1.2 * s), (0, y + h + 1.75 * s)], x, z, 8, "BRONZE", (222, 178, 84), sharp=80)


def flag(x, y, z, w, h, pole=None):
    """A Turkish flag whose hoist reaches from y down to y - h; world metres."""
    flags.append([round(float(v), 2) for v in (x, y, z, w, h)])


def rail(m, pts, h, out, post=None):
    """Railing with three bars, seen from both sides."""
    p = np.asarray(pts, "f8"); n = np.asarray(out, "f8")
    for sg in (1, -1): m.strip(p, p + (0, h, 0), "FENCE", n * sg, 0, 1, None, (214, 216, 218))


def star(m, at, right, r):
    """Six-pointed star window with stained glass in a round frame."""
    a = np.linspace(0, 2 * math.pi, 13)[:-1] + math.pi / 2; right = nrm(right); n = np.cross(right, UP); q = lambda R_, d: np.asarray(at) + n * d + right * (np.cos(a) * R_)[:, None] + UP * (np.sin(a) * R_)[:, None]
    m.add(np.concatenate([q(r * 1.3, .05), q(r * 1.02, .05)]), n, [(i, (i + 1) % 12, 12 + i) for i in range(12)] + [((i + 1) % 12, 12 + (i + 1) % 12, 12 + i) for i in range(12)], "STONE", None, (172, 159, 135)); m.add(q(r * 1.02, .03), n, [(0, i, i + 1) for i in range(1, 11)], "SIGN", None, (150, 140, 118))
    m.add(q(np.where(np.arange(12) % 2 == 0, r * .95, r * .5), .05), n, [(0, 1, 11)] + [(i - 1, i, i + 1) for i in range(2, 12, 2)][:0] + [(i, i + 1, (i - 1) % 12) for i in range(0, 12, 2)] + [(1, 3, 5), (1, 5, 7), (1, 7, 9), (1, 9, 11)], "GLASS", None, (190, 140, 50), fine=True)
