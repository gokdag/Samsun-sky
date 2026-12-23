"""Meshes of the solved roads (structures.py): decks, piers, embankments, walls, cuttings and tunnel tubes.

Every road is a ribbon with its own half width to the left and right at each station (e.hl, e.hr).  Carriageways that
the map draws closer together than they are wide share the space: each ends at the middle line, where a barrier stands.
"""
import math, os, pickle, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import shapely
from shapely.geometry import LineString, Point
import config as C, imagery as I, mesh, own
from mesh import Mesh, nrm, write
from structures import Terrain, log, ways, width

CONC, DARK, PALE, RAILC, LINER = (158, 156, 149), (112, 111, 107), (184, 182, 175), (150, 156, 160), (196, 192, 180)
STEEL, LAMPC = (165, 170, 173), (255, 214, 160)
WALK = 0.9                                                                      # raised kerb along tunnel and cutting walls
UP = np.array([0, 1.0, 0])
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, "f8") - a) / (b - a), 0, 1))


def v3(p, y):
    return np.stack([p[:, 0], np.broadcast_to(np.asarray(y, "f8"), (len(p),)), p[:, 1]], 1)


def runs(m):
    """[start, end) of the True stretches of a mask."""
    d = np.diff(np.concatenate([[0], np.asarray(m, "i1"), [0]])); return list(zip(np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]))


class Satellite:
    """Colour of the 2026 image, coded like the roofs in buildings.py, for grass that matches its surroundings."""

    def __init__(s): s.a = np.load(f"{C.WORK}/color10.npy", mmap_mode="r")

    def __call__(s, p):
        c, r = np.clip(((p[:, 0] + C.ORIGIN_E - I.WEST) / 10).astype(int), 0, I.W - 1), np.clip(((I.NORTH - (C.ORIGIN_N - p[:, 1])) / 10).astype(int), 0, I.H - 1)
        return np.clip(np.sqrt(np.clip(np.stack([np.asarray(s.a[a, b], "f8") for a, b in zip(r, c)]) / 40000 / 0.5, 0, 1)) * 255, 0, 255)


def edge(e, side, o, i=slice(None)):
    """Points o metres outside the left (-1) or right (1) edge of the carriageway."""
    return e.p[i] + e.right[i] * side * ((e.hl if side < 0 else e.hr)[i] + o)[:, None]


def neighbours(E):
    """Parallel roads at the same level: half the distance to the nearest one on either side, and its level there."""
    R = [e for e in E if not e.foot]; tree = shapely.STRtree([e.line for e in R]); pts = shapely.points(np.concatenate([e.p for e in R])); own = np.repeat(np.arange(len(R)), [len(e.s) for e in R]); idx = np.concatenate([np.arange(len(e.s)) for e in R])
    wide = lambda e: 5.0 if e.rail else e.w
    for e in E: e.mid = np.full((2, len(e.s)), 99.0); e.cap = np.full((2, len(e.s)), 99.0); e.lev = np.zeros((2, len(e.s))); e.who = [[None] * len(e.s) for _ in range(2)]
    a, b = tree.query(pts, predicate="dwithin", distance=24); lines = np.array([e.line for e in R]); ok = own[a] != b; a, b = a[ok], b[ok]; d, s = shapely.distance(pts[a], lines[b]), shapely.line_locate_point(lines[b], pts[a])
    for q, j, d, s in zip(a, b, d, s):
        e, f, i = R[own[q]], R[j], idx[q]
        if d < 0.5: continue                                                                       # the same road, a piece further
        t = np.array([np.interp(s, f.s, f.tan[:, 0]), np.interp(s, f.s, f.tan[:, 1])]); t /= np.hypot(*t); g = np.array([np.interp(s, f.s, f.p[:, 0]), np.interp(s, f.s, f.p[:, 1])]) - e.p[i]
        if abs(t @ e.tan[i]) < 0.965 or abs(g @ t) > 0.6: continue
        h = float(np.interp(s, f.s, f.h)); k = int(g @ e.right[i] > 0)
        if abs(h - e.h[i]) > (1.6 if e.tunnel and f.tunnel else 0.9):                              # side by side at different heights: each keeps to its own half of the room
            if abs(h - e.h[i]) < 7 and 3.0 < d < (wide(e) + wide(f)) / 2 + 1.0: e.cap[k, i] = min(e.cap[k, i], d * wide(e) / (wide(e) + wide(f)) - .5)
            continue
        if e.rail != f.rail or not e.rail and (e.link != f.link or abs(e.rank - f.rank) > 1): continue
        if d / 2 < e.mid[k, i]: e.mid[k, i] = d / 2; e.lev[k, i] = h; e.who[k][i] = f


def prepare(E, T):
    """Everything per station that the meshes need."""
    for e in E:
        h = e.t.get("highway", ""); e.link = h.endswith("_link"); one = e.t.get("oneway") == "yes" or e.link or h in ("trunk", "motorway"); e.two = not one; e.big = e.rank >= 6 and not e.foot
        e.lanes = 0 if e.rail or e.foot or e.rank < 5 else (1 if e.w < 6.6 else 2 if e.w < 10.2 else 3 if e.w < 13 else 4) if one else (2 if e.w < 10.2 else 4)
    neighbours(E)
    for e in E:
        n = len(e.s); half = 2.5 if e.rail else e.w / 2; ds = np.abs(e.s[:, None] - e.s[None]); W = np.exp(-0.5 * (ds / 7.0) ** 2); W /= W.sum(1, keepdims=True); lim = []
        for k in (0, 1):
            v = np.clip(np.minimum(e.mid[k] - (0.0 if e.rail else 0.3), e.cap[k]), 1.0, half); v = np.array([v[ds[i] < 12].min() for i in range(n)]); lim.append(np.minimum(W @ v, np.clip(np.minimum(e.mid[k] - 0.05, e.cap[k] + .2), 0.9, half)))
        e.hl, e.hr = lim
    for e in E:                                                                                    # pieces of one road meet with equal widths
        for k in (0, 1):
            if not e.next[k] or id(e) > id(e.next[k][0]): continue
            f, l = e.next[k]; i, j = -k, -l; same = k != l
            for a, b in ((e.hl, f.hl if same else f.hr), (e.hr, f.hr if same else f.hl)):
                t = (a[i] + b[j]) / 2; da, db = t - a[i], t - b[j]; a += da * np.clip(1 - np.abs(e.s - e.s[i]) / 14, 0, 1); b += db * np.clip(1 - np.abs(f.s - f.s[j]) / 14, 0, 1)
    for e in E:
        e.gl, e.gr = T(*edge(e, -1, 0).T), T(*edge(e, 1, 0).T); top = np.maximum(np.maximum(e.gl, e.gr), e.g); cover = e.g - e.h
        e.tube = np.zeros(len(e.s), bool) if not e.tunnel or e.foot else np.ones(len(e.s), bool) if not e.mountain else cover > 1.5
        e.sunk = ~e.tube & (e.portal < 325) & (np.minimum(e.g, np.maximum(e.gl, e.gr)) - e.h > 0.3) & (not e.bridge)
        u = e.h - e.g; fixed = e.tube | e.sunk; k = np.where(fixed, 1.0, smooth(0.08, 0.6, u)); y = np.where(fixed, e.h, np.maximum(e.h, np.where(e.bridge, top + 0.05, e.h))) + 0.004 * e.rank
        e.y, e.yl, e.yr, e.up = y, e.gl + 0.05 + (y - e.gl - 0.05) * k, e.gr + 0.05 + (y - e.gr - 0.05) * k, u
        e.wk = [np.full(len(e.s), WALK) for _ in (0, 1)]; room = np.where(fixed, WALK + 0.35, 0.5); e.tw = [e.mid[k] < (e.hl, e.hr)[k] + room for k in (0, 1)]                 # shares its deck, cutting or tunnel with the neighbour
        e.med = [~e.tw[k] & (e.mid[k] - (e.hl, e.hr)[k] < 5.5) for k in (0, 1)]                                           # a strip of green lies between
        e.first = [np.array([f is not None and (e.way, e.ends) < (f.way, f.ends) for f in e.who[k]]) for k in (0, 1)]
    # sides that run into another road at the same level carry no barrier and no edge line
    P = np.concatenate([np.concatenate([edge(e, -1, 0.35), edge(e, 1, 0.35)]) for e in E]); own = np.repeat(np.arange(len(E)), [2 * len(e.s) for e in E]); Y = np.concatenate([np.concatenate([e.y, e.y]) for e in E]); far = np.concatenate([np.concatenate(e.tw) for e in E])
    pts, lines = shapely.points(P), np.array([e.line for e in E]); tree = shapely.STRtree(lines); a, b = tree.query(pts, predicate="dwithin", distance=12); ok = (own[a] != b) & ~far[a]; a, b = a[ok], b[ok]
    d, s = shapely.distance(pts[a], lines[b]), shapely.line_locate_point(lines[b], pts[a]); hw = np.array([2.5 if e.rail else e.w / 2 for e in E]); near = d < hw[b] + 0.1; a, b, s = a[near], b[near], s[near]; hit = np.zeros(len(P), bool); o = np.argsort(b, kind="stable")
    for j, q in zip(*(lambda u, i: (u, np.split(o, i[1:])))(*np.unique(b[o], return_index=True))): hit[a[q]] |= np.abs(np.interp(s[q], E[j].s, E[j].y) - Y[a[q]]) < 1.1
    # a street beside a cutting takes some of the room of its kerb
    for e in E:
        if not e.sunk.any(): continue
        for k, side in ((0, -1), (1, 1)):
            p = shapely.points(edge(e, side, 0)); q, j = tree.query(p, predicate="dwithin", distance=6.5)
            for q, j in zip(q, j):
                f = E[j]
                if f is e or f.foot or not e.sunk[q]: continue
                s = f.line.project(p[q])
                if float(np.interp(s, f.s, f.y)) - e.y[q] > 1.1: e.wk[k][q] = min(e.wk[k][q], max(.12, f.line.distance(p[q]) - (2.5 if f.rail else f.w / 2) - .3))
    k = 0
    for e in E: m = len(e.s); e.join = [hit[k:k + m], hit[k + m:k + 2 * m]]; k += 2 * m


def obstacles():
    """Buildings and roads that leave no room for a grass slope."""
    fp = pickle.load(open(f"{C.WORK}/footprints.pkl", "rb")); xy, st = fp["xy"], fp["start"]; xy = np.stack([xy[:, 0] - C.ORIGIN_E, C.ORIGIN_N - xy[:, 1]], 1)
    return shapely.STRtree(shapely.polygons(shapely.linearrings(xy, indices=np.repeat(np.arange(len(st) - 1), np.diff(st)))))


seg_ = lambda v: v[:-1] & v[1:]                                                 # quads whose both ends have it
free = lambda e, k, i: ~(seg_(e.join[k][i]) | seg_(e.tw[k][i]))                # quads that need an edge of their own


def road(m, e, a, b, sky=None):
    """The surface between stations a and b (inclusive)."""
    i = np.arange(a, b + 1); L, R = v3(edge(e, -1, 0, i), e.yl[i]), v3(edge(e, 1, 0, i), e.yr[i]); low = (e.up[i] < 1.2) & ~e.tube[i] & ~e.sunk[i]; q = seg_(low); half = (e.hl[i] + e.hr[i]) / 2
    for keep, hug in ((q, True), (~q, False)):
        if not keep.any(): continue
        if e.rail: m.strip(L, R, "RAIL", UP, -e.hl[i], e.hr[i], e.s[i], (120, 112, 104), keep, hug=hug, sky=sky)
        elif e.foot or e.t.get("highway") == "track": m.strip(L, R, "WOOD" if wooden(e) else "CONCRETE", UP, -half, half, e.s[i], (150, 118, 86) if wooden(e) else CONC, keep, hug=hug, sky=sky)
        else:
            g = e.lanes + 8 * ~e.join[0][i] + 16 * ~e.join[1][i] + 32 * e.two + 64 * (e.lit and e.big) if e.lanes else np.zeros(len(i))
            m.strip(L, R, "ROAD", UP, -half, half, e.s[i], np.stack([half * 10, g, np.full(len(i), 93 if e.rank >= 6 else 122)], 1), keep, hug=hug, sky=sky)
    for k, side in ((0, -1), (1, 1)):                                                               # between two carriageways that share a deck
        t = seg_(e.tw[k][i])
        if not t.any() or e.rail or e.tube[i].all(): continue
        o = np.maximum(e.mid[k][i] - (e.hl, e.hr)[k][i], 0.02); ym = (e.y[i] + e.lev[k][i]) / 2; y0 = (e.yl, e.yr)[k][i]; r = e.right[i] * side; O = np.stack([r[:, 0], np.zeros(len(i)), r[:, 1]], 1); B = lambda d, h: v3(e.p[i] + r * (e.mid[k][i] + d)[:, None], ym + h)
        m.strip(v3(edge(e, side, 0, i), y0), B(0, 0), "CONCRETE", UP, 0, o, e.s[i], CONC, t, hug=False)
        lead = t & seg_(e.first[k][i]) & ((np.abs(e.up[i][:-1]) > .8) | e.bridge)
        if lead.any() and e.big: m.strip(B(-.3, -.2), B(-.09, .84), "CONCRETE", -O + .25 * UP, 0, .85, e.s[i], CONC, lead); m.strip(B(.3, -.2), B(.09, .84), "CONCRETE", O + .25 * UP, 0, .85, e.s[i], CONC, lead); m.strip(B(-.09, .84), B(.09, .84), "CONCRETE", UP, 0, .2, e.s[i], PALE, lead)


wooden = lambda e: e.t.get("surface") == "wood" or e.t.get("bridge") == "boardwalk"
outward = lambda e, side, i: np.stack([e.right[i][:, 0] * side, np.zeros(len(e.right[i])), e.right[i][:, 1] * side], 1)


def parapet(m, e, i, side, keep, drop=0.0):
    """Concrete barrier with a rail on top, along main roads."""
    y, O = e.y[i], outward(e, side, i); q = lambda o, h: v3(edge(e, side, o, i), y + h)
    m.strip(q(0, 0), q(0.14, 0.84), "CONCRETE", -O + 0.25 * UP, 0, 0.85, e.s[i], CONC, keep); m.strip(q(0.14, 0.84), q(0.38, 0.84), "CONCRETE", UP, 0, 0.24, e.s[i], PALE, keep); m.strip(q(0.38, 0.84), q(0.38, -drop), "CONCRETE", O, 0, 0.84 + drop, e.s[i], CONC, keep)
    m.strip(q(0.24, 1.08), q(0.24, 1.18), "STEEL", O, 0, 0.1, e.s[i], RAILC, keep, fine=True); m.strip(q(0.20, 1.08), q(0.20, 1.18), "STEEL", -O, 0, 0.1, e.s[i], RAILC, keep, fine=True); m.strip(q(0.20, 1.18), q(0.24, 1.18), "STEEL", UP, 0, 0.1, e.s[i], RAILC, keep, fine=True)


def railing(m, e, i, side, keep, o=0.12, base=0.0, col=RAILC):
    """Posts and pipes, drawn by the shader on a thin upright band."""
    O = outward(e, side, i); q = lambda t: v3(edge(e, side, o, i), e.y[i] + base + t)
    for s in (1, -1): m.strip(q(0), q(1), "FENCE", O * s, 0, 1, e.s[i], col, keep)


def guard(m, e, i, side, keep):
    """Steel guard rail on posts beside an embankment."""
    O = outward(e, side, i); q = lambda o, t: v3(edge(e, side, o, i), e.y[i] + t)
    for s, o in ((-1, 0.30), (1, 0.36)): m.strip(q(o, 0.44), q(o, 0.76), "STEEL", O * s, 0, 0.32, e.s[i], (150, 154, 157), keep, fine=True)
    p = edge(e, side, 0.4, i)
    for j in np.nonzero(keep)[0]: x, z = p[j]; m.box(x - .05, x + .05, e.y[i[j]] - .3, e.y[i[j]] + .7, z - .05, z + .05, "STEEL", (130, 134, 137), skip="du", fine=True)


def lamp(m, x, y, z, right, h=9.5, arm=2.2, twin=False):
    """Street light: `right` is the unit vector towards the road."""
    R = np.array([right[0], 0, right[1]]); b = np.array([x, y, z]); m.tube([b, b + UP * h * .5, b + UP * h], [.11, .085, .06], "STEEL", STEEL, 6, False)
    for s in ((1, -1) if twin else (1,)):
        q = b + UP * (h + .35) + R * s * arm; m.tube([b + UP * h, b + UP * (h + .3) + R * s * arm * .45, q], .045, "STEEL", STEEL, 5, False, fine=True)
        t = np.array([-R[2], 0, R[0]]); c = [q + R * s * a * .38 + t * w * .16 for a, w in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; m.face(c, "LAMP", (0, -1, 0), LAMPC); m.face([v + UP * .09 for v in c], "STEEL", (0, 1, 0), (120, 124, 128), fine=True)


def deck(m, e, T, cross):
    """A bridge: surface, edges, girders and what carries them."""
    n = len(e.s); i = np.arange(n); road(m, e, 0, n - 1); y, d = e.y, e.deep; brook = e.length < 16 and e.up.max() < 2.2; lip = 0.38 if e.big else 0.22; slab = 0.34 if not e.foot else 0.22; ins = 0.55 if not e.foot else 0.05
    wood = wooden(e); edge_, pale, side_ = ("WOOD", (150, 116, 82), (104, 78, 56)) if wood else ("CONCRETE", PALE, CONC); depth = d if not brook else max(d, 1.0); plain = e.foot or brook or e.length < 14 or not e.big and e.length < 30; q = lambda side, o, h: v3(edge(e, side, o), y + h)
    out = [np.where(e.tw[k], np.maximum(e.mid[k] - (e.hl, e.hr)[k], 0), lip) for k in (0, 1)]                 # how far the slab reaches beyond the carriageway
    Q = lambda k, h, back=0.0: v3(e.p + e.right * (-1, 1)[k] * ((e.hl, e.hr)[k] + out[k] - back)[:, None], y + h)
    for k, side in ((0, -1), (1, 1)):
        f, O = free(e, k, i), outward(e, side, i)
        if e.big: parapet(m, e, i, side, f, slab)
        else:
            up = 0.0 if e.foot else 0.16; m.strip(q(side, 0, 0), q(side, lip, up), edge_, UP, 0, lip, e.s, pale, f); m.strip(q(side, lip, up), q(side, lip, -slab), edge_, O, 0, slab, e.s, side_, f); railing(m, e, i, side, f, base=up, col=(140, 108, 76) if wood else RAILC)
        m.strip(q(side, lip, -slab), q(side, -ins, -slab), "CONCRETE", -UP, 0, 1, e.s, DARK, f); m.strip(q(side, -ins, -slab), q(side, -ins, -depth), "WOOD" if wood else "STEEL" if e.foot else "CONCRETE", O, 0, depth, e.s, side_ if wood else (120, 132, 140) if e.foot else CONC, f)
        m.strip(Q(k, -slab), q(side, -ins, -slab), "CONCRETE", -UP, 0, 1, e.s, DARK, ~f)
    lo, hi = -(e.hl - ins), e.hr - ins; at_ = lambda t, h: v3(e.p + e.right * (lo + (hi - lo) * t)[:, None], y + h); W = float(np.median(hi - lo))
    if plain: m.strip(at_(0, -d), at_(1, -d), "SOFFIT", -UP, lo, hi, e.s, DARK)
    else:                                                                                          # prestressed girders side by side, open between them
        m.strip(at_(0, -slab), at_(1, -slab), "CONCRETE", -UP, lo, hi, e.s, DARK); k = max(2, int(round(W / 2.3)) + 1); g = .7 / W; O = outward(e, 1, i)
        for j in range(k):
            t0 = (1 - g) * j / (k - 1); far = 0 < j < k - 1; m.strip(at_(t0, -d), at_(t0 + g, -d), "CONCRETE", -UP, 0, .7, e.s, CONC, fine=far)
            if j > 0: m.strip(at_(t0, -slab - .12), at_(t0, -d), "CONCRETE", -O, 0, d, e.s, CONC, fine=far)
            if j < k - 1: m.strip(at_(t0 + g, -slab - .12), at_(t0 + g, -d), "CONCRETE", O, 0, d, e.s, CONC, fine=far)
    # supports: every 28 m or so, but not on the roads below
    bad = [(s - r, s + r) for s, r in cross]; L = e.length; ends = [e.next[k] is not None and e.next[k][0].bridge for k in (0, 1)]; k = max(1, int(round(L / own.SPANS.get(e.way, 28 if not e.foot else 5 if wood else 20)))); put = []
    for j, s in enumerate([L * j / k for j in range(k + 1)]):
        if j == 0 and (not ends[0] or e.next[0][0].length >= 8 and id(e.next[0][0]) < id(e)) or j == k and (not ends[1] or e.next[1][0].length >= 8 and id(e.next[1][0]) < id(e)) or j in (0, k) and L < 8: continue
        for t in sorted(np.arange(-14, 14.1, 1.0), key=abs):
            if 0 <= s + t <= L and not any(a < s + t < b for a, b in bad): put.append(s + t); break
    at = lambda s, v: float(np.interp(s, e.s, v))
    for s in put:
        t = nrm([at(s, e.tan[:, 0]), at(s, e.tan[:, 1])]); r = np.array([-t[1], t[0]]); hl, hr = at(s, e.hl), at(s, e.hr); x, z = np.array([at(s, e.p[:, 0]), at(s, e.p[:, 1])]) + r * (hr - hl) / 2; head = math.degrees(math.atan2(t[0], -t[1])); base = float(T(x, z)); top = at(s, y) - d; H = top - base; half = (hl + hr) / 2
        if H < 0.8: continue
        p = Mesh(); w = half + (.1 if not e.foot else -.1); cap = .95 if e.big else .7 if not e.foot else .3
        if wood: [p.cyl(o, 0, .11, -1.2, H, "WOOD", side_, 8, cap=False) for o in (-w, w)]
        elif e.foot: p.cyl(0, 0, .26, -1.2, H - cap, "CONCRETE", CONC, 10); p.box(-w, w, H - cap, H, -.3, .3, "CONCRETE", CONC)
        elif H > 17 or e.rail and e.t.get("railway") == "rail": p.prism(shapely.box(-min(w * .62, 2.6), -.95, min(w * .62, 2.6), .95).buffer(.25), -1.5, H - cap, "CONCRETE", CONC, top=False)
        else:
            c = (.52 if e.big else .4) + .15 * float(smooth(9, 16, H)); nc = 1 if w < 3.4 else 2 if w < 6.4 else 3
            for o in np.linspace(-w * (.62 if nc == 2 else .72), w * (.62 if nc == 2 else .72), nc) if nc > 1 else [0]: p.cyl(o, 0, c, -1.5, H - cap, "CONCRETE", CONC, 14)
        if not e.foot: p.prism(shapely.box(-w * .96, -.7, w * .96, .7), H - cap, H, "CONCRETE", CONC, top=False, bottom=True)
        p.solid(0, 0, max(w * .8, .6), .8, -1, H); m.put(p, x, base, z, head)
        if e.big: a, b = (np.array([x, z]) + r * o for o in (-half, half)); ya = at(s, y) + .012; m.face([(v[0] + t[0] * o, ya, v[1] + t[1] * o) for v, o in ((a, -.05), (b, -.05), (b, .05), (a, .05))], "STEEL", UP, (60, 60, 62), fine=True)
    for k_, j in ((0, 0), (1, n - 1)):                                                              # abutments
        if ends[k_] or wood: continue
        o = e.tan[j] * (1 if k_ == 0 else -1); c = e.p[j] + o * .02; r = e.right[j] / np.hypot(*e.right[j]); wl, wr = e.hl[j] + out[0][j], e.hr[j] + out[1][j]; gl, gr = e.gl[j] - 1.2, e.gr[j] - 1.2; yt = y[j] - .02
        for s, sg in ((0.0, -1), (1.1, 1)): f = c + o * s; t = yt - (slab if sg > 0 else 0); m.face([(f[0] - r[0] * wl, gl, f[1] - r[1] * wl), (f[0] + r[0] * wr, gr, f[1] + r[1] * wr), (f[0] + r[0] * wr, t, f[1] + r[1] * wr), (f[0] - r[0] * wl, t, f[1] - r[1] * wl)], "CONCRETE", (o[0] * sg, 0, o[1] * sg), CONC)
        for sg, w in ((-1, wl), (1, wr)): a = c + r * w * sg; b = a + o * 1.1; g = min(gl, gr); m.face([(a[0], g, a[1]), (b[0], g, b[1]), (b[0], yt - slab, b[1]), (a[0], yt - slab, a[1])], "CONCRETE", (r[0] * sg, 0, r[1] * sg), CONC)
    if e.lit and e.big and not e.rail and L > 40:
        for s in np.arange(18, L, 36.0):
            for k, side in ((1, 1), (0, -1)):
                j = int(np.argmin(abs(e.s - s)))
                if e.join[k][j] or e.tw[k][j] or side < 0 and not e.two and not e.join[1][j]: continue
                b = edge(e, side, .26); t = nrm([at(s, e.tan[:, 0]), at(s, e.tan[:, 1])]); lamp(m, at(s, b[:, 0]), at(s, y) + .8, at(s, b[:, 1]), (t[1] * side, -t[0] * side))
    if e.t.get("railway") == "tram" and L > 40:                                                      # contact line
        for s in np.arange(10, L, 32.0):
            j = int(np.argmin(abs(e.s - s))); k = 1 if not (e.tw[1][j] or e.join[1][j]) else 0; b = v3(edge(e, (-1, 1)[k], .1), y)[j]; c = v3(e.p, y)[j]; m.tube([b, b + UP * 6.6], [.13, .09], "STEEL", (140, 146, 150), 6, False); m.tube([b + UP * 6.2, c + UP * 6.0], .035, "STEEL", (140, 146, 150), 4, False, fine=True)
        for h in (5.5, 6.4): m.tube(v3(e.p, y + h), .018, "STEEL", (70, 60, 50), 3, False, fine=True)
    solids(m, e, 0, n - 1, [x + (.3 if e.big else .1) for x in (e.hl + out[0], e.hr + out[1])], bottom=lambda j: y[j] - d)


def solids(m, e, a, b, W, bottom=None, top=lambda y: y, kind="box", ceil=0.0, side=0.0):
    """Collision for stations a..b: straight pieces up to about 25 m long. W: half widths left and right."""
    j = a; c = e.p + e.right * ((W[1] - W[0]) / 2)[:, None]; w = (W[0] + W[1]) / 2
    while j < b:
        k = j + 1
        while k < b and e.s[k + 1] - e.s[j] < 25 and np.dot(e.tan[k + 1], e.tan[j]) > .998 and abs(w[k + 1] - w[j]) < .5 and abs((e.y[k + 1] - e.y[j]) / (e.s[k + 1] - e.s[j]) - (e.y[j + 1] - e.y[j]) / (e.s[j + 1] - e.s[j])) < .012: k += 1
        p, q = c[j], c[k]; d = q - p; L = max(float(np.hypot(*d)), 1e-3); x = (p + q) / 2; ym = (e.y[j] + e.y[k]) / 2; sl = (e.y[k] - e.y[j]) / L; wm = float(w[j:k + 1].max())
        if kind == "box": m.solid(x[0], x[1], L / 2 + .15, wm, float(bottom(j) + bottom(k)) / 2, float(top(ym)), d[0] / L, d[1] / L, sl)
        else: m.zones.append((x[0], x[1], L / 2 + .3, d[0] / L, d[1] / L, wm, ym, sl, ceil, float(top(ym)), dict(cut=1, tube=2, mound=3)[kind], side))
        j = k


def wall_solids(m, p, lo, hi, keep, step=4):
    """Boxes along a wall that stands on points p (n, 2)."""
    for j0, j1 in runs(keep):
        k = j0
        while k < j1:
            l = k + 1
            while l < min(k + step, j1):                                                              # straight pieces that keep to the curve
                d = p[l + 1] - p[k]; q = p[k + 1:l + 1] - p[k]
                if np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]).max() > .15 * np.hypot(*d): break
                l += 1
            d = p[l] - p[k]; L = max(float(np.hypot(*d)), 1e-3); m.solid(*(p[k] + p[l]) / 2, L / 2 + .2, .3, float(min(lo[k], lo[l])), float(max(hi[k], hi[l])), *(d / L)); k = l


def open_road(m, e, a, b, T, sat, block):
    """Ramps on embankments or between walls, and cuttings down to a tunnel, between stations a and b."""
    i = np.arange(a, b + 1); n = len(i); y = e.y[i]; sunk = e.sunk[i] | e.tube[i]; banks = False; road(m, e, a, b, np.where(sunk, 250.0, 255.0))
    for k, side in ((0, -1), (1, 1)):
        r, O = e.right[i] * side, outward(e, side, i); q = lambda o, h: v3(edge(e, side, o, i), h); on = free(e, k, i); mid = seg_(e.med[k][i] & ~sunk); cut = sunk & (T(*edge(e, side, e.wk[k][i], i).T) > y - .1)            # on a slope the road is cut into the hill on one side only
        # embankment ------------------------------------------------------------------------------------------
        fill = np.where(cut, 0, np.maximum(y - T(*edge(e, side, .6, i).T), 0)); high = (fill[:-1] > .12) | (fill[1:] > .12); seg = on & high & ~mid
        if (on & high & mid).any():                                                                 # the strip between two carriageways
            M = v3(e.p[i] + r * e.mid[k][i][:, None], (y + e.lev[k][i]) / 2 - .06); g = T(M[:, 0], M[:, 2]); M[:, 1] = np.maximum(M[:, 1], g + .02); m.strip(q(0, y - .03), M, "GRASS", UP, 0, e.mid[k][i], e.s[i], sat(M[:, [0, 2]] + r * 9), on & high & mid)
        if seg.any():
            run = fill * 1.5; room = np.ones(n, bool)
            for t in (.5, 1.0):
                p = shapely.points(edge(e, side, 1.4, i) + r * (t * np.maximum(run, .6))[:, None]); hit, _ = block[0].query(p); room[hit] = False; hit, z = block[1].query(p, predicate="dwithin", distance=6)
                room[[h for h, c in zip(hit, z) if block[2][c] != e.way and block[1].geometries[c].distance(p[h]) < block[3][c] / 2 + .8]] = False
            wall = ~room & (fill > .5)
            if wall.any():                                                                          # no patchwork of walls and slopes
                for s0, s1 in runs(~wall):
                    if e.s[i[min(s1, n - 1)]] - e.s[i[s0]] < 45 and (s0 > 0 or s1 < n): wall[s0:s1] = fill[s0:s1] > .5
            w = wall[:-1] | wall[1:]; tall = (fill[:-1] > .9) & (fill[1:] > .9); s = seg & ~w; drop = fill + .8
            m.strip(q(0, y), q(.6, y - .04), "EARTH", UP, 0, .6, e.s[i], (150, 140, 122), s); m.strip(q(.38, y), q(.38, y - drop), "PANEL", O, 0, drop, e.s[i], CONC, seg & w)
            if not (e.big and (w & tall).any()): m.strip(q(0, y), q(.38, y), "CONCRETE", UP, 0, .38, e.s[i], PALE, seg & w)
            if s.any():
                banks = True; P0 = edge(e, side, .6, i); best = run.copy()
                for _ in range(5): g1 = T(*(P0 + r * best[:, None]).T); best = np.clip(best + ((y - best / 1.5) - g1) * .9, 0, run * 2.2 + 1)
                toe = P0 + r * (best + .5)[:, None]; g1 = T(*toe.T); A, B = v3(P0, y - .04), v3(toe, np.minimum(g1 - .15, y - .06)); m.strip(A, B, "GRASS", O + UP, 0, best * 1.2 + .5, e.s[i], sat(P0 + r * (best + 7)[:, None]), s)
                for s0, s1 in runs(s):                                                              # the open ends of the bank
                    for j, sg in ((s0, -1), (s1, 1)):
                        if fill[j] > .3: t = e.tan[i[j]] * sg; m.face([A[j], B[j], (A[j][0], B[j][1] - .2, A[j][2])], "CONCRETE", (t[0], 0, t[1]), CONC)
            if (w & tall).any(): (parapet(m, e, i, side, seg & w & tall, .1) if e.big else railing(m, e, i, side, seg & w & tall))
            if (~w & tall & seg).any() and e.rank >= 5: guard(m, e, i, side, seg & tall & ~w)
        # cutting ----------------------------------------------------------------------------------------------
        seg = (cut[:-1] | cut[1:]) & on
        hole = (cut[:-1] | cut[1:]) & seg_(e.join[k][i])
        if hole.any(): m.strip(q(0, y - .02), q(2.6, y - .4), "CONCRETE", UP, 0, 2.6, e.s[i], CONC, hole, sky=250)
        if seg.any():
            wk = e.wk[k][i]; Z = lambda o, h: v3(edge(e, side, 0, i) + r * (wk + o)[:, None], h); gw = T(*(edge(e, side, 0, i) + r * wk[:, None]).T); top = np.maximum(gw, y - .05) + .22; rise = np.clip(gw - y, 0, None)
            m.strip(q(0, y), q(0, y + .14), "CONCRETE", -O, 0, .14, e.s[i], PALE, seg, sky=250); m.strip(q(0, y + .14), Z(0, y + .14), "CONCRETE", UP, 0, wk, e.s[i], CONC, seg, sky=250)
            m.strip(Z(0, y), Z(0, top), "CONCRETE", -O, 0, top - y, e.s[i], CONC, seg, sky=250); m.strip(Z(0, top), Z(.35, top), "CONCRETE", UP, 0, .35, e.s[i], PALE, seg); m.strip(Z(.35, top), Z(.35, top - .9), "CONCRETE", O, 0, .9, e.s[i], CONC, seg)
            if not e.hill:
                for s in (1, -1): m.strip(Z(.18, top), Z(.18, top + 1), "FENCE", O * s, 0, 1, e.s[i], RAILC, seg & (rise[:-1] > 1.2))
            wall_solids(m, Z(.3, 0)[:, [0, 2]], y - 1, top, seg & (rise[:-1] > .8))
    if sunk.any():
        W = [np.where(e.tw[k], np.maximum(e.mid[k], (e.hl, e.hr)[k]) + .02, (e.hl, e.hr)[k] + e.wk[k]) for k in (0, 1)]
        for j0, j1 in runs(sunk[:-1] | sunk[1:]): cover(m, e, i[j0], i[j1], T, W); solids(m, e, i[j0], i[j1], W, kind="cut")
    bare = ~sunk & (e.up[i] > .5)
    for j0, j1 in runs(seg_(bare)):
        W = [np.where(e.med[k], e.mid[k], (e.hl, e.hr)[k] + .6) for k in (0, 1)]; solids(m, e, i[j0], i[j1], W, kind="mound", side=1.5 if banks else 0.0)


def below(tri, v):
    """What remains of triangles where v, given at their corners, is at most 0."""
    out = []
    for p, q in zip(np.asarray(tri), np.asarray(v)):
        c = []
        for i, j in ((0, 1), (1, 2), (2, 0)):
            if q[i] <= 0: c.append(p[i])
            if (q[i] <= 0) != (q[j] <= 0): c.append(p[i] + (p[j] - p[i]) * q[i] / (q[i] - q[j]))
        out += [(c[0], c[k], c[k + 1]) for k in range(1, len(c) - 1)]
    return out


def cover(m, e, a, b, T, W, crown=None):
    """The piece of terrain above a cutting: drawn into the depth buffer only, so that the ground is open there. Over a tube it ends where the ground rises above the roof."""
    s = np.unique(np.concatenate([np.linspace(e.s[j], e.s[j + 1], max(2, int((e.s[j + 1] - e.s[j]) / 3.5) + 2)) for j in range(a, b)])); at = lambda v: np.interp(s, e.s, v); wl, wr = at(W[0]), at(W[1]); f = np.linspace(0, 1, max(4, int((wl + wr).max() / 2.4)) + 1)
    p = np.stack([at(e.p[:, k]) for k in (0, 1)], 1); r = np.stack([at(e.right[:, k]) for k in (0, 1)], 1); y = at(e.y); o = -wl[:, None] + (wl + wr)[:, None] * f[None]; X = p[:, None] + r[:, None] * o[..., None]; Y = T(X[..., 0], X[..., 1]); Q = np.stack([X[..., 0], Y, X[..., 1]], -1); hi = Y - y[:, None]; tri, over = [], []
    for j in range(len(s) - 1):
        for k in range(len(f) - 1):
            h = hi[j:j + 2, k:k + 2]
            if h.max() < -.05: continue
            A, B, D, F_ = Q[j, k], Q[j, k + 1], Q[j + 1, k + 1], Q[j + 1, k]; tri += [(A, B, D), (A, D, F_)]; over += [(h[0, 0], h[0, 1], h[1, 1]), (h[0, 0], h[1, 1], h[1, 0])]
    if tri and crown is not None: tri = below(tri, np.array(over) - crown - .5)                      # half a metre under the top of the roof, see tube()
    if tri:
        t = np.array(tri); n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); f = n[:, 1] < 0; t[f] = t[f][:, [0, 2, 1]]; m.covers.append(t)


def tube(m, e, a, b, T, open_a, open_b, name):
    """Lined tunnel between stations a and b; open_*: a portal stands at that end."""
    i = np.arange(a, b + 1); y, s = e.y[i], e.s[i]; n = len(i); O = outward(e, 1, i)
    walk = [np.where(e.tw[k], .3, WALK) if not e.rail else np.full(len(e.s), .05) for k in (0, 1)]; W = [np.minimum((e.hl, e.hr)[k] + walk[k], np.where(e.tw[k], np.maximum(e.mid[k] - .12, 1.2), 99)) for k in (0, 1)]; half = float(np.median((W[0] + W[1])[i])) / 2
    foot = .14 if not e.rail else -.12
    if not e.hill: prof = [(0, foot), (0, e.room + .3), (1, e.room + .3), (1, foot)]; crown = e.room + .3
    else: v = 2.3 if not e.rail else 3.5; H = min(half * .86, 5.0) if not e.rail else half * .95; prof = [(0, foot)] + [((1 - math.cos(t)) / 2, v + H * math.sin(t)) for t in np.linspace(0, math.pi, 13)] + [(1, foot)]; crown = v + H
    d = np.minimum(s - s[0] + (0 if open_a else e.beyond[0]), s[-1] - s + (0 if open_b else e.beyond[1])); sky = 235 * np.exp(-d / 8.0); road(m, e, a, b, sky)
    q = lambda f, h: v3(e.p[i] + e.right[i] * (-W[0][i] + (W[0] + W[1])[i] * f)[:, None], y + h)
    if not e.rail:
        for k, sd in ((0, -1), (1, 1)): E0 = lambda h: v3(edge(e, sd, 0, i), y + h); m.strip(E0(0), E0(.14), "CONCRETE", -O * sd, 0, .14, s, PALE, sky=sky); m.strip(E0(.14), q(k, .14), "CONCRETE", UP, 0, WALK, s, CONC, sky=sky)
    c = np.array([.5, crown * .45]); u = 0.0
    for (f0, h0), (f1, h1) in zip(prof[:-1], prof[1:]):
        L = math.hypot((f1 - f0) * 2 * half, h1 - h0); inward = (c - np.array([(f0 + f1) / 2, (h0 + h1) / 2])) * (2 * half, 1)
        lo, hi = (u, u + L) if e.hill else (max(h0, 0), max(h1, 0)); m.strip(q(f0, h0), q(f1, h1), "STONE" if e.rail else "LINING", O * inward[0] + UP * inward[1], lo, hi, s, (150, 142, 128) if e.rail else LINER, sky=sky, swap=e.rail); u += L
    if not e.rail:                                                                                     # lamps in two rows below the crown
        P, R, G = e.p[i], e.right[i], e.tan[i]
        for t in np.arange(math.ceil((s[0] + 1 - 6) / 12) * 12 + 6, s[-1] - .8, 12.0):
            at = lambda v: float(np.interp(t, s, v)); p, r, g = (np.array([at(v[:, 0]), at(v[:, 1])]) for v in (P, R, G)); wl, wr, h = at(W[0][i]), at(W[1][i]), at(y) + crown - (.45 if e.hill else .02)
            for f in (.29, .71): c2 = p + r * (-wl + (wl + wr) * f); m.face([(c2[0] + g[0] * A * .75 + r[0] * B * .16, h, c2[1] + g[1] * A * .75 + r[1] * B * .16) for A, B in ((-1, -1), (1, -1), (1, 1), (-1, 1))], "LAMP", (0, -1, 0), (255, 208, 140) if e.hill else (255, 244, 224), sky=0)
    solids(m, e, a, b, [w - .2 for w in W], top=lambda v: v + crown + 1.1 if e.hill else -1e4, kind="tube", ceil=crown - (1.1 if e.hill else .4))
    for k, sd in ((0, -1), (1, 1)):                                                                    # side walls hold the rider inside
        p = e.p[i] + e.right[i] * sd * (W[k][i] + .3)[:, None]; g = T(*p.T); wall_solids(m, p, y - 1, np.maximum(np.minimum(y + crown, g - 2), y + 1.5), np.ones(n - 1, bool), 5)
    for on, j, sg in ((open_a, 0, 1), (open_b, n - 1, -1)):
        if not on: continue
        k = j; tops = lambda k: min(float(T(*(e.p[i[k]] + e.right[i[k]] * o))) for o in (-W[0][i[k]] - 1, 0, W[1][i[k]] + 1)) - y[k]                 # how far the tube sticks out of the ground
        while 0 <= k + sg < n and tops(k) < crown + 1.0: k += sg
        lo, hi = sorted((j, k))
        if hi > lo:
            cover(m, e, i[lo], i[hi], T, [w - .02 for w in W], crown)
            if e.hill:
                z = i[lo:hi + 1]; Y = e.y[z] + crown + 1.0; R = lambda sd: v3(e.p[z] + e.right[z] * sd * (W[(sd + 1) // 2][z] + .9)[:, None], Y); m.strip(R(-1), R(1), "CONCRETE", UP, 0, 2 * half + 1.8, e.s[z], CONC)
                for sd in (-1, 1): p = R(sd); g = np.minimum(T(p[:, 0], p[:, 2]), Y) - 1.5; m.strip(p, np.stack([p[:, 0], g, p[:, 2]], 1), "CONCRETE", outward(e, sd, z), 0, 6, e.s[z], CONC)
        portal(m, e, i[j], -sg, T, prof, [w[i[j]] for w in W], crown, name)


def portal(m, e, j, out, T, prof, W, crown, name):
    """Headwall round the opening, looking along `out` times the road direction."""
    r = e.right[j] / np.hypot(*e.right[j]); c = (W[1] - W[0]) / 2; half = (W[0] + W[1]) / 2; p, t, y = e.p[j] + r * c, e.tan[j] * out, e.y[j]; D = np.array([t[0], 0, t[1]]); A = np.array([r[0], 0, r[1]]); at = lambda o, h, f=0.0: np.array([p[0], y, p[1]]) + A * o + UP * h + D * f
    wing = [.1 if e.tw[k][j] else 2.2 if e.hill else .5 for k in (0, 1)]; O = np.linspace(-half - wing[0], half + wing[1], 25); g = T(*np.stack([p + r * o for o in O]).T) - y; top = np.maximum(crown + 1.7, g + .5) if e.hill else np.maximum(g + .3, crown + .5)
    pr = np.array([((2 * f - 1) * half, h) for f, h in prof]); xs = np.unique(np.concatenate([O, [-half, half, -half - 1e-3, half + 1e-3], pr[1:-1, 0]]))
    lo = np.where(np.abs(xs) > half + 5e-4, np.interp(xs, O, np.minimum(g, 0)) - 1.5, np.interp(xs, pr[1:-1, 0], pr[1:-1, 1])); hi = np.interp(xs, O, top); kind, col = ("STONE", (150, 143, 129)) if e.rail else ("CONCRETE", PALE)
    B, U = np.stack([at(x, h, .35) for x, h in zip(xs, lo)]), np.stack([at(x, h, .35) for x, h in zip(xs, hi)]); m.strip(B, U, kind, D, lo, hi, xs - xs[0], col, np.diff(xs) > 5e-3, swap=True, sky=250); U2 = U - D * 1.0; m.strip(U, U2, "CONCRETE", UP, 0, 1, None, PALE)
    for k in (0, -1): m.face([B[k], U[k], U2[k], B[k] - D * 1.0], kind, A * (-1 if k == 0 else 1), col)
    ring = np.stack([at(o, h) for o, h in pr]); m.strip(ring + D * .35, ring - D * .1, "CONCRETE", at(0, crown * .4) - ring, 0, .45, None, PALE)
    if e.hill and not e.rail:                                                                         # frame of the arch and the name
        c = np.array([0, crown * .3]); q = pr[1:-1]; f = c + (q - c) * (1 + .55 / np.linalg.norm(q - c, axis=1))[:, None]; I_, F1 = np.stack([at(o, h, .5) for o, h in q]), np.stack([at(o, h, .5) for o, h in f]); m.strip(I_, F1, "CONCRETE", D, 0, .55, None, (208, 206, 198)); m.strip(F1, F1 - D * .15, "CONCRETE", F1 - at(0, crown * .3), 0, .15, None, PALE)
        if name: write(m, name, .62, at(0, crown + .72, .36), np.cross(UP, D), UP, "SIGN", (40, 44, 48), .02)


def build(E, T, cross, near=None):
    """One mesh of all structures. cross: conditions of the solver, telling what passes below which deck."""
    m = Mesh(); sat = Satellite(); W = ways(); block = (obstacles(), shapely.STRtree([LineString(p) for _, _, p in W]), np.array([i for i, _, _ in W]), np.array([width(t, i) for i, t, _ in W])); below = {}; at = lambda e, s: np.asarray(e.line.interpolate(s).coords[0])
    for (u, s), (l, r), _ in cross:
        c = abs(float(nrm(at(u, s + 1) - at(u, s - 1)) @ nrm(at(l, r + 1) - at(l, r - 1)))); below.setdefault((u.way, u.ends), []).append((s, (l.w / 2 + 2.2) / max(.35, math.sqrt(max(0, 1 - c * c)))))
    # a road through a hill keeps its section to the very end, also where the map cuts it into pieces
    for e in E: e.hill = e.mountain or e.tunnel and float((e.g - e.h).max()) > 13
    for _ in range(6):
        for e in E:
            if e.portal.min() < 325 and not e.tunnel: e.hill = e.hill or any(q and q[0].hill for q in e.next)
    for e in E: e.lit = len(block[0].query(Point(e.p[len(e.p) // 2]), predicate="dwithin", distance=70)) >= 3
    prepare(E, T); log("widths and sides")
    for e in E:                                                                                        # how much tunnel follows beyond a piece
        e.beyond = [0.0, 0.0]
        for k in (0, 1):
            q = e.next[k]
            while q and q[0].tunnel and e.beyond[k] < 200: e.beyond[k] += q[0].length; q = q[0].next[1 - q[1]]

    def one(m, e):
        n = len(e.s); t = e.tube
        if e.bridge: return deck(m, e, T, below.get((e.way, e.ends), []))
        for a, b in runs(t):
            if b - a < 2: continue
            oa = a > 0 or not (e.next[0] and e.next[0][0].tunnel); ob = b < n or not (e.next[1] and e.next[1][0].tunnel); tube(m, e, a, b - 1, T, oa, ob, e.name.replace("i", "İ").replace("ı", "I").upper() if "nel" in e.name else "")
        act = ~t & ((e.up > .1) | e.sunk); act = act | np.concatenate([act[1:], [False]]) | np.concatenate([[False], act[:-1]])
        for a, b in runs(act & ~t):
            a0, b0 = max(0, a - (a > 0 and t[a - 1])), min(n - 1, b if b < n and t[b] else b - 1)
            if b0 > a0 and np.abs(e.up[a0:b0 + 1]).max() > .3: open_road(m, e, a0, b0, T, sat, block)

    todo = [e for e in E if (near is None or near.intersects(e.line)) and (e.bridge or not e.foot) and e.way not in own.BUILT]
    for r in mesh.shared(one, todo): m.join(r)
    return m


if __name__ == "__main__":
    E, X, cross = pickle.load(open(f"{C.WORK}/roads3d.pkl", "rb")); T = Terrain(); m = build(E, T, cross); log(f"{m.triangles} triangles, {len(m.boxes)} solids, {len(m.zones)} zones, {sum(len(c) for c in m.covers)} cover triangles")
    pickle.dump(m, open(f"{C.WORK}/decks.pkl", "wb"), protocol=4)
