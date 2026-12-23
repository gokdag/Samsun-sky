"""Bridges, overpasses, ramps and tunnels from the road and railway network.

OpenStreetMap tells where a road is a bridge or a tunnel and what crosses what; it does not tell heights.  Those are
SOLVED here: every road follows the terrain model unless it has to clear something.  Clearances, gradients and deck
depths are the usual ones of roads and railways, so a deck is as high as such a bridge has to be.  It is not measured.

  network()   roads and rails around every bridge and tunnel, cut at junctions, with a station about every 8 m
  solve()     the level of all stations at once: least squares with one-sided conditions
  the meshes are made in decks.py
"""
import math, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import scipy.sparse as sp
import shapely
from scipy import ndimage as ndi
from scipy.sparse.linalg import spsolve
from shapely.geometry import LineString, Point
from shapely.ops import substring
import config as C, dem, hydro
from detail import ROAD

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
RAILS = ("rail", "light_rail", "tram", "narrow_gauge")
FOOT = ("footway", "path", "cycleway", "pedestrian", "steps")
#            steepest, metres over which a road forgets a bridge, room it needs above itself, depth of its decks, rank
SPEC = dict(motorway=(.045, 70, 5.1, 1.7, 9), trunk=(.055, 60, 5.1, 1.6, 8), primary=(.065, 45, 5.1, 1.5, 7), secondary=(.07, 40, 5.0, 1.4, 6), tertiary=(.085, 26, 4.6, 1.2, 5), unclassified=(.10, 22, 4.4, 1.1, 4), residential=(.11, 18, 4.4, 1.1, 4),
            living_street=(.11, 16, 4.2, 1.0, 3), service=(.11, 16, 4.4, 1.0, 3), road=(.11, 16, 4.2, 1.0, 3), track=(.13, 14, 4.0, 0.9, 2), pedestrian=(.09, 12, 3.2, 0.8, 1), footway=(.10, 10, 2.8, 0.6, 1), cycleway=(.08, 12, 2.8, 0.6, 1), path=(.13, 8, 2.6, 0.5, 1), steps=(.55, 2, 2.6, 0.5, 1),
            rail=(.026, 90, 6.2, 1.7, 10), light_rail=(.055, 60, 5.9, 1.5, 9), tram=(.058, 55, 5.9, 1.5, 9), narrow_gauge=(.03, 60, 4.5, 1.3, 8))
LINK = (.08, 32, 5.1, 1.4, 6)
STEP = 8.0
yes = lambda v: v not in (None, "no")
key = lambda v: (round(float(v[0]), 2), round(float(v[1]), 2))


class Terrain:
    """The app's own surface: Catmull-Rom through the 20 m posts. Arguments are app metres."""

    def __init__(s, name="dem_final7"):
        m = dem.Mosaic(7, *dem.span(7, C.AOI_LL)); s.a = np.load(f"{C.WORK}/{name}.npy"); s.w, s.n = m.west, m.north

    def __call__(s, x, z):
        u, v = (np.asarray(x, "f8") + C.ORIGIN_E - s.w) / 20, (s.n - (C.ORIGIN_N - np.asarray(z, "f8"))) / 20
        i, j = np.floor(u).astype(int), np.floor(v).astype(int); a, b = u - i, v - j
        W = lambda t: (0.5 * (-t ** 3 + 2 * t * t - t), 0.5 * (3 * t ** 3 - 5 * t * t + 2), 0.5 * (-3 * t ** 3 + 4 * t * t + t), 0.5 * (t ** 3 - t * t))
        wa, wb = W(a), W(b); i, j = np.clip(i, 1, s.a.shape[1] - 3), np.clip(j, 1, s.a.shape[0] - 3)
        return sum(wb[q] * sum(wa[p] * s.a[j - 1 + q, i - 1 + p].astype("f8") for p in range(4)) for q in range(4))


def spec(t):
    h = t.get("highway")
    return SPEC[t["railway"]] if not h else LINK if h.endswith("_link") else SPEC.get(h, SPEC["service"])


WIDTH = {424292744: 7.0}        # the old road bridge of Çarşamba is mapped as a footway


def width(t, way=0):
    if way in WIDTH: return WIDTH[way]
    if "highway" not in t: return 3.4
    n = hydro.num(t.get("lanes")); w = ROAD.get(t["highway"], (2.6, 9))[0]
    return min(hydro.num(t.get("width")) or (max(w, n * 3.3 + 1.2) if n and n < 9 else w), 30)


class Edge:
    """A piece of road between two junctions, with stations."""

    def __init__(e, way, t, p):
        e.way, e.t = way, t; d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]); L = d[-1]
        s = np.unique(np.concatenate([np.linspace(0, L, max(1, int(math.ceil(L / STEP))) + 1), d])); keep = [0]
        for i in range(1, len(s) - 1):
            if s[i] - s[keep[-1]] > 3.5 and L - s[i] > 3.5: keep.append(i)
        e.s = s[keep + [len(s) - 1]]; e.p = np.stack([np.interp(e.s, d, p[:, 0]), np.interp(e.s, d, p[:, 1])], 1); e.length = float(L)
        e.ends = key(p[0]), key(p[-1]); e.w, (e.steep, e.forget, e.room, e.deep, e.rank) = width(t, way), spec(t)
        e.bridge, e.tunnel, e.rail, e.foot = yes(t.get("bridge")), yes(t.get("tunnel")), "highway" not in t, t.get("highway") in FOOT
        e.layer = hydro.num(t.get("layer")) or 0
        if e.tunnel and e.layer >= 0: e.layer = -1
        if e.bridge and e.layer <= 0: e.layer = 1
        e.line = LineString(e.p); e.lift = np.zeros(len(e.s)); e.dip = False; e.mountain = False; e.next = [None, None]
        e.name = t.get("name") or t.get("ref") or ""


def ways():
    """All roads and rails of the map extract in app metres."""
    O = pickle.load(open(f"{C.WORK}/osm.pkl", "rb")); out = []
    for i, t, g in O["lines"]:
        if g.geom_type != "LineString" or not (t.get("highway") in SPEC or t.get("highway", "").endswith("_link") or t.get("railway") in RAILS) or t.get("area") == "yes": continue
        p = np.asarray(g.coords); out.append((i, t, np.stack([p[:, 0] - C.ORIGIN_E, C.ORIGIN_N - p[:, 1]], 1)))
    return out


def network(near=None):
    """(edges with unknown levels, all edges they cross). `near`: only structures inside this polygon, for trials."""
    W = ways(); use, raw, ends = {}, [], {}
    area = shapely.transform(hydro.province().buffer(2500), lambda q: np.stack([q[:, 0] - C.ORIGIN_E, C.ORIGIN_N - q[:, 1]], 1)); shapely.prepare(area)
    for _, _, p in W:
        for q in {key(v) for v in p}: use[q] = use.get(q, 0) + 1
    for i, t, p in W:
        k = [0] + [j for j in range(1, len(p) - 1) if use[key(p[j])] > 1] + [len(p) - 1]
        for a, b in zip(k[:-1], k[1:]):
            q = p[a:b + 1]
            if np.hypot(*np.diff(q, axis=0).T).sum() < 0.05: continue
            raw.append((i, t, q, LineString(q)))
            for v in {key(q[0]), key(q[-1])}: ends.setdefault(v, []).append(len(raw) - 1)
    tree = shapely.STRtree([r[3] for r in raw]); best = {}
    odd = [n for n, (i, t, q, l) in enumerate(raw) if (yes(t.get("bridge")) or yes(t.get("tunnel"))) and shapely.contains_xy(area, *q[len(q) // 2]) and (near is None or near.intersects(l))]
    # What has to clear something drags its road along: walk outwards until that road can be back on the ground.
    for n in odd:
        i, t, q, l = raw[n]; r = spec(t); over = any(raw[k][1] is not t for k in tree.query(l, predicate="crosses"))
        reach = 8.3 / r[0] * 1.25 + 50 if over or yes(t.get("tunnel")) or l.length > 60 else 60
        for v in (key(q[0]), key(q[-1])): best[v] = max(best.get(v, 0), min(reach, 420))
    whole, part, todo = set(odd), {}, sorted(best.items(), key=lambda v: -v[1])
    while todo:
        v, r = todo.pop(0)
        if r < best[v]: continue
        for n in ends[v]:
            if n in whole: continue
            i, t, q, l = raw[n]; k = 0 if key(q[0]) == v else 1; u = part.setdefault(n, [0, 0]); u[k] = max(u[k], r); left = r - l.length
            o = key(q[-1 + k])
            if left > 5 and left > best.get(o, 0): best[o] = left; todo.append((o, left))
    E, cross = {n: [(0.0, Edge(*raw[n][:3]))] for n in sorted(whole)}, []
    for n, (a, b) in part.items():                                                                 # of a long road only the piece next to the structure
        i, t, q, l = raw[n]; L = l.length
        if a + b > L - 30: E[n] = [(0.0, Edge(i, t, q))]
        else: E[n] = [(o, Edge(i, t, np.asarray(substring(l, o, e).coords))) for o, e in ((0.0, a), (L - b, L)) if e - o > 1]
    for n in whole:
        e = E[n][0][1]
        for k in tree.query(raw[n][3], predicate="crosses"):
            if k == n or (k in whole and k < n) or raw[k][0] == raw[n][0]: continue
            g = raw[n][3].intersection(raw[k][3])
            for q in getattr(g, "geoms", [g]):
                if q.geom_type != "Point": continue
                s = raw[k][3].project(q); f, r = next(((f, s - o) for o, f in E.get(k, []) if -0.01 <= s - o <= f.length + 0.01), (None, 0)); cross.append((e, e.line.project(q), f or Edge(*raw[k][:3]), r if f else s, f is not None))
    have = {}
    for v in E.values():
        for _, e in v:
            for k in e.ends: have[k] = have.get(k, 0) + 1
    for v in E.values():                                                                           # where the network was cut off, roads are back on the ground
        for _, e in v: e.anchor = [k not in ends or have[k] < len(ends[k]) for k in e.ends]
    return [e for v in E.values() for _, e in v], cross


def tangents(E):
    """Directions at the stations; at a junction the two roads that run straight on share one."""
    at = {}
    for e in E:
        d = np.diff(e.p, axis=0); d /= np.hypot(*d.T)[:, None]; e.tan = np.concatenate([d[:1], d[:-1] + d[1:], d[-1:]]); e.tan /= np.hypot(*e.tan.T)[:, None]
        e.miter = np.concatenate([[1], 1 / np.clip(np.einsum("ij,ij->i", e.tan[1:-1], d[1:]), 0.6, 1), [1]]) if len(d) > 1 else np.ones(2)
        for k in (0, 1): at.setdefault(e.ends[k], []).append((e, k, -d[0] if k == 0 else d[-1]))                    # pointing out of the edge at its end
    for v in at.values():
        cand = sorted(((float(np.dot(a[2], b[2])) - 0.25 * (a[0].rail != b[0].rail) * 9 - 0.05 * (a[0].t.get("highway") != b[0].t.get("highway")), i, j) for i, a in enumerate(v) for j, b in enumerate(v) if i < j), key=lambda c: c[0]) if len(v) > 1 else []
        done = set()
        for c, i, j in sorted(((float(np.dot(v[i][2], v[j][2])) + (4 if v[i][0].rail != v[j][0].rail else 0) + 0.06 * (v[i][0].t.get("highway") != v[j][0].t.get("highway")), i, j) for _, i, j in cand)):
            if c > -0.75 or i in done or j in done: continue
            done |= {i, j}; (e, k, d), (f, l, g) = v[i], v[j]; e.next[k], f.next[l] = (f, l), (e, k); m = (d - g) / np.hypot(*(d - g)); e.tan[-k] = m if k else -m; f.tan[-l] = -m if l else m
    return at


def solve(E, cross, T, quiet=False):
    """Fills e.h (level of the road at every station) and e.g (terrain there)."""
    at = tangents(E); num, n = {}, 0
    for v, q in list(at.items()):                                                                  # a path drawn to the middle of a bridge ends below it
        if any(e.bridge and e.next[k] and e.next[k][0].bridge for e, k, _ in q):
            for w in [w for w in q if w[0].foot and not w[0].bridge and w[0].t.get("highway") != "steps"]:
                q.remove(w); u = (v[0], v[1], id(w[0])); w[0].ends = tuple(u if k == w[1] else x for k, x in enumerate(w[0].ends)); at[u] = [w]
    for e in E:
        ids = []
        for k in range(len(e.s)):
            v = e.ends[0] if k == 0 else e.ends[1] if k == len(e.s) - 1 else None
            if v is not None and v in num: ids.append(num[v]); continue
            ids.append(n); n += 1
            if v is not None: num[v] = ids[-1]
        e.ids = np.array(ids); e.right = np.stack([-e.tan[:, 1], e.tan[:, 0]], 1) * e.miter[:, None]
        e.g = T(*e.p.T); e.gl, e.gr = T(*(e.p - e.right * e.w / 2).T), T(*(e.p + e.right * e.w / 2).T); sm = 6.0 if e.rank < 6 else 14.0
        q = np.concatenate([np.arange(-3, 0) * STEP, e.s, e.s[-1] + np.arange(1, 4) * STEP]); u = np.concatenate([np.repeat(e.g[:1], 3), e.g, np.repeat(e.g[-1:], 3)]); W = np.exp(-0.5 * ((e.s[:, None] - q[None]) / sm) ** 2); e.smooth = (W @ u) / W.sum(1)
    known = {id(e) for e in E}; A, B, S = [], [], []                                              # rows of the least squares: coefficients, right side
    row = lambda c, b, w: (A.append(c), B.append(b), S.append(w)); H = []                         # one-sided: (coefficients, at least, weight)
    lerp = lambda e, s, k=1.0: (lambda i: (lambda f: [(e.ids[i], (1 - f) * k), (e.ids[i + 1], f * k)])((s - e.s[i]) / (e.s[i + 1] - e.s[i])))(int(np.clip(np.searchsorted(e.s, s) - 1, 0, len(e.s) - 2)))
    ground = lambda e, s: float(np.interp(s, e.s, e.g)) if hasattr(e, "g") else float(T(*np.asarray(e.line.interpolate(s).coords[0])))

    # tunnels: through a hill, or a road that ducks under a street; a lane under a trunk road or railway stays level and the big one climbs
    raised = {}
    for e in E:
        if e.tunnel: e.mountain = bool(e.g.max() - max(e.g[0], e.g[-1]) > 9)
    for e, s, f, r, _ in cross:
        if e.tunnel and not e.mountain and f.layer > e.layer:
            if e.rank <= 5 and f.rank >= 6 and id(f) in known and not f.tunnel: raised[id(e)] = True
    for e in E: e.dip = e.tunnel and not e.mountain and id(e) not in raised and not e.foot
    for _ in range(3):                                                                             # neighbouring pieces of one tunnel share its nature
        for e in E:
            for q in e.next:
                if q and q[0].tunnel and e.tunnel: e.mountain |= q[0].mountain; e.dip = (e.dip or q[0].dip) and not e.mountain
    near = {}                                                                                      # distance along the network from the nearest portal
    todo = [(0.0, id(e), k, e) for e in E if e.dip or e.mountain for k in (0, 1)]
    portal = {}
    for d, _, k, e in todo: portal[e.ends[k]] = 0.0
    todo = [(0.0, v) for v in portal]
    while todo:
        d, v = todo.pop(0)
        for e, k, _ in at.get(v, []):
            if e.tunnel: continue
            o = e.ends[1 - k]; q = d + e.length
            if q < 330 and q < portal.get(o, 1e9): portal[o] = q; todo.append((q, o))
    for e in E:
        a, b = portal.get(e.ends[0], 1e9), portal.get(e.ends[1], 1e9); e.portal = np.minimum(a + e.s, b + e.length - e.s); e.hilly = e.mountain or not e.tunnel and any(q[0].mountain for v in e.ends for q in at[v])
    for e in E:
        m = len(e.s); L2 = 1 / e.forget ** 2; ds = np.gradient(e.s); f = np.ones(m)
        if e.bridge: f[:] = 0.01 if e.length > 30 else 0.12
        if e.tunnel: f[:] = 1e-3 if e.mountain or e.dip else 1.0
        if not e.tunnel and np.isfinite(e.portal).any(): f = np.where(e.portal < 60, 0.03 if any(q[0].mountain for v in e.ends for q in at[v]) else 0.4, f)
        for i in range(m): row([(e.ids[i], 1)], e.smooth[i], L2 * math.sqrt(ds[i]) * f[i])
        for k in (0, 1):
            if e.anchor[k]: row([(e.ids[-k], 1)], e.smooth[-k], 8.0)
        for i in range(1, m - 1):
            a, b = e.s[i] - e.s[i - 1], e.s[i + 1] - e.s[i]; k = 2 / (a + b); row([(e.ids[i - 1], k / a), (e.ids[i], -k / a - k / b), (e.ids[i + 1], k / b)], 0, math.sqrt((a + b) / 2))
        slope = np.abs(np.diff(e.smooth) / np.diff(e.s)); lim = np.maximum(0.6 if e.foot else np.where(np.minimum(e.portal[1:], e.portal[:-1]) < 200, max(e.steep, .085), e.steep) if not e.hilly and not e.rail else e.steep, slope + 0.01)       # footbridges have stairs, underpasses in towns steep ramps
        for i in range(m - 1):
            d = e.s[i + 1] - e.s[i]; H.append(([(e.ids[i + 1], 1 / d), (e.ids[i], -1 / d)], -lim[i], 12)); H.append(([(e.ids[i + 1], -1 / d), (e.ids[i], 1 / d)], -lim[i], 12))
        if e.bridge:
            # A long bridge over land keeps its height; one over a brook stands just clear of it.
            run = [0.0, 0.0]                                                                       # what the same bridge continues beyond either end
            for k in (0, 1):
                q = e.next[k]
                while q and q[0].bridge and run[k] < 250: run[k] += q[0].length; q = q[0].next[1 - q[1]]
            c = np.minimum(e.s + run[0], e.length - e.s + run[1]); long = e.length + sum(run) > 60 and not e.foot
            e.free = c
            for i in range(m): H.append(([(e.ids[i], 1)], e.g[i] + (min(5.0, 0.045 * c[i]) + 0.35 if long else min(0.55, 0.08 * c[i] + 0.1)), 3))
        elif e.dip:
            for i in range(m): H.append(([(e.ids[i], -1)], -(e.g[i] - e.room - 0.7), 3))
        elif not e.tunnel:
            for i in range(m):
                if e.portal[i] > 320: H.append(([(e.ids[i], 1)], min(e.g[i], e.smooth[i]) - 0.2, 15))
    for v in at.values():                                                                          # curvature across junctions
        for e, k, _ in v:
            if e.next[k] and id(e) < id(e.next[k][0]):
                f, l = e.next[k]; a, b = (e.s[1] - e.s[0], e.ids[1]) if k == 0 else (e.s[-1] - e.s[-2], e.ids[-2]); c, d = (f.s[1] - f.s[0], f.ids[1]) if l == 0 else (f.s[-1] - f.s[-2], f.ids[-2]); q = 2 / (a + c)
                row([(b, q / a), (e.ids[-k], -q / a - q / c), (d, q / c)], 0, math.sqrt((a + c) / 2))
    # carriageways that touch lie in one plane; twins of a divided road keep about the same level
    P = np.concatenate([e.p for e in E]); own = np.repeat(np.arange(len(E)), [len(e.s) for e in E]); lines = shapely.STRtree([e.line for e in E]); pts = shapely.points(P); a, b = lines.query(pts, predicate="dwithin", distance=17); idx = np.concatenate([np.arange(len(e.s)) for e in E]); pairs = 0
    for q, j in zip(a, b):
        e, f = E[own[q]], E[j]; i = idx[q]
        if e is f or e.rail != f.rail or e.foot != f.foot: continue
        d = f.line.distance(pts[q]); s = f.line.project(pts[q]); same = set(e.ends) & set(f.ends)
        # Where two roads part or join they overlap for a while. Different layers may only do so close to the junction.
        touch = bool(same) and d < (e.w + f.w) / 2 - (1.2 if min(e.portal[i], f.portal.min()) < 200 else -0.3) and (e.layer == f.layer or min(math.dist(P[q], v) for v in same) < 22)
        twin = not same and e.rank >= 6 and e.layer == f.layer and e.t.get("highway") == f.t.get("highway") and e.bridge == f.bridge and 0.5 < s < f.length - 0.5 and d < 16
        if touch or twin: row([(e.ids[i], 1.0)] + lerp(f, s, -1.0), 0, 0.5 if touch else 0.02); pairs += 1
    def drawn_across(e, s, f, r):
        """Maps let a ramp start on the far carriageway or cross another right at its foot: no road can climb that fast."""
        for k, d in ((0, s), (1, e.length - s)):
            if d < 45 and (e.next[k] is None or f.ends[0] == e.ends[k] or f.ends[1] == e.ends[k]) and any(g is not e and g.layer == f.layer and g.rank >= 5 for g, _, _ in at.get(e.ends[k], [])): return True
            if d < 14 and any(q and q[0].bridge for q in f.next) and min(r, f.length - r) < 30: return True
        return False
    clear = 0; solve.clear = []
    for e, s, f, r, _ in cross:
        up, lo = ((e, s), (f, r)) if (e.layer, e.bridge) > (f.layer, f.bridge) else ((f, r), (e, s))
        if up[0].layer == lo[0].layer or e.mountain or f.mountain or drawn_across(e, s, f, r) or id(f) in known and drawn_across(f, r, e, s): continue
        need = lo[0].room + up[0].deep + 0.2; c, b = [], need
        if up[0].foot and lo[0].rank < 5: need -= 0.4
        for (g, q), k in ((up, 1.0), (lo, -1.0)):
            if id(g) in known: c += lerp(g, q, k)
            else: b -= k * ground(g, q)
        if c: H.append((c, b, 6)); clear += 1; solve.clear.append((up, lo, need))
    m = len(H); csr = lambda R, w: sp.csr_matrix((np.array([v * w[i] for i, r in enumerate(R) for _, v in r]), (np.array([i for i, r in enumerate(R) for _ in r]), np.array([j for r in R for j, _ in r]))), shape=(len(R), n))
    M = csr(A, S); rhs = np.array(B) * np.array(S); hw = np.array([h[2] for h in H], "f8"); Hm = csr([h[0] for h in H], np.ones(m)); hb = np.array([h[1] for h in H]); on = np.zeros(m, bool); G0, r0 = (M.T @ M).tocsc(), M.T @ rhs
    for it in range(40):
        D = sp.diags(np.where(on, hw * hw, 0)); h = spsolve((G0 + Hm.T @ D @ Hm).tocsc(), r0 + Hm.T @ (D @ hb)); short = hb - Hm @ h; new = short > np.where(on, -1e-6, 2e-3)
        change = int((new != on).sum()); on = new
        if change <= m // 5000: break
    for e in E: e.h = h[e.ids]
    s_ = np.where(on, short, 0); lift = sorted(((abs(float(e.h[-k] - e.g[-k])), e.way, round(e.ends[k][0]), round(e.ends[k][1])) for e in E for k in (0, 1) if e.anchor[k] and not e.bridge), reverse=True); solve.lift = lift
    solve.worst = [(float(s_[i]), H[i]) for i in np.argsort(-s_)[:40]]
    if not quiet: log(f"levels: {n} stations, {len(E)} edges, {clear} crossings, {pairs} neighbours, {it + 1} rounds, {int(on.sum())} active conditions, {change} changing, shortfalls over 0.3: {int((s_ > 0.3).sum())}, worst {s_.max():.2f}")
    return at


def boardwalks(E):
    """Walks of boards over wet ground and dunes are no bridges: they lie half a metre above the highest ground within a few steps."""
    for e in E:
        if e.t.get("bridge") == "boardwalk":
            n = max(1, int(round(6 / float(np.diff(e.s).mean())))); e.h = np.maximum(ndi.gaussian_filter1d(ndi.maximum_filter1d(e.g, 2 * n + 1, mode="nearest"), n, mode="nearest"), e.g) + 0.45


def main():
    T = Terrain(); E, X = network(); log(len(E), "edges,", len(X), "crossings"); solve(E, X, T); boardwalks(E)
    log('raised where the network ends:', sum(q[0] > .4 for q in solve.lift), solve.lift[:8]); pickle.dump((E, X, solve.clear), open(f"{C.WORK}/roads3d.pkl", "wb"), protocol=4)


if __name__ == "__main__":
    import structures; structures.main()                                                           # so that the pickled classes carry the module's name
