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


# planting -----------------------------------------------------------------------------------------------------------------
def contact(m, x, z, r, high, kind, col, uv, deep=.5, n=20):
    """The soft shade under a standing figure: a disc just above a floor of the same kind and colour. high(z), uv(x, z): height and pattern of that floor."""
    q = np.array([0, .3, .5, .7, .85, 1]); w = np.linspace(0, 2 * math.pi, n + 1); X, Z_ = (x + r * np.outer(q, np.cos(w))).ravel(), (z + r * np.outer(q, np.sin(w))).ravel()
    at = lambda X, Z_: np.stack(uv(X, Z_), 1); u = at(X, Z_); J = np.stack([at(X + 1, Z_) - u, at(X, Z_ + 1) - u], 2); d = np.linalg.solve(J, (np.rint(u * 50) / 50 - u)[..., None])[..., 0]; X, Z_ = X + d[:, 0], Z_ + d[:, 1]          # patterns are stored in steps of 2 cm: on them the lines of the floor run on
    P = np.stack([X, high(Z_) + .003 * np.repeat(1 - q ** 4, n + 1), Z_], 1)                         # level with the floor at its edge, or the joints of the planks would jump there
    dark = np.repeat(np.sqrt(1 - deep * (1 - q * q) ** 1.5), n + 1)[:, None]; i, j = np.meshgrid(np.arange(len(q) - 1), np.arange(n), indexing="ij"); o = (i * (n + 1) + j).ravel()             # colours are stored as roots
    m.add(P, UP, np.concatenate([np.stack([o, o + 1, o + n + 1], 1), np.stack([o + 1, o + n + 2, o + n + 1], 1)]), kind, at(X, Z_), np.asarray(col) * dark, fine=True)


def leaves(m, p, n, size, cols, rnd, wide=.55, droop=.35, quad=True):
    """Single leaves at points p of a hedge whose surface looks along n, in colours drawn from cols."""
    k = len(p); n = nrm(np.asarray(n, "f8") + rnd.normal(size=(k, 3)) * .55); d = nrm(np.cross(n, rnd.normal(size=(k, 3)))); d[:, 1] = d[:, 1] * .6 + .25; d = nrm(d - n * np.einsum("ij,ij->i", d, n)[:, None]); s = np.cross(n, d)
    L = (size * rnd.uniform(.7, 1.25, k))[:, None]; a = p - d * L * .5; t = p + d * L * .5 - n * L * droop * .3; q = p - n * L * .05; W = L * wide * .5
    v = np.stack([a, q + s * W, t, q - s * W], 1) if quad else np.stack([a - s * W, a + s * W, t], 1); w = v.shape[1]; i = np.arange(k)[:, None] * w
    c = np.asarray(cols, "f8")[rnd.integers(0, len(cols), k)] * rnd.uniform(.72, 1.18, (k, 1)); light = np.array([.78, 1.0, 1.12, 1.0] if quad else [.85, .85, 1.12])[None, :, None]
    return m.add(v.reshape(-1, 3), np.repeat(nrm(n + (0, .35, 0)), w, 0), np.concatenate([i + (0, 1, 2), i + (0, 2, 3)]) if quad else i + (0, 1, 2), "SIGN", None, np.clip(c[:, None] * light, 0, 255).reshape(-1, 3), fine=True)


def hedge(m, area, y0, h, cols, rnd, size=.045, many=90, dark=(62, 88, 40), rough=.05, cell=.16, quad=True):
    """A clipped or loose hedge over a plan (x, z): a bumpy body of leaves and single ones that stick out. y0: ground, number or function of x and z."""
    for g in getattr(area, "geoms", [area]):
        if g.geom_type != "Polygon" or g.area < .01: continue
        x0, z0, x1, z1 = g.bounds; f = lambda x, z: y0(x, z) if callable(y0) else np.full(np.shape(x), float(y0)); ph = rnd.uniform(0, 6.28, 6)
        bump = lambda x, z: h * (1 - .10 * (np.sin(x * 5.1 + ph[0]) + np.sin(z * 5.7 + ph[1]) + np.sin((x + z) * 9.3 + ph[2])) * .5) + rough * np.sin(x * 17 + ph[3]) * np.sin(z * 19 + ph[4])
        i, j = np.meshgrid(np.arange(math.floor(x0 / cell), math.ceil(x1 / cell) + 1), np.arange(math.floor(z0 / cell), math.ceil(z1 / cell) + 1), indexing="ij"); P = np.stack([i, j], -1) * cell
        pts = shapely.points(P.reshape(-1, 2)); on = shapely.contains(g, pts); near = shapely.distance(g.exterior, pts); e = np.where(on, near, 0); q = P.reshape(-1, 2).copy()
        out = np.where(~on)[0]; c = shapely.get_coordinates(shapely.shortest_line(pts[out], g)).reshape(-1, 2, 2)[:, 1]; close = np.hypot(*(c - q[out]).T) < cell * 1.45; q[out[close]] = c[close]; use = on.copy(); use[out[close]] = True
        soft = np.clip(e / .13, 0, 1); y = f(q[:, 0], q[:, 1]) + np.where(on, bump(q[:, 0], q[:, 1]) * (1 - .22 * (1 - soft) ** 2), 0); V = np.stack([q[:, 0], y, q[:, 1]], 1); a, b = P.shape[:2]; o = (np.arange(a - 1)[:, None] * b + np.arange(b - 1)[None]).ravel()
        T = np.concatenate([np.stack([o, o + 1, o + b], 1), np.stack([o + 1, o + b + 1, o + b], 1)]); T = T[use[T].all(1) & on[T].any(1)]
        if not len(T): continue
        N = np.zeros_like(V); w = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]); w *= np.sign(w[:, 1:2]) + (w[:, 1:2] == 0)
        for k in range(3): np.add.at(N, T[:, k], w)
        N = nrm(N + (0, 1e-9, 0)); m.add(V, N, T, "LEAF", None, dark)
        A = np.linalg.norm(w, axis=1) / 2; k = rnd.choice(len(T), int(A.sum() * many), p=A / A.sum()); r = rnd.random((len(k), 2)); r = np.where(r.sum(1, keepdims=True) > 1, 1 - r, r)
        p = V[T[k, 0]] * (1 - r.sum(1))[:, None] + V[T[k, 1]] * r[:, :1] + V[T[k, 2]] * r[:, 1:]; n = nrm(np.cross(V[T[k, 1]] - V[T[k, 0]], V[T[k, 2]] - V[T[k, 0]])); n *= np.sign(n[:, 1:2]) + (n[:, 1:2] == 0)
        leaves(m, p + n * rnd.uniform(-.01, .035, (len(k), 1)), n, size, cols, rnd, quad=quad)
    return m


def blooms(m, p, r, cols, rnd):
    """Round flower heads: a low cone of six petals, darker in the middle."""
    k = len(p); a = np.arange(6) * math.pi / 3 + rnd.uniform(0, 1, (k, 1)); up = nrm(np.stack([rnd.normal(size=k) * .3, np.ones(k), rnd.normal(size=k) * .3], 1)); s = nrm(np.cross(up, (0, 0, 1.0))); t = np.cross(up, s); R = (r * rnd.uniform(.75, 1.2, k))[:, None, None]
    ring = p[:, None] + (np.cos(a)[..., None] * s[:, None] + np.sin(a)[..., None] * t[:, None]) * R; v = np.concatenate([(p + up * R[:, 0] * .55)[:, None], ring], 1); n = np.concatenate([up[:, None], nrm(ring - p[:, None] + up[:, None] * R * .9)], 1)
    c = np.asarray(cols, "f8")[rnd.integers(0, len(cols), k)] * rnd.uniform(.86, 1.08, (k, 1)); C_ = np.concatenate([c[:, None] * .82, np.repeat(c[:, None], 6, 1)], 1); i = np.arange(k)[:, None] * 7
    return m.add(v.reshape(-1, 3), n.reshape(-1, 3), np.concatenate([i + (0, 1 + j, 1 + (j + 1) % 6) for j in range(6)]), "SIGN", None, np.clip(C_, 0, 255).reshape(-1, 3), fine=True)
