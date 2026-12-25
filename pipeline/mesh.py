"""Mesh building for everything that is modelled by hand or from road geometry: bridges, tunnels, the airport, landmarks.

Axes are those of the app: x east, y up, z south, metres.  A local model faces north: x to the right, z backwards.
Vertex, 24 bytes: f32 x y z | i8 normal[3], u8 kind | i16 u v in 2 cm | u8 r g b, open sky (255 outside, 0 deep inside)
Kinds and their look are defined in src/world/structures.glsl.ts; both lists are compared by a test.
"""
import json, math, multiprocessing, os, struct, sys, zlib
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union
import config as C

KIND = dict(PLASTER=0, CONCRETE=1, ROAD=2, GRASS=3, STONE=4, STEEL=5, GLASS=6, LAMP=7, LINING=8, LEAD=9, WOOD=10, BRONZE=11,
            RAIL=12, RUNWAY=13, PANEL=14, TILE=15, FACADE=16, SOFFIT=17, EARTH=18, SIGN=19, FENCE=20, THATCH=21, PAVING=22, HIDE=23, LEAF=24)
HUG = 64           # added to the kind: lies on the ground and must win against it at any distance
FLOOD = 253        # as open sky: outside, and lit by floodlights at night
STRIDE = 24


def nrm(v):
    v = np.asarray(v, "f8"); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


class Mesh:
    """Triangles, solids for collision and holes in the terrain, in one coordinate frame."""
    lamps = paved = ()

    def __init__(s):
        s.parts, s.boxes, s.zones, s.covers, s.lamps = [], [], [], [], []
        s.paved = []                      # (polygon in x and z, what lies there): keeps grass and trees away, see detail.py
        s.sky, s.fine = 255, False

    def add(s, p, n, idx, kind, uv=None, col=(200, 200, 200), sky=None, fine=None, hug=False):
        """n: one normal, one per vertex, or None for faceted triangles. Winding follows the normals."""
        p = np.asarray(p, "f8").reshape(-1, 3); idx = np.asarray(idx, "i8").reshape(-1, 3)
        if not len(idx): return s
        uv = np.zeros((len(p), 2)) if uv is None else np.asarray(uv, "f8").reshape(-1, 2)
        col = np.broadcast_to(np.asarray(col, "f8"), (len(p), 3)); sky = np.broadcast_to(np.asarray(s.sky if sky is None else sky, "f8"), (len(p),))
        a, b, c = p[idx[:, 0]], p[idx[:, 1]], p[idx[:, 2]]; g = np.cross(b - a, c - a)
        ok = np.einsum("ij,ij->i", g, g) > 1e-12; idx, g = idx[ok], g[ok]
        if not len(idx): return s
        if n is None:
            f = idx.ravel(); p, uv, col, sky = p[f], uv[f], col[f], sky[f]; n = np.repeat(nrm(g), 3, 0); idx = np.arange(len(p)).reshape(-1, 3)
        else:
            n = np.broadcast_to(np.asarray(n, "f8"), p.shape); w = np.einsum("ij,ij->i", g, n[idx].sum(1)) < 0; idx = np.where(w[:, None], idx[:, [0, 2, 1]], idx)
        k = (KIND[kind] if isinstance(kind, str) else kind) + (HUG if hug else 0)
        s.parts.append((p, nrm(n), np.full(len(p), k, "i4"), uv, col, sky, idx, bool(s.fine if fine is None else fine)))
        return s

    # flat faces -------------------------------------------------------------------------------------------------
    def face(s, pts, kind, out=None, col=(200, 200, 200), uv=None, **k):
        """Planar convex polygon; `out` is a point or direction the face looks towards."""
        p = np.asarray(pts, "f8"); n = np.cross(p[1] - p[0], p[2] - p[0])
        for i in range(3, len(p)):
            if np.dot(n, n) > 1e-12: break
            n = np.cross(p[1] - p[0], p[i] - p[0])
        n = nrm(n)
        if out is not None and np.dot(n, out) < 0: n = -n
        if uv is None:
            up = np.array([0, 1.0, 0]) if abs(n[1]) < 0.9 else np.array([0, 0, -1.0]); a = nrm(np.cross(up, n)); b = np.cross(n, a); q = p - p[0]
            uv = np.stack([q @ a, (p[:, 1] if abs(n[1]) < 0.9 else q @ b)], 1)
        return s.add(p, n, [(0, i, i + 1) for i in range(1, len(p) - 1)], kind, uv, col, **k)

    def box(s, x0, x1, y0, y1, z0, z1, kind, col=(200, 200, 200), skip="", solid=False, **k):
        X = lambda i, j, l: (x1 if i else x0, y1 if j else y0, z1 if l else z0)
        for name, q, out in (("w", [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)], (-1, 0, 0)), ("e", [(1, 0, 0), (1, 0, 1), (1, 1, 1), (1, 1, 0)], (1, 0, 0)), ("d", [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], (0, -1, 0)),
                             ("u", [(0, 1, 0), (1, 1, 0), (1, 1, 1), (0, 1, 1)], (0, 1, 0)), ("n", [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], (0, 0, -1)), ("s", [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)], (0, 0, 1))):
            if name not in skip: s.face([X(*c) for c in q], kind, out, col, **k)
        if solid: s.solid((x0 + x1) / 2, (z0 + z1) / 2, abs(x1 - x0) / 2, abs(z1 - z0) / 2, y0, y1)
        return s

    def prism(s, poly, y0, y1, kind, col=(200, 200, 200), top=None, top_col=None, bottom=False, holes=True, **k):
        """Vertical walls round a shapely polygon (x, z) with a flat top; u runs along the wall."""
        for g in getattr(poly, "geoms", [poly]):
            g = shapely.set_precision(g, 0.001)
            if g.is_empty or g.geom_type != "Polygon": continue
            for hole, r in enumerate([g.exterior, *(g.interiors if holes else [])]):
                q = np.asarray(r.coords)[:-1]; A2 = np.dot(q[:, 0], np.roll(q[:, 1], -1)) - np.dot(np.roll(q[:, 0], -1), q[:, 1]); L = 0.0
                for i in range(len(q)):
                    a, b = q[i], q[(i + 1) % len(q)]; d = math.dist(a, b)
                    if d < 1e-6: continue
                    out = np.array([b[1] - a[1], 0, a[0] - b[0]]) / d * (1 if A2 > 0 else -1) * (-1 if hole else 1)
                    s.face([(a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1])], kind, out, col, uv=[(L, 0), (L + d, 0), (L + d, y1 - y0), (L, y1 - y0)], **k); L += d
            for y, up, on in ((y1, 1, top is not False), (y0, -1, bottom)):
                if on: s.cap(g, y, top or kind, top_col or col, up=up, **k)
        return s

    def cap(s, poly, y, kind, col=(200, 200, 200), up=1, uv0=(0, 0), **k):
        for g in getattr(poly, "geoms", [poly]):
            if g.is_empty or g.geom_type != "Polygon": continue
            p, t = triangulate(g)
            if len(t): s.add(np.stack([p[:, 0], np.full(len(p), y) if np.isscalar(y) else y(p[:, 0], p[:, 1]), p[:, 1]], 1), (0, up, 0), t, kind, p - np.asarray(uv0), col, **k)
        return s

    # round things -----------------------------------------------------------------------------------------------
    def lathe(s, profile, x=0.0, z=0.0, n=16, kind="PLASTER", col=(200, 200, 200), a0=0.0, a1=2 * math.pi, sharp=35, sx=1.0, sz=1.0, **k):
        """Profile (radius, height) from bottom to top round a vertical axis; edges sharper than `sharp` degrees stay edges."""
        q = np.asarray(profile, "f8"); t = np.linspace(a0, a1, n + 1); cs, sn = np.cos(t) * sx, np.sin(t) * sz; nx, nz = np.cos(t) / sx, np.sin(t) / sz
        d = np.diff(q, axis=0); L = np.hypot(*d.T); fn = np.stack([d[:, 1], -d[:, 0]], 1) / np.maximum(L, 1e-9)[:, None]; v = np.concatenate([[0], np.cumsum(L)])
        for i in range(len(d)):
            if L[i] < 1e-9: continue
            e = []
            for j, o in ((i, i - 1), (i + 1, i + 1)):
                m = fn[i]
                if 0 <= o < len(d) and L[o] > 1e-9 and np.dot(fn[i], fn[o]) > math.cos(math.radians(sharp)): m = nrm(fn[i] + fn[o])
                r, y = q[j]; e.append((np.stack([x + r * cs, np.full(n + 1, y), z + r * sn], 1), nrm(np.stack([m[0] * nx, np.full(n + 1, m[1]), m[0] * nz], 1)), np.stack([t * max(q[i][0], q[i + 1][0]), np.full(n + 1, v[j])], 1)))
            a = np.arange(n); s.add(np.concatenate([e[0][0], e[1][0]]), np.concatenate([e[0][1], e[1][1]]), np.concatenate([np.stack([a, a + 1, a + n + 1], 1), np.stack([a + 1, a + n + 2, a + n + 1], 1)]), kind, np.concatenate([e[0][2], e[1][2]]), col, **k)
        return s

    def cyl(s, x, z, r, y0, y1, kind, col=(200, 200, 200), n=12, r1=None, cap=True, solid=False, **k):
        r1 = r if r1 is None else r1; s.lathe([(r, y0), (r1, y1)] + ([(0, y1)] if cap else []), x, z, n, kind, col, **k)
        if solid: s.solid(x, z, max(r, r1), max(r, r1), y0, y1)
        return s

    def tube(s, pts, r, kind, col=(200, 200, 200), n=6, ends=True, **k):
        """Round bar along a path; r may vary per point."""
        p = np.asarray(pts, "f8"); r = np.broadcast_to(np.asarray(r, "f8"), (len(p),)); t = nrm(np.gradient(p, axis=0) if len(p) > 2 else np.repeat([p[1] - p[0]], 2, 0))
        up = np.where(np.abs(t[:, 1:2]) < 0.95, [[0, 1.0, 0]], [[1.0, 0, 0]]); a = nrm(np.cross(t, up)); b = np.cross(t, a); w = np.linspace(0, 2 * math.pi, n + 1)
        ring = a[:, None] * np.cos(w)[None, :, None] + b[:, None] * np.sin(w)[None, :, None]; P = p[:, None] + ring * r[:, None, None]; L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
        j, i = np.meshgrid(np.arange(len(p) - 1), np.arange(n), indexing="ij"); o = (j * (n + 1) + i).ravel(); m = n + 1
        s.add(P.reshape(-1, 3), ring.reshape(-1, 3), np.concatenate([np.stack([o, o + 1, o + m], 1), np.stack([o + 1, o + m + 1, o + m], 1)]), kind, np.stack([np.tile(w * r.max(), len(p)), np.repeat(L, m)], 1), col, **k)
        if ends:
            for e, sg in ((0, -1), (-1, 1)): s.add(np.concatenate([[p[e]], P[e]]), t[e] * sg, [(0, q + 1, q + 2) for q in range(n)], kind, None, col, **k)
        return s

    def skin(s, R, kind, col=(200, 200, 200), wrap=True, caps=(False, False), smooth=True, **k):
        """Skin over rings of points, an array (rings, points, 3); col may be given per point. For hulls, fuselages, wings."""
        R = np.asarray(R, "f8"); a, b = R.shape[:2]; P = np.concatenate([R, R[:, :1]], 1) if wrap else R; n = P.shape[1]
        col = np.asarray(col, "f8"); C_ = np.broadcast_to(col, (a, b, 3)); C_ = np.concatenate([C_, C_[:, :1]], 1) if wrap else C_
        dv = np.gradient(P, axis=1)
        if wrap: dv[:, 0] = dv[:, -1] = (P[:, 1] - P[:, -2]) / 2
        N = np.cross(np.gradient(P, axis=0), dv); out = P - P.mean(1, keepdims=True); N *= np.sign(np.einsum("ijk,ijk->", N, out)) or 1.0
        flat = np.linalg.norm(N, axis=2) < 1e-9; N[flat] = out[flat] + 1e-9
        L = lambda d, x: np.concatenate([np.zeros_like(np.take(P[..., 0], [0], x)), np.cumsum(np.linalg.norm(np.diff(P, axis=x), axis=2), axis=x)], x); uv = np.stack([L(1, 1), L(0, 0)], -1)
        i, j = np.meshgrid(np.arange(a - 1), np.arange(n - 1), indexing="ij"); o = (i * n + j).ravel(); idx = np.concatenate([np.stack([o, o + 1, o + n], 1), np.stack([o + 1, o + n + 1, o + n], 1)])
        s.add(P.reshape(-1, 3), N.reshape(-1, 3) if smooth else None, idx, kind, uv.reshape(-1, 2), C_.reshape(-1, 3), **k)
        for on, q, o_, c in ((caps[0], R[0], R[1], C_[0]), (caps[1], R[-1], R[-2], C_[-1])):
            if on: m = q.mean(0); s.add(np.concatenate([[m], q]), nrm(m - o_.mean(0)), [(0, x + 1, (x + 1) % b + 1) for x in range(b if wrap else b - 1)], kind, None, c[0], **k)
        return s

    # surfaces between lines ---------------------------------------------------------------------------------------
    def strip(s, A, B, kind, out, uA=0.0, uB=None, v=None, col=(200, 200, 200), keep=None, flat=False, swap=False, **k):
        """Quads between two polylines of equal length. `out`: rough direction the surface faces, one or per station.
        u runs from A to B and v along the lines, or the other way round with `swap`."""
        A, B = np.asarray(A, "f8"), np.asarray(B, "f8"); m = len(A); out = np.broadcast_to(np.asarray(out, "f8"), (m, 3)); a = np.arange(m - 1)
        if keep is not None: a = a[np.asarray(keep, bool)[:m - 1]]
        if not len(a): return s
        T = np.gradient((A + B) / 2, axis=0); N = np.cross(T, B - A); bad = np.linalg.norm(N, axis=1) < 1e-9; N = nrm(np.where(bad[:, None], out, N)); N = np.where((np.einsum("ij,ij->i", N, out) < 0)[:, None], -N, N)
        v = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff((A + B) / 2, axis=0), axis=1))]) if v is None else np.asarray(v, "f8"); w = np.linalg.norm(B - A, axis=1) if uB is None else np.broadcast_to(uB, (m,)); uA = np.broadcast_to(uA, (m,))
        col = np.asarray(col, "f8"); col = np.concatenate([col, col]) if col.ndim == 2 else col; sk = k.pop("sky", None); sk = np.concatenate([sk, sk]) if sk is not None and np.ndim(sk) else sk
        part = ((v[a] - v[a[0]]) // 360).astype(int)                                  # v would overflow its 16 bits on long roads
        for c in np.unique(part):
            q = a[part == c]; idx = np.concatenate([np.stack([q, q + 1, q + m], 1), np.stack([q + 1, q + m + 1, q + m], 1)]); vv = v - math.floor(v[q[0]] / 240) * 240
            s.add(np.concatenate([A, B]), None if flat else np.concatenate([N, N]), idx, kind, np.concatenate([np.stack([uA, vv], 1), np.stack([w, vv], 1)])[:, ::-1 if swap else 1], col, sky=sk, **k)
        return s

    def solid(s, x, z, u, w, bottom, top, ax=1.0, az=0.0, slope=0.0):
        """Oriented box for collision: half length u along (ax, az), half width w, level change per metre along u."""
        s.boxes.append((x, z, u, ax, az, w, bottom, top, slope)); return s

    def lamp(s, x, y, z, col, to=(0.0, 0.0), mode=0, phase=0.0, size=1.0):
        """A light seen from afar at night, drawn as a point. `to`: horizontal direction its beam travels, (0, 0) = all round.
        mode: 0 steady, 1 flash running along `phase`, 2 PAPI unit set to `phase` degrees, 3 aerodrome beacon, 4 red obstacle flash, 5 lighthouse."""
        s.lamps.append((x, y, z, *col, *to, mode, phase, size)); return s

    # joining ------------------------------------------------------------------------------------------------------
    def join(s, m):
        s.parts += m.parts; s.boxes += m.boxes; s.zones += m.zones; s.covers += m.covers; s.lamps += m.lamps; s.paved += m.paved; return s

    def put(s, m, x=0.0, y=0.0, z=0.0, heading=0.0, scale=1.0):
        """Insert a local model: heading in degrees clockwise from north."""
        h = math.radians(heading); c, d = math.cos(h), math.sin(h); R = np.array([[c, 0, d], [0, 1.0, 0], [-d, 0, c]])     # rows: where x, y and z go
        for p, n, k, uv, col, sky, i, f in m.parts: s.parts.append((p @ R * scale + (x, y, z), n @ R, k, uv * scale, col, sky, i, f))
        for bx, bz, u, ax, az, w, b, t, sl in m.boxes:
            q = np.array([bx, 0, bz]) @ R * scale; a = np.array([ax, 0, az]) @ R; s.boxes.append((q[0] + x, q[2] + z, u * scale, a[0], a[2], w * scale, b * scale + y, t * scale + y, sl))
        for l in m.lamps: q = np.array(l[:3]) @ R * scale + (x, y, z); a = np.array([l[6], 0, l[7]]) @ R; s.lamps.append((*q, *l[3:6], a[0], a[2], *l[8:]))
        s.paved += [(shapely.transform(g, lambda v: np.round(v @ R[[0, 2]][:, [0, 2]] * scale + (x, z), 3)), k) for g, k in m.paved]
        return s

    def paint(s, f):
        """f(points, normals) -> colours, for models from distance fields."""
        s.parts = [(p, n, k, uv, f(p, n), sky, i, g) for p, n, k, uv, col, sky, i, g in s.parts]; return s

    def flood(s, share=lambda p: 1.0):
        """Lit by floodlights at night; share: how much of that light the points get, 0 to 1 (stored in halves)."""
        s.parts = [(p, n, k, uv, col, np.where(sky >= 255, FLOOD + 2 - np.round(2 * np.clip(share(p), 0, 1)).astype(int), sky), i, f) for p, n, k, uv, col, sky, i, f in s.parts]; return s

    @property
    def triangles(s): return sum(len(q[6]) for q in s.parts)

    def bounds(s):
        p = np.concatenate([q[0] for q in s.parts]); return p.min(0), p.max(0)


# plane geometry -----------------------------------------------------------------------------------------------------
def triangulate(g):
    """Ear clipping of a polygon with holes, which are first joined to the outline."""
    ring = lambda r, ccw: (lambda q: q if (np.dot(q[:, 0], np.roll(q[:, 1], -1)) - np.dot(np.roll(q[:, 0], -1), q[:, 1]) > 0) == ccw else q[::-1])(np.asarray(r.coords)[:-1])
    p = [tuple(v) for v in ring(g.exterior, True)]; holes = [ring(r, False) for r in g.interiors]; inside = g.buffer(1e-6)
    while holes:                                                                                   # the shortest free way to any hole comes first: no other corner lies on it
        best = (1e99, 0, 0, 0)
        for n, h in enumerate(holes):
            d = np.hypot(*(h[:, None] - np.asarray(p)[None]).transpose(2, 0, 1))
            for k in np.argsort(d, axis=None, kind="stable"):
                i, j = divmod(int(k), len(p))
                if d[i, j] >= best[0]: break
                if d[i, j] == 0 or inside.covers(LineString([h[i], p[j]])): best = (d[i, j], n, i, j); break
        _, n, i, j = best; h = [tuple(v) for v in np.roll(holes.pop(n), -i, 0)]; p = p[:j + 1] + h + [h[0]] + p[j:]
    P = np.asarray(p, "f8"); idx, out = list(range(len(P))), []
    area = lambda a, b, c: (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0])
    while len(idx) > 3:
        best = spare = None
        for i in range(len(idx)):
            a, b, c = idx[i - 1], idx[i], idx[(i + 1) % len(idx)]; w = area(a, b, c)
            if w <= 1e-9:
                if abs(w) <= 1e-9: best = (i, None); break
                continue
            # corners on the edge of an ear count as well: the bar of an H begins on the line of its stem
            o = P[[k for k in idx if k not in (a, b, c)]]; A, B, D = P[a], P[b], P[c]; o = o[~((o == A).all(1) | (o == B).all(1) | (o == D).all(1))]
            s = np.minimum(np.minimum((B[0] - A[0]) * (o[:, 1] - A[1]) - (B[1] - A[1]) * (o[:, 0] - A[0]), (D[0] - B[0]) * (o[:, 1] - B[1]) - (D[1] - B[1]) * (o[:, 0] - B[0])), (A[0] - D[0]) * (o[:, 1] - D[1]) - (A[1] - D[1]) * (o[:, 0] - D[0]))
            if not (s > -1e-9).any(): best = (i, (a, b, c)); break
            if spare is None and not (s > 1e-9).any(): spare = (i, (a, b, c))                      # good enough where a hole hangs on a straight line of corners
        best = best or spare
        if best is None: break
        if best[1]: out.append(best[1])
        idx.pop(best[0])
    if len(idx) == 3: out.append(tuple(idx))
    return P, np.asarray(out, "i8").reshape(-1, 3)


# A plotter alphabet on a 4 x 6 grid, drawn for road signs, runway numbers and ship names.
_G = {"A": "0,0 0,4 2,6 4,4 4,0|0,2 4,2", "B": "0,0 0,6 3,6 4,5 4,4 3,3 0,3|3,3 4,2 4,1 3,0 0,0", "C": "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1", "D": "0,0 0,6 2.5,6 4,4.5 4,1.5 2.5,0 0,0", "E": "4,0 0,0 0,6 4,6|0,3 3,3", "F": "0,0 0,6 4,6|0,3 3,3",
      "G": "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2.5,3", "H": "0,0 0,6|4,0 4,6|0,3 4,3", "I": "2,0 2,6", "J": "0,1 1,0 2.5,0 3.5,1 3.5,6", "K": "0,0 0,6|4,6 0,2.6|1.3,3.7 4,0", "L": "0,6 0,0 4,0", "M": "0,0 0,6 2,3 4,6 4,0", "N": "0,0 0,6 4,0 4,6",
      "O": "1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0", "P": "0,0 0,6 3,6 4,5 4,4 3,3 0,3", "R": "0,0 0,6 3,6 4,5 4,4 3,3 0,3|2,3 4,0", "S": "4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1", "T": "0,6 4,6|2,6 2,0", "U": "0,6 0,1 1,0 3,0 4,1 4,6", "V": "0,6 2,0 4,6",
      "W": "0,6 1,0 2,4 3,0 4,6", "Y": "0,6 2,3 4,6|2,3 2,0", "Z": "0,6 4,6 0,0 4,0", "0": "1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0", "1": "1,5 2,6 2,0", "2": "0,5 1,6 3,6 4,5 4,4 0,0 4,0", "3": "0,5 1,6 3,6 4,5 4,4 3,3 1.5,3|3,3 4,2 4,1 3,0 1,0 0,1", "4": "3,0 3,6 0,2 4,2",
      "5": "4,6 0,6 0,3.5 3,3.5 4,2.5 4,1 3,0 1,0 0,1", "6": "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,2.5 3,3.5 0,3.5", "7": "0,6 4,6 1.5,0", "8": "1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3 1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3", "9": "0,1 1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,3.5 1,2.5 4,2.5", "-": "0.5,3 3.5,3", ".": "2,0 2,0.6", "/": "0,0 4,6", " ": "",
      "Ç": "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1|2,0 2,-1.2", "Ğ": "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2.5,3|1,7.4 1.6,7 2.4,7 3,7.4", "İ": "2,0 2,6|2,7 2,7.6", "Ö": "1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0|1,7 1,7.6|3,7 3,7.6", "Ş": "4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1|2,0 2,-1.2", "Ü": "0,6 0,1 1,0 3,0 4,1 4,6|1,7 1,7.6|3,7 3,7.6"}


def lettering(text, height, weight=0.8, width=1.0, gap=1.6):
    """Outline of a line of text, baseline at y = 0, centred on x = 0: a list of polygons in (x, up)."""
    x, out = 0.0, []
    for ch in text:
        adv = 4.0
        if ch in "I1İ.": adv = 2.4
        lines = [LineString([(x + (float(a) - (0.8 if ch in "I1İ." else 0)) * 1.0, float(b)) for a, b in (q.split(",") for q in part.split())]) for part in _G[ch].split("|") if part]
        if lines: out.append(unary_union([l.buffer(weight / 2, cap_style=2, join_style=2, mitre_limit=2) for l in lines]))
        x += (adv if ch != " " else 2.6) + gap
    k = height / 6; w = x - gap; g = unary_union(out)
    return [shapely.transform(p, lambda q: (q - [w / 2, 0]) * [k * width, k]) for p in getattr(g, "geoms", [g])], w * k * width


def write(m, text, height, at, right, up, kind, col, lift=0.02, weight=0.8, width=1.0, **k):
    """Letters on a plane: `at` is the middle of the baseline, `right` and `up` its axes."""
    at, right, up = np.asarray(at, "f8"), nrm(right), nrm(up); n = np.cross(right, up)
    for g in lettering(text, height, weight, width)[0]:
        q, t = triangulate(g); m.add(at + q[:, :1] * right + q[:, 1:] * up + n * lift, n, t, kind, q, col, **k)
    return m


# solids from distance fields --------------------------------------------------------------------------------------------
class F:
    """Signed distance fields over an (N, 3) array, negative inside."""
    ball = staticmethod(lambda c, r: lambda p: np.linalg.norm(p - np.asarray(c), axis=1) - r)
    egg = staticmethod(lambda c, r: lambda p: (lambda q: (np.linalg.norm(q, axis=1) - 1) * min(r))((p - np.asarray(c)) / np.asarray(r)))

    @staticmethod
    def bone(a, b, r0, r1=None):
        """Capsule whose radius runs from r0 to r1."""
        a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); r1 = r0 if r1 is None else r1; d = b - a; L = max(d @ d, 1e-12)
        return lambda p: (lambda t: np.linalg.norm(p - a - t[:, None] * d, axis=1) - (r0 + (r1 - r0) * t))(np.clip((p - a) @ d / L, 0, 1))

    @staticmethod
    def brick(c, h, r=0.0, yaw=0.0):
        c, h = np.asarray(c, "f8"), np.asarray(h, "f8") - r; k, s = math.cos(yaw), math.sin(yaw)
        def f(p):
            q = p - c; q = np.abs(np.stack([q[:, 0] * k - q[:, 2] * s, q[:, 1], q[:, 0] * s + q[:, 2] * k], 1)) - h
            return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r
        return f

    @staticmethod
    def join(fs, k=0.0):
        """Union, softened over a distance k."""
        def f(p):
            d = fs[0](p)
            for g in fs[1:]:
                e = g(p)
                if k > 0: h = np.clip(0.5 + 0.5 * (e - d) / k, 0, 1); d = e + (d - e) * h - k * h * (1 - h)
                else: d = np.minimum(d, e)
            return d
        return f
    cut = staticmethod(lambda f, g: lambda p: np.maximum(f(p), -g(p)))
    both = staticmethod(lambda f, g: lambda p: np.maximum(f(p), g(p)))


def sculpt(f, lo, hi, h, kind="BRONZE", col=(120, 100, 70), mesh=None, **k):
    """Surface nets: one vertex per cell the surface crosses, smooth normals from the field."""
    lo, hi = np.asarray(lo, "f8"), np.asarray(hi, "f8"); n = np.ceil((hi - lo) / h).astype(int) + 1
    ax = [lo[i] + np.arange(n[i]) * h for i in range(3)]; G = np.stack(np.meshgrid(*ax, indexing="ij"), -1).reshape(-1, 3)
    d = np.concatenate([f(G[i:i + 400000]) for i in range(0, len(G), 400000)]).reshape(n); s = d < 0
    cells = np.zeros(n - 1, "i4"); corners = [(i, j, l) for i in (0, 1) for j in (0, 1) for l in (0, 1)]
    for c in corners: cells += s[c[0]:n[0] - 1 + c[0], c[1]:n[1] - 1 + c[1], c[2]:n[2] - 1 + c[2]]
    I = np.argwhere((cells > 0) & (cells < 8)); num = np.full(n - 1, -1, "i8"); num[tuple(I.T)] = np.arange(len(I)); acc, cnt = np.zeros((len(I), 3)), np.zeros(len(I))
    for a in range(8):
        for b in range(a + 1, 8):
            ca, cb = np.array(corners[a]), np.array(corners[b])
            if np.abs(ca - cb).sum() != 1: continue
            da, db = d[tuple((I + ca).T)], d[tuple((I + cb).T)]; x = (da < 0) != (db < 0); t = np.where(x, da / np.where(x, da - db, 1), 0)
            acc += np.where(x[:, None], ca + (cb - ca) * t[:, None], 0); cnt += x
    P = lo + (I + acc / cnt[:, None]) * h; Q = []
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3; e = np.eye(3, dtype=int); m = np.diff(s.astype("i1"), axis=a) != 0; E = np.argwhere(m); E = E[(E[:, b] > 0) & (E[:, c] > 0) & (E[:, b] < n[b] - 1) & (E[:, c] < n[c] - 1)]
        if len(E): v = [num[tuple((E - o).T)] for o in (e[b] * 0, e[b], e[b] + e[c], e[c])]; Q.append(np.stack(v, 1))
    Q = np.concatenate(Q); Q = Q[(Q >= 0).all(1)]; q = h * 0.5; N = nrm(np.stack([f(P + np.eye(3)[i] * q) - f(P - np.eye(3)[i] * q) for i in range(3)], 1))
    return (mesh or Mesh()).add(P, N, np.concatenate([Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]]), kind, P[:, [0, 1]], col, **k)


# tiles ---------------------------------------------------------------------------------------------------------------------
LEVEL = 8


_job = None


def _piece(k):
    f, items, n = _job; m = Mesh()
    for x in items[k * len(items) // n:(k + 1) * len(items) // n]: f(m, x)
    return m


def shared(f, items, cores=6):
    """f(mesh, item) for all items on several cores: the meshes in the order of the items."""
    global _job
    n = min(cores * 6, max(1, len(items))); _job = (f, items, n)
    with multiprocessing.get_context("fork").Pool(cores) as p: yield from p.imap(_piece, range(n))
    _job = None


def squeeze(job):
    z = zlib.compress(job[1], 9)
    with open(job[0], "wb") as f: f.write(z)
    return len(z)


def export(m, out):
    """Cut a mesh in world metres (x, y, z) into tile files. Returns {name: [lowest, highest, triangles]}."""
    size = C.tile_size(LEVEL); X0, Z0 = C.E_MIN - C.ORIGIN_E, C.ORIGIN_N - C.N_MAX; base = 0; T = {}
    P, N, K, U, Cc, S, I, Fi = ([] for _ in range(8))
    for p, n, k, uv, col, sky, idx, fine in m.parts:
        P.append(p); N.append(n); K.append(k); U.append(uv); Cc.append(col); S.append(sky); I.append(idx + base); Fi.append(np.full(len(idx), 2 if (k[0] & 63) == KIND['FENCE'] else int(fine))); base += len(p)
    P, N, K, U, Cc, S, I, Fi = map(np.concatenate, (P, N, K, U, Cc, S, I, Fi)); cen = P[I].mean(1)
    key = (np.floor((cen[:, 2] - Z0) / size) * 4096 + np.floor((cen[:, 0] - X0) / size)).astype("i8")
    v = np.zeros(len(P), np.dtype([("p", "<f4", 3), ("n", "i1", 3), ("k", "u1"), ("uv", "<i2", 2), ("c", "u1", 4)])); assert v.dtype.itemsize == STRIDE
    v["n"] = np.rint(N * 127); v["k"] = K; v["uv"] = np.clip(np.rint(U * 50), -32768, 32767); v["c"][:, :3] = np.clip(np.rint(Cc), 0, 255); v["c"][:, 3] = np.clip(np.rint(S), 0, 255)
    def spread(items, reach):
        """Solids are listed in every tile they touch."""
        for it in items:
            r = reach(it)
            for a in range(int((it[0] - r - X0) // size), int((it[0] + r - X0) // size) + 1):
                for b in range(int((it[1] - r - Z0) // size), int((it[1] + r - Z0) // size) + 1): yield b * 4096 + a, it
    boxes, zones, covers = {}, {}, {}
    for k_, b in spread(m.boxes, lambda b: math.hypot(b[2], b[5]) + 3): boxes.setdefault(k_, []).append(b)
    for k_, b in spread(m.zones, lambda b: math.hypot(b[2], b[5]) + 3): zones.setdefault(k_, []).append(b)
    for tri in m.covers:                                                            # (n, 3, 3) arrays of draped triangles
        c = tri.mean(1); q = (np.floor((c[:, 2] - Z0) / size) * 4096 + np.floor((c[:, 0] - X0) / size)).astype("i8")
        for k_ in np.unique(q): covers.setdefault(int(k_), []).append(tri[q == k_])
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out): os.remove(os.path.join(out, f))
    todo = []; order = np.lexsort((Fi, key)); uniq = sorted(set(np.unique(key).tolist()) | set(boxes) | set(zones) | set(covers)); lo = np.searchsorted(key[order], uniq); hi = np.searchsorted(key[order], uniq, side="right"); total = 0
    for u, a, b in zip(uniq, lo, hi):
        ix, iy = int(u % 4096), int(u // 4096); west, north = X0 + ix * size, Z0 + iy * size; o = order[a:b]; tri = I[o]; used, inv = np.unique(tri.ravel(), return_inverse=True)
        q = v[used].copy(); p = P[used] - (west, 0, north); q["p"] = p; coarse = int((Fi[o] == 0).sum()) * 3; fences = int((Fi[o] == 2).sum()) * 3
        bx = np.asarray(boxes.get(u, []), "f8").reshape(-1, 9); zn = np.asarray(zones.get(u, []), "f8").reshape(-1, 12); cv = np.concatenate(covers[u]).reshape(-1, 3) if u in covers else np.zeros((0, 3))
        for w in (bx, zn): w[:, 0] -= west; w[:, 1] -= north
        body = struct.pack("<8I", 0x31525453, len(q), len(inv), coarse, len(cv), len(bx), len(zn), fences) + q.tobytes() + inv.astype("<u4").tobytes() + (cv - (west, 0, north)).astype("<f4").tobytes() + bx.astype("<f4").tobytes() + zn.astype("<f4").tobytes()
        T[f"{ix}_{iy}"] = [round(float(p[:, 1].min()), 1) if len(p) else 0, round(float(p[:, 1].max()), 1) if len(p) else 0, len(tri)]; todo.append((os.path.join(out, f"{ix}_{iy}.bin"), body))
    with ThreadPoolExecutor(6) as pool: total = sum(pool.map(squeeze, todo))
    with open(os.path.join(out, "lights.bin"), "wb") as f: f.write(zlib.compress(np.asarray(m.lamps, "<f4").reshape(-1, 11).tobytes(), 9))
    json.dump(dict(level=LEVEL, tiles=T), open(os.path.join(out, "index.json"), "w"), separators=(",", ":"))
    return T, total


def check():
    """Closed bodies must be closed and face outwards: a wall that faces inwards cannot be seen from outside."""
    def volume(b):
        W = Mesh(); W.put(b, 50, 7, -30, 70); v = 0.0                                              # away from the origin, so that a missing side shows
        for p, n, _, _, _, _, i, _ in W.parts:
            a, b, c = p[i[:, 0]], p[i[:, 1]], p[i[:, 2]]; assert (np.einsum("ij,ij->i", np.cross(b - a, c - a), n[i].sum(1)) > 0).all(), "winding against the normals"
            v += float(np.einsum("ij,ij->", a, np.cross(b, c))) / 6
        return v
    disc = shapely.Point(0, 0).buffer(5); ring = disc.difference(shapely.Point(1, 0).buffer(2)); L = Polygon([(0, 0), (6, 0), (6, 2), (2, 2), (2, 5), (0, 5)]); t = np.linspace(0, 2 * math.pi, 65)[:-1]
    hull = np.array([[(2 * math.cos(q), 3 * math.sin(q), z) for q in t] for z in (0.0, 2.0, 5.0)])
    for name, b, want in (("box", Mesh().box(-1, 1, 0, 3, -2, 2, "PLASTER"), 24), ("prism with a hole", Mesh().prism(ring, 1, 4, "PLASTER", bottom=True), ring.area * 3), ("angled prism", Mesh().prism(shapely.reverse(L), 0, 2, "PLASTER", bottom=True), L.area * 2),
                          ("cylinder", Mesh().lathe([(0, 0), (2, 0), (2, 3), (0, 3)], n=64), 12 * math.pi), ("tube", Mesh().tube([(0, 0, 0), (0, 0, 4), (0, 0, 8)], .5, "STEEL", n=64), 2 * math.pi), ("hull", Mesh().skin(hull, "SIGN", caps=(True, True)), 30 * math.pi)):
        v = volume(b); assert abs(v - want) < .02 * want, (name, v, want)
    for ch in _G:                                                                                  # and every letter is filled where it should be, and only there
        for g in lettering(ch, 6)[0] if ch != " " else ():
            p, t = triangulate(g); T = shapely.polygons(p[t]); assert abs(shapely.area(T).sum() - g.area) < 1e-6 * g.area and shapely.covers(g.buffer(1e-6), T).all(), ch
    print("mesh: closed bodies face outwards, letters are whole")


if __name__ == "__main__":
    check()
