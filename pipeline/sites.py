"""More landmarks: stadium, hotel tower, clock towers, wooden mosque, historic bridges, bird sanctuary, landing pier, cable car.

Same rules as landmarks.py: north up, metres, and every function says where its measures come from.
"""
import pickle

from scipy.interpolate import PchipInterpolator

from parts import *

TAU = 2 * math.pi


def polar(q, smooth=0.0, n=1440):
    """Radius of a star-shaped outline round the origin as a function of the bearing (radians, clockwise from north); smooth in degrees."""
    g = Polygon(q).exterior; p = np.asarray(shapely.segmentize(g, .25).coords)[:-1]; b = np.arctan2(p[:, 0], -p[:, 1]) % TAU; i = np.argsort(b)
    t = np.arange(n) * TAU / n; r = np.interp(t, b[i], np.hypot(*p.T)[i], period=TAU)
    if smooth: k = np.fft.rfft(r); r = np.fft.irfft(k * np.exp(-.5 * (np.arange(len(k)) * math.radians(smooth)) ** 2), n)
    return lambda b: np.interp(np.asarray(b) % TAU, t, r, period=TAU)


def rescale(m, u, v=None):
    """Stretch the pattern of the part added last."""
    q = m.parts[-1]; m.parts[-1] = (*q[:3], q[3] * (u, v or u), *q[4:]); return m


def along(q, step, start=0.0):
    """Points and unit normals (to the right of the way) every `step` metres of a polyline."""
    q = np.asarray(q, "f8"); L = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]); n = max(1, int(round((L[-1] - 2 * start) / step))); s = np.linspace(start, L[-1] - start, n + 1)
    p = np.stack([np.interp(s, L, q[:, i]) for i in (0, 1)], 1); d = np.diff(q, axis=0) / np.diff(L)[:, None]; k = np.clip(np.searchsorted(L, s, "right") - 1, 0, len(d) - 1); return p, np.stack([-d[k, 1], d[k, 0]], 1), s


def drape(m, g, f, kind, col, step=.8, out=(0, 0, 1), **k):
    """An upright convex shape laid on a curved surface: f(u, v) gives the points."""
    u0, v0, u1, v1 = g.bounds; v = np.linspace(v0 + 1e-4, v1 - 1e-4, max(2, int((v1 - v0) / step) + 1)); n = max(2, int((u1 - u0) / step) + 1); s = [g.intersection(LineString([(u0 - 1, y), (u1 + 1, y)])).bounds for y in v]
    R = np.array([f(np.linspace(a[0], a[2], n), np.full(n, y)) for a, y in zip(s, v)]); i, j = np.meshgrid(np.arange(len(v) - 1), np.arange(n - 1), indexing="ij"); o = (i * n + j).ravel()
    return m.add(R.reshape(-1, 3), nrm(out), np.concatenate([np.stack([o, o + 1, o + n], 1), np.stack([o + 1, o + n + 1, o + n], 1)]), kind, None, col, **k)


# Stadium --------------------------------------------------------------------------------------------------------------------
class Bowl:
    """Plan of the stadium, shared by its model and by the match that is played in it (match/bowl.py)."""
    C0 = np.array([38377.5, 1685.5]); Y0, PY = 5.15, 4.62                                                  # ground outside, grass
    ROWS, RISE = (21, 25), (.4, .56); LOW = PY + 1.15; RIBBON = LOW + 21 * .4 + 2.5; HIGH = RIBBON + 1.2    # the two tiers and the band between them

    def __init__(s):
        s.O, s.I, s.PO, s.PI, s.HO = (own.outline(w) - s.C0 for w in (528756919, 624665449, 1255645662, 558363387, 1255635625))
        s.R, s.J = polar(s.O, 2.5), polar(s.I, 2.0); FR = box(-42, -62.5, 42, 62.5).buffer(-12).buffer(12, 6); s.fr = polar(np.asarray(FR.exterior.coords), 1.0)
        # 28 blocks, each an aisle and five rows of seats side by side, evenly spaced along the wall
        t = np.linspace(0, TAU, 2881); q = np.stack([s.R(t) * np.sin(t), -s.R(t) * np.cos(t)], 1); L = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]); f = np.concatenate([(k + np.array([0, .06, .25, .44, .63, .82])) / 28 for k in range(28)] + [[1.0]])
        s.b = np.interp(f * L[-1], L, t); s.front = s.fr(s.b); s.back = s.R(s.b) * .9; s.mid = s.front + (s.back - s.front) * .43


def stadium(W):
    """Samsun 19 Mayıs Stadyumu, 2017, 33 919 seats.  Wall, roof opening, podium and pitch are map outlines.  Heights were measured in a
    photograph of October 2019 whose camera was found from the silhouette of the wall: podium roof 11 m, gallery 4.5 m, shell 35 m, the
    course of the dark band between its red lines, the shield.  The stands inside (two tiers, colours of the seats) are assumed."""
    B = Bowl(); C0, O, I, PO, PI_, HO, R, J, fr, Y0, PY, b = B.C0, B.O, B.I, B.PO, B.PI, B.HO, B.R, B.J, B.fr, B.Y0, B.PY, B.b; m = Mesh()
    SILVER, DARK, RED, WHITE, SEAT, GREY = (196, 198, 200), (52, 57, 64), (158, 26, 32), (224, 224, 220), (176, 30, 36), (150, 148, 143)
    n = len(b); out = np.stack([np.sin(b), 0 * b, -np.cos(b)], 1); X = lambda r, y, c=slice(None): np.stack([r * np.sin(b[c]), np.broadcast_to(y, b[c].shape), -r * np.cos(b[c])], 1); aisle = np.arange(n) % 6 == 0
    # the shell
    form = PchipInterpolator([9.2, 12, 16, 20, 24, 27.5, 30.5, 33, 34.6, 35.4], [.95, .968, .99, 1, .996, .982, .955, .915, .875, .83]); shell = lambda y, d=0.0, c=slice(None): R(b[c]) * form(y) + d
    e = b - math.radians(241); M_ = 23 + 5 * np.cos(2 * e); G_ = 6 * np.abs(np.sin(e)) ** .4; hi, lo = M_ + G_, M_ - G_; h_ = .5
    def band(y0, y1, k, kind, col, d=0.0):
        r = np.array([X(shell(y0 + (y1 - y0) * i / k, d), y0 + (y1 - y0) * i / k)[:-1] for i in range(k + 1)]); m.skin(r, kind, col); rescale(m, .36)
    zero = np.zeros(n); band(zero + 9.2, lo - h_, 4, "LEAD", SILVER); band(lo - h_, lo + h_, 1, "SIGN", RED, .16); band(np.minimum(lo + h_, M_), np.maximum(hi - h_, M_), 5, "STEEL", DARK, .02); band(hi - h_, hi + h_, 1, "SIGN", RED, .16); band(hi + h_, zero + 35.4, 8, "LEAD", SILVER)
    # shield above the south side, without the club's emblem
    sh = Polygon([(-4.65, 14.5), (0, 14.9), (4.65, 14.5), (4.65, 7.2), (3.9, 4.4), (2.3, 2), (0, 0), (-2.3, 2), (-3.9, 4.4), (-4.65, 7.2)])
    for g, d, col in ((sh, .3, WHITE), (sh.buffer(-.45), .36, RED), (sh.buffer(-.45).intersection(box(-9, 11.2, 9, 11.6)), .42, WHITE)):
        def on(u, v, d=d): a = math.radians(177) - u / 113; y = 16.7 + v; r = R(a) * form(y) + d; return np.stack([r * np.sin(a), y, -r * np.cos(a)], 1)
        drape(m, g, on, "SIGN", col, .9, (math.sin(math.radians(177)), .1, 1))
    # roof ring with its trusses, open above the pitch
    top, inner = shell(35.4), J(b); m.strip(X(top, 35.4), X((top + inner) / 2, 34.6), "LEAD", (0, 1, 0), col=WHITE); rescale(m, .3); m.strip(X((top + inner) / 2, 34.6), X(inner, 33.2), "LEAD", (0, 1, 0), col=WHITE); rescale(m, .3)
    m.strip(X(inner, 31.6), X(inner, 33.2), "SIGN", -out, col=(204, 206, 208)); m.strip(X(inner, 31.6), X(R(b) * .9, 33.2), "SIGN", (0, -1, 0), col=(170, 172, 176), sky=170)
    for k in range(0, n - 1, 6):
        s, c = math.sin(b[k]), -math.cos(b[k]); ro, ri = float(R(b[k])) * .9, float(J(b[k])); P = lambda r, y: (r * s, y, r * c); lowc = lambda w: P(ri + (ro - ri) * w, 31.3 - 2.6 * w ** 1.3); upc = lambda w: P(ri + (ro - ri) * w, 31.6 + 1.6 * w)
        m.tube([lowc(w) for w in (0, .35, .7, 1)], .17, "SIGN", (208, 210, 212), 6, ends=False); m.tube([v for i in range(9) for v in (upc(i / 9), lowc((i + .5) / 9))] + [upc(1)], .08, "SIGN", (200, 202, 204), 4, ends=False, fine=True)
        m.tube([P(ro + 1.0, Y0), P(ro + 1.0, 33)], .3, "SIGN", (206, 208, 210), 8, ends=False)
    # two tiers of seats
    ro, ri, mid, y = B.back, B.front, B.mid, B.LOW
    m.strip(X(ri, PY - .2), X(ri, y + .85), "CONCRETE", -out, col=(176, 174, 168)); white = lambda k, tier: tier and (k // 6) % 7 in (3,)
    def tier(r0, r1, y0, rows, rise, which):
        d = (r1 - r0) / rows; seg = np.arange(n - 1); wt = np.array([white(k, which) for k in seg])
        for j in range(rows):
            y = y0 + rise * j; a = r0 + d * j; m.strip(X(a, y), X(a + d, y), "CONCRETE", (0, 1, 0), col=GREY); _ = (j or not which) and m.strip(X(a, y - rise), X(a, y), "CONCRETE", -out, col=(128, 126, 122), fine=True)     # the red band is the first riser of the upper tier
            for sel, col in ((~aisle[:-1] & ~wt, SEAT), (~aisle[:-1] & wt, (214, 214, 210))): m.strip(X(a + d * .55, y), X(a + d * .72, y + .46), "SIGN", -out + (0, .5, 0), col=col, keep=sel)
        return y0 + rise * rows
    y = tier(ri + .3, mid, y, 21, .4, 0); m.strip(X(mid, y), X(mid, y + 2.5), "GLASS", -out, col=(56, 62, 68)); m.strip(X(mid - 2.2, y + 2.5), X(mid - 2.2, y + 3.7), "SIGN", -out, col=RED); m.strip(X(mid - 2.2, y + 2.5), X(mid, y + 2.5), "CONCRETE", (0, -1, 0), col=(140, 138, 134))
    top_ = tier(mid - 2.2, ro - 1.6, y + 3.7, 25, .56, 1); m.strip(X(ro - 1.6, top_), X(ro, top_), "CONCRETE", (0, 1, 0), col=GREY); m.strip(X(ro, top_), X(ro, 33), "SIGN", -out, col=(120, 124, 128))
    # pitch
    pc = PI_[:4].mean(0); u = nrm(PI_[1] - PI_[2] + PI_[0] - PI_[3]); w = np.array([-u[1], u[0]]); hl, hw = 54.4, 33.7; V = lambda a, c, d=0.0: np.stack([pc[0] + np.asarray(a) * u[0] + np.asarray(c) * w[0], np.broadcast_to(PY + d, np.shape(a)), pc[1] + np.asarray(a) * u[1] + np.asarray(c) * w[1]], -1)
    m.cap(Polygon(np.stack([(fr(b) + .1) * np.sin(b), -(fr(b) + .1) * np.cos(b)], 1)[:-1]).difference(Polygon(V([hl, hl, -hl, -hl], [hw, -hw, -hw, hw])[:, [0, 2]])), PY, "GRASS", (78, 112, 58))
    for k in range(18): a0, a1 = -hl + 2 * hl * k / 18, -hl + 2 * hl * (k + 1) / 18; m.face(V([a0, a1, a1, a0], [hw, hw, -hw, -hw]), "GRASS", (0, 1, 0), ((74, 116, 52), (92, 134, 62))[k % 2])
    al, aw = 52.3, 33.0; lines = [box(-al, -aw, al, aw).exterior, LineString([(0, -aw), (0, aw)]), Point(0, 0).buffer(9.15, 16).exterior, Point(0, 0).buffer(.12)]
    for sg in (-1, 1): lines += [LineString([(sg * al, -20.16), (sg * (al - 16.5), -20.16), (sg * (al - 16.5), 20.16), (sg * al, 20.16)]), LineString([(sg * al, -9.16), (sg * (al - 5.5), -9.16), (sg * (al - 5.5), 9.16), (sg * al, 9.16)]), Point(sg * (al - 11), 0).buffer(.12), Point(sg * (al - 11), 0).buffer(9.15, 16).exterior.difference(box(*sorted((sg * al, sg * (al - 16.5)))[:1], -30, *sorted((sg * al, sg * (al - 16.5)))[1:], 30))]
    for g in lines: g = g.buffer(.1, cap_style=3) if g.geom_type != "Polygon" else g; p, i = triangulate(g); m.add(V(p[:, 0], p[:, 1], .025), (0, 1, 0), i, "SIGN", None, (232, 232, 228), fine=True)
    for sg in (-1, 1):
        a = sg * al; m.tube([V(a, -3.66), V(a, -3.66, 2.44), V(a, 3.66, 2.44), V(a, 3.66)], .06, "SIGN", (236, 236, 234), 8, fine=True)
        for c in (-3.66, 3.66): m.tube([V(a, c, 2.44), V(a + sg * 1.0, c, 2.4), V(a + sg * 2.0, c, 0)], .03, "SIGN", (210, 210, 208), 5, fine=True)
        for q_, o_ in (([V(a + sg * 2.0, -3.66), V(a + sg * 2.0, 3.66)], (0, 1.2, 0)), ([V(a, -3.66, .02), V(a + sg * 1.9, -3.66, .02)], (0, 2.3, 0)), ([V(a, 3.66, .02), V(a + sg * 1.9, 3.66, .02)], (0, 2.3, 0))):
            q_ = np.array(q_); [m.strip(q_, q_ + o_, "FENCE", np.cross(q_[1] - q_[0], UP) * s, 10.0, 12.0, None, (226, 226, 224)) for s in (1, -1)]
    # podium: floor, gallery and roof slabs with red edges, white columns
    OP = Polygon(O).buffer(.5); PP = Polygon(PO).buffer(0); H = Polygon(HO); H = H if H.is_valid else H.buffer(0); ring = shapely.simplify(unary_union([OP, PP]).buffer(1.2).buffer(-.6), .15); m.prism(ring.difference(Polygon(np.stack([ri * np.sin(b), -ri * np.cos(b)], 1)[:-1]).buffer(.6)), 3.0, Y0, "PAVING", (166, 161, 153), top="PAVING")
    m.prism(PP.difference(H), 14.6, 15.9, "SIGN", RED, top="CONCRETE", top_col=(208, 208, 204)); m.cap(PP.difference(H), 14.6, "SIGN", (176, 176, 174), up=-1, sky=150); g2 = PP.buffer(-1.4).difference(H.buffer(1)); m.prism(g2, 8.4, 9.3, "SIGN", RED, top="PAVING", top_col=(160, 156, 150)); m.cap(g2, 8.4, "SIGN", (170, 170, 168), up=-1, sky=130)
    for g in getattr(g2, "geoms", [g2]): e_ = np.asarray(g.exterior.coords); free = lambda p: Point(p).distance(Polygon(O)) > 3; [rail(m, [(p[0], 9.3, p[1]), (q[0], 9.3, q[1])], 1.05, (q[1] - p[1], 0, p[0] - q[0])) for p, q in zip(e_[:-1], e_[1:]) if free((p + q) / 2)]
    p, nn, _ = along(np.asarray(PP.exterior.coords), 8.4); c0 = np.array(PP.centroid.coords[0])
    for a, o_ in zip(p, nn):
        if Point(a).distance(Polygon(O)) < 5: continue
        o_ = o_ if not PP.contains(Point(a + o_ * .5)) else -o_; q = a - o_ * 2.4; m.cyl(*q, .34, Y0, 14.6, "SIGN", (222, 222, 218), 10, cap=False, solid=True); q = a - o_ * 3.4; e_ = a - o_ * .4; m.tube([(q[0], 9.3, q[1]), (e_[0], 17.4, e_[1])], .15, "SIGN", (226, 226, 222), 8); m.lamp(a[0] - o_[0] * 1.5, 14.4, a[1] - o_[1] * 1.5, (1, .9, .74), size=1.1)
    rw = R(b) * .9 + .3; m.strip(X(rw, Y0), X(rw, 14.4), "GLASS", out, col=(60, 64, 70)); m.strip(X(rw, 14.4), X(R(b) * .952, 14.4), "SIGN", (0, -1, 0), col=(170, 172, 174), sky=150)
    for k in range(0, n - 1, 3): r = float(R(b[k])) * .945; m.cyl(r * math.sin(b[k]), -r * math.cos(b[k]), .38, Y0, 14.5, "SIGN", (222, 222, 218), 10, cap=False)
    g = np.asarray(g2.geoms[0].exterior.coords if hasattr(g2, "geoms") else g2.exterior.coords); k = max(range(len(g) - 1), key=lambda k: math.dist(g[k], g[k + 1])); a, c = g[k], g[k + 1]
    if g[k][0] > g[k + 1][0]: a, c = c, a
    d = nrm(c - a); at = a + (c - a) * .42; write(m, "SAMSUNSPOR", 1.5, (at[0], 9.75, at[1]), (d[0], 0, d[1]), (0, 1, 0), "SIGN", (232, 232, 228), lift=.12)
    # what stops a rider: walls with the stands behind them, the roof ring, the podium roof
    for k in range(0, n - 1, 3):
        a = (b[k] + b[k + 3]) / 2; s, c = math.sin(a), -math.cos(a); r = float(R(a)); w_ = r * (b[k + 3] - b[k]) / 2 + .6; f_, mi, ba = float(fr(a)), float(np.interp(a, b, mid)), .9 * r
        m.solid(.945 * r * s, .945 * r * c, .055 * r, w_, 14, 34.5, s, c); m.solid(.9 * r * s, .9 * r * c, .4, w_, 4, 15, s, c); ji = float(J(a)); m.solid((ji + ba) / 2 * s, (ji + ba) / 2 * c, (ba - ji) / 2, w_, 31.4, 34.4, s, c)
        m.solid((f_ + mi) / 2 * s, (f_ + mi) / 2 * c, (mi - f_) / 2, w_, 3, PY + 5.4, s, c, 8.4 / (mi - f_)); m.solid((mi - 2 + ba) / 2 * s, (mi - 2 + ba) / 2 * c, (ba - mi + 2) / 2, w_, 3, 23.6, s, c, 14 / (ba - mi + 2))
    m.solid(103, 50, 9.5, 120, 14.6, 15.9); q = nrm([95.8, 35.8]); m.solid(12, 128, 98, 17, 14.6, 15.9, q[0], q[1]); m.solid(103, 50, 9.0, 119, 8.4, 9.3); m.solid(12, 128, 97, 16, 8.4, 9.3, q[0], q[1])
    m.flood(); m.paved.append((shapely.simplify(unary_union([OP, PP]).buffer(7), .5), 7))
    for a in (45, 135, 225, 315): r = float(R(math.radians(a))) * .86; m.lamp(r * math.sin(math.radians(a)), 36, -r * math.cos(math.radians(a)), (1, .05, .02), mode=4, size=1.6)
    W.put(m, C0[0], 0, C0[1])


# Sports hall ------------------------------------------------------------------------------------------------------------------
def hall(W):
    """Sports hall beside the stadium: outline from the map, white roof from the satellite picture. Height and walls are assumed (no photograph)."""
    c = np.array([37996.3, 1853.2]); O = own.outline(677616947) - c; R = polar(O, 3.0); m = Mesh(); lo, hi = around(*c, 52); g = float(ground(*c)); y0 = min(hi, g + 1.2); b = np.linspace(0, TAU, 73); out = np.stack([np.sin(b), 0 * b, -np.cos(b)], 1); X = lambda k, y: np.stack([R(b) * k * np.sin(b), np.broadcast_to(y, b.shape), -R(b) * k * np.cos(b)], 1)
    m.strip(X(.97, lo - 1), X(.97, y0 + 5.5), "GLASS", out, col=(56, 62, 70)); m.skin(np.array([X(k, y0 + y)[:-1] for k, y in ((.975, 5.3), (1.0, 7.5), (1.0, 14.5), (.985, 16.2))]), "LEAD", (204, 205, 204)); rescale(m, .3)
    m.skin(np.array([X(k, y0 + 16.2 + 5.0 * (1 - k * k))[:-1] for k in (.985, .9, .75, .55, .3, .001)]), "LEAD", (226, 226, 220)); rescale(m, .3)
    for k in range(0, 72, 3): m.tube([X(.972, lo - 1)[k], X(.972, y0 + 5.4)[k]], .28, "SIGN", (214, 214, 210), 8, ends=False)
    m.box(-9, 9, y0 + 19.6, y0 + 21.6, -22, -10, "SIGN", (140, 142, 144))
    for a, hw, hh in ((0, 57, 53), (90, 53, 57)): s, k = math.sin(math.radians(a)), -math.cos(math.radians(a)); m.solid(0, 0, hw, hh - 8, lo - 1, y0 + 17, s, k)
    m.flood(); m.paved.append((Polygon(O).buffer(9), 7)); W.put(m, c[0], 0, c[1])


# Hotel tower ------------------------------------------------------------------------------------------------------------------
def sheraton(W):
    """Sheraton Grand Samsun, 115 m, 28 floors (Wikipedia, map).  Footprint from the map, front after a photograph of 2013-17: wings lower than the middle, a
    ledge at every floor, a strip of dark glass in the middle, tall windows above it, a smaller crown.  The podium follows the satellite picture."""
    c = np.array([28255.7, -7753.4]); m = Mesh(); WH, SH, GL = (214, 212, 204), (190, 188, 180), (58, 66, 76); L, D, H = 35.2, 23.6, 115.0; f = 3.72; y1 = 11.2
    m.box(-L / 2 + 4.6, L / 2 - 4.6, 0, 101, -D / 2, D / 2, "PLASTER", WH, skip="d"); m.box(-L / 2, L / 2, 0, 92.5, -D / 2 + 3.2, D / 2 - 3.2, "PLASTER", WH, skip="d")
    m.box(-L / 2 + 5.2, L / 2 - 5.2, 101, 108, -D / 2 + 1, D / 2 - 1, "PLASTER", WH, skip="d"); m.box(-6.4, 6.4, 108, H - 1, -D / 2 + 3, D / 2 - 3, "PLASTER", WH, skip="d"); m.box(-L / 2 + 4.0, L / 2 - 4.0, 100.4, 101.3, -D / 2 - .6, D / 2 + .6, "PLASTER", WH); m.box(-L / 2 + 5, L / 2 - 5, 107.6, 108.4, -D / 2 + .6, D / 2 - .6, "PLASTER", WH); m.box(-6.8, 6.8, H - 1.4, H - .6, -D / 2 + 2.6, D / 2 - 2.6, "PLASTER", WH); m.box(-L / 2 - .3, L / 2 + .3, 92, 92.9, -D / 2 + 2.9, D / 2 - 2.9, "PLASTER", WH)
    ground_ = 13.5
    for sg in (-1, 1):
        z = sg * D / 2; pane = lambda x, y, w, h, d=.03: m.box(x - w / 2, x + w / 2, y, y + h, *sorted((z, z + sg * d)), "GLASS", GL, skip="d" + ("n" if sg > 0 else "s")); trim = lambda x0, x1, y0, y_, d: m.box(x0, x1, y0, y_, *sorted((z, z + sg * d)), "PLASTER", WH, skip="n" if sg > 0 else "s")
        for k in range(20):
            y = ground_ + k * f; pane(0, y + .75, 5.4, f - 1.1); trim(-8.6, 8.6, y + f - .3, y + f, .3)
            for x in (-10.7, 10.7): pane(x, y + 1.0, 1.25, 1.55); trim(x - .95, x + .95, y + .78, y + .95, .16)
            for x in (-L / 2 + 2.3, L / 2 - 2.3): m.box(x - .55, x + .55, y + 1.0, y + 2.5, *sorted((sg * (D / 2 - 3.2), sg * (D / 2 - 3.17))), "GLASS", GL, skip="d" + ("n" if sg > 0 else "s"))
        for x in (-11.2, -8.4, -5.8, 5.8, 8.4, 11.2): pane(x, 88.5 if abs(x) < 6 else 86.5, 1.5, 11 if abs(x) < 10 else 13)
        for x in (-12.4, -9.8, -7.1, 7.1, 9.8, 12.4): trim(x - .16, x + .16, 86, 100.4, .3)
        write(m, "SHERATON", 2.3, (0, 110.2, sg * (D / 2 - 3 + .03)), (sg, 0, 0), (0, 1, 0), "SIGN", (64, 60, 58))
    for sg in (-1, 1):
        for k in range(21):
            y = ground_ + k * f; [m.box(*sorted((sg * L / 2, sg * (L / 2 + .03))), y + 1.0, y + 2.5, zz - .6, zz + .6, "GLASS", GL, skip="d" + ("w" if sg > 0 else "e")) for zz in (-5.4, 5.4)]
    for k in range(5, 19, 1): y = ground_ + k * f; m.box(-L / 2 - .16, L / 2 + .16, y - .3, y, -D / 2 + 3.04, D / 2 - 3.04, "PLASTER", WH, skip="ud")
    m.solid(0, 0, L / 2 - 4.4, D / 2, -2, 101); m.solid(0, 0, L / 2, D / 2 - 3.2, -2, 92.9); m.solid(0, 0, L / 2 - 5, D / 2 - 1, 101, 108.4); m.solid(0, 0, 6.8, D / 2 - 3, 108, H)
    for x in (-6, 6): m.lamp(x, H + .5, 0, (1, .05, .02), mode=4, size=2)
    h = math.degrees(math.atan2(22.2, 27.3)); s = Mesh().put(m, .0, 0, 0, 0); T = Mesh().put(s.flood(), 0, 0, 0, h)
    for q, y in (([(-8, -30), (62, 12), (32, 44), (4, 22), (-14, 8)], 12.5), ([(-34, 32), (4, 10), (36, 38), (30, 48), (-6, 58)], 9.0)):
        g = Polygon(q).buffer(1.5, join_style=2); T.prism(g, -1.5, y, "PLASTER", (208, 206, 200), top="CONCRETE", top_col=(196, 192, 186)); T.prism(g.buffer(.25, join_style=2), y - .1, y + .9, "PLASTER", WH, top="CONCRETE", top_col=(196, 192, 186)); e = np.asarray(g.exterior.coords)
        for a, b in zip(e[:-1], e[1:]):
            d = b - a; l = np.hypot(*d); d = d / l; o = np.array([d[1], -d[0]]); o = o if not g.contains(Point((a + b) / 2 + o)) else -o
            for yy in np.arange(1.2, y - 3, 4.0): p0, p1 = a + d * 2.2 + o * .04, b - d * 2.2 + o * .04; T.face([(p0[0], yy, p0[1]), (p1[0], yy, p1[1]), (p1[0], yy + 2.3, p1[1]), (p0[0], yy + 2.3, p0[1])], "GLASS", (o[0], 0, o[1]), (46, 52, 60)) if l > 8 else None
        x0, z0 = g.centroid.coords[0]; r = g.minimum_rotated_rectangle; k = np.asarray(r.exterior.coords); u = k[1] - k[0]; v = k[2] - k[1]; T.solid(x0, z0, np.hypot(*u) * .42, np.hypot(*v) * .42, -1, y + .9, *(u / np.hypot(*u)))
        T.paved.append((g.buffer(4), 7))
    lo, hi = around(*c, 30); W.put(T, c[0], hi, c[1])


# Clock towers ----------------------------------------------------------------------------------------------------------------
def faced(m, prof, n, kind, col, turn=.5, x=0.0, z=0.0, **k):
    """A tower with n flat sides; profile of (width across the flats, height) from bottom to top."""
    a = (np.arange(n + 1) + turn) * TAU / n; K = 1 / math.cos(math.pi / n) / 2; v = 0.0
    for (w0, y0), (w1, y1) in zip(prof[:-1], prof[1:]):
        d = math.hypot(y1 - y0, (w1 - w0) / 2)
        for i in range(n):
            mid = (a[i] + a[i + 1]) / 2; o = np.array([math.cos(mid) * (y1 - y0), (w0 - w1) / 2 + (1e-6 if y1 == y0 else 0), math.sin(mid) * (y1 - y0)]) if d > 1e-6 else UP; P = lambda w, j, y: (x + w * K * math.cos(a[j]), y, z + w * K * math.sin(a[j]))
            q = [P(w0, i, y0), P(w0, i + 1, y0), P(w1, i + 1, y1), P(w1, i, y1)]; s0, s1 = w0 * math.tan(math.pi / n), w1 * math.tan(math.pi / n)
            if min(w0, w1) < 1e-6: q, uv = ([q[0], q[1], q[2]], [(0, v), (s0, v), (s0 / 2, v + d)]) if w1 < w0 else ([q[0], q[2], q[3]], [(s1 / 2, v), (s1, v + d), (0, v + d)])
            else: uv = [((s1 - s0) / 2, v), ((s1 + s0) / 2, v), (s1, v + d), (0, v + d)]
            m.face(q, kind, o, col, uv=uv, **k)
        v += d
    return m


def dial(m, at, out, r, time_=(10, 9), face=(228, 226, 216), ink=(26, 26, 28)):
    """A clock face with hour marks and hands."""
    n = nrm(np.asarray(out, "f8")); right = nrm(np.cross(UP, n)); at = np.asarray(at, "f8"); w = np.linspace(0, TAU, 25)[:-1]; disc = lambda R_, d, col: m.add(np.concatenate([[at + n * d], at + n * d + R_ * (np.cos(w)[:, None] * right + np.sin(w)[:, None] * UP)]), n, [(0, i + 1, (i + 1) % 24 + 1) for i in range(24)], "SIGN", None, col)
    disc(r * 1.12, .03, ink); disc(r, .05, face)
    def bar(a, r0, r1, w_, d): u = right * math.sin(a) + UP * math.cos(a); v = np.cross(n, u); m.face([at + n * d + u * r0 - v * w_, at + n * d + u * r1 - v * w_, at + n * d + u * r1 + v * w_, at + n * d + u * r0 + v * w_], "SIGN", n, ink, fine=True)
    for k in range(12): bar(k * TAU / 12, r * (.78 if k % 3 else .7), r * .92, r * (.03 if k % 3 else .05), .06)
    h, mi = time_; bar((h % 12 + mi / 60) * TAU / 12, -r * .12, r * .52, r * .05, .07); bar(mi * TAU / 60, -r * .15, r * .8, r * .035, .08)


def saat_kuleleri(W):
    """Clock tower of Samsun: 16.5 m, octagonal, of pink-brown andesite (Wikipedia); its parts measured in a photograph.
    Clock tower of Vezirköprü: heights estimated from a photograph beside a car and a street lamp, about 21 m."""
    x, z = A.app(36.33206, 41.29478); lo, hi = around(x, z, 3); m = Mesh(); ST, S2 = (150, 126, 116), (134, 112, 104)
    faced(m, [(4.0, lo - hi - .8), (4.0, 2.35), (4.25, 2.45), (4.25, 2.65), (3.75, 2.7), (3.6, 3.0), (3.6, 3.15), (3.15, 3.3), (3.0, 3.75), (3.1, 3.8), (3.1, 3.95), (2.75, 4.0)], 8, "STONE", S2)
    faced(m, [(2.75, 4.0), (2.45, 11.2)], 8, "STONE", ST); faced(m, [(2.45, 11.2), (2.65, 11.3), (2.65, 11.5), (2.55, 11.55), (2.6, 11.9), (3.2, 12.45), (3.3, 12.5), (3.3, 12.66), (0, 12.66)], 8, "STONE", S2)
    faced(m, [(2.1, 12.66), (2.1, 14.9), (2.45, 15.0), (2.45, 15.2), (0, 15.2)], 8, "STONE", ST); faced(m, [(2.35, 15.2), (1.5, 15.55), (.95, 16.1), (.5, 16.5), (0, 16.75)], 8, "LEAD", (120, 124, 126))
    a = (np.arange(9) + .5) * TAU / 8; R_ = 1.55 / math.cos(math.pi / 8); p = np.stack([R_ * np.cos(a), 0 * a + 12.66, R_ * np.sin(a)], 1); [rail(m, [p[i], p[i + 1]], 1.0, p[i] * (1, 0, 1)) for i in range(8)]
    for k in range(4): t = k * TAU / 4; dial(m, (1.06 * math.cos(t), 13.95, 1.06 * math.sin(t)), (math.cos(t), 0, math.sin(t)), .62)
    m.box(-.45, .45, 0, 1.75, -2.02, -2.0, "SIGN", (40, 36, 34)); m.tube([(0, 16.7, 0), (0, 18.6, 0)], .035, "STEEL", (190, 192, 194), 6); flag(x, hi + 18.5, z, .9, .6); m.solid(0, 0, 2.0, 2.0, -1, 4); m.solid(0, 0, 1.45, 1.45, 4, 16.8); m.paved.append((Point(0, 0).buffer(4), 7)); W.put(m.flood(), x, hi, z)
    x, z = A.app(35.45715, 41.14365); lo, hi = around(x, z, 3); m = Mesh(); WH, BR = (206, 198, 186), (138, 104, 84)
    faced(m, [(4.5, lo - hi - .8), (4.5, 3.9)], 8, "STONE", (160, 150, 130)); faced(m, [(4.5, 3.9), (4.65, 3.95), (4.65, 4.1), (3.4, 4.75)], 8, "STONE", BR); m.lathe([(1.7, 4.75), (1.55, 5.0), (1.55, 5.15), (1.35, 5.2), (1.35, 5.35), (1.22, 5.45)], 0, 0, 24, "PLASTER", BR)
    m.lathe([(1.2, 5.45), (1.04, 15.2)], 0, 0, 28, "PLASTER", WH); m.lathe([(1.04, 15.2), (1.16, 15.3), (1.16, 15.5), (1.1, 15.6), (1.5, 16.2), (1.56, 16.25), (1.56, 16.5), (0, 16.5)], 0, 0, 28, "PLASTER", (190, 176, 160))
    a = np.linspace(0, TAU, 17); p = np.stack([1.5 * np.cos(a), 0 * a + 16.5, 1.5 * np.sin(a)], 1); [m.strip(p[i:i + 2], p[i:i + 2] + (0, .95, 0), "FENCE", p[i] * (s, 0, s), 0, 1, None, (52, 48, 46)) for i in range(16) for s in (1, -1)]
    faced(m, [(1.75, 16.5), (1.7, 19.1), (2.0, 19.2), (2.0, 19.35), (0, 19.35)], 8, "PLASTER", WH); dome(m, 0, 0, .95, 19.35, .95, (128, 122, 112), 20, alem=.8)
    for k in range(8): t = k * TAU / 8; dial(m, (.88 * math.cos(t), 17.5, .88 * math.sin(t)), (math.cos(t), 0, math.sin(t)), .5, (11, 42)) if k % 2 == 0 else None; g = arch(0, 0, .34, .8); q, i = triangulate(g); r = np.array([-math.sin(t), 0, math.cos(t)]); o = np.array([math.cos(t), 0, math.sin(t)]); m.add(o * .875 + q[:, :1] * r + (q[:, 1:] + 18.15) * UP, o, i, "GLASS", None, (40, 42, 46), fine=True)
    m.box(-.45, .45, .1, 1.9, -2.27, -2.24, "WOOD", (74, 54, 40)); m.solid(0, 0, 2.2, 2.2, -1, 4.6); m.solid(0, 0, 1.3, 1.3, 4.6, 20.5); m.paved.append((Point(0, 0).buffer(4), 7)); W.put(m.flood(), x, hi, z)


# Göğceli ----------------------------------------------------------------------------------------------------------------------
def gogceli(W):
    """Göğceli Camii, Çarşamba, about 1206: log walls without nails, 17.4 x 21.6 m, on stones 60-70 cm high (Wikipedia tr); eaves outline from the
    map; roof pitch, posts of the porch (eight in front, ten at the sides) and colours from a photograph of 2014."""
    c = np.array([62343.4, 4838.2]); lo, hi = around(*c, 11); m = Mesh(); X, Z, EV, RD = 9.2, 11.95, 2.35, 6.75; RT = Z - X; WD, TL = (92, 66, 46), (134, 90, 72)
    ridge = [np.array([0, RD, -RT]), np.array([0, RD, RT])]; k = {(sx, sz): np.array([sx * X, EV, sz * Z]) for sx in (-1, 1) for sz in (-1, 1)}
    for q, o in (([k[-1, -1], k[1, -1], ridge[0]], (0, 1, -1)), ([k[-1, 1], k[1, 1], ridge[1]], (0, 1, 1)), ([k[1, -1], k[1, 1], ridge[1], ridge[0]], (1, 1, 0)), ([k[-1, -1], k[-1, 1], ridge[1], ridge[0]], (-1, 1, 0))): m.face(q, "TILE", o, TL); m.face([v - (0, .16, 0) for v in q], "WOOD", tuple(-np.array(o)), (86, 64, 46), sky=150)
    for a, b in ((k[-1, -1], ridge[0]), (k[1, -1], ridge[0]), (k[-1, 1], ridge[1]), (k[1, 1], ridge[1]), (ridge[0], ridge[1])): m.tube([a + (0, .03, 0), b + (0, .05, 0)], .12, "PLASTER", (158, 116, 98), 6)
    e = [k[-1, -1], k[1, -1], k[1, 1], k[-1, 1], k[-1, -1]]
    for a, b in zip(e[:-1], e[1:]): a_, b_ = np.array(a), np.array(b); m.strip(np.array([a_, b_]) - (0, .2, 0), np.array([a_, b_]) + (0, .03, 0), "WOOD", (a_ + b_) * (1, 0, 1), col=(98, 72, 52))
    x1, z0, z1 = 7.2, -8.6, 10.7; b0 = len(m.parts); m.box(-x1, x1, .5, 2.72, z0, z1, "WOOD", WD, skip="ud"); m.box(-x1, x1, 2.72, 3.1, z0, z1 - .9, "WOOD", WD, skip="ud"); m.parts[b0:] = [(*q[:3], q[3] * (1, .42), *q[4:]) for q in m.parts[b0:]]; m.box(-x1 - .12, x1 + .12, .36, .56, z0 - .12, z1 + .12, "WOOD", (78, 56, 40))
    for x in np.linspace(-x1, x1, 7): [m.box(x - .3, x + .3, lo - hi - .5, .4, z - .3, z + .3, "STONE", (150, 146, 136)) for z in (z0 + .1, z1 - .1)]
    for z in np.linspace(z0, z1, 9)[1:-1]: [m.box(sx * x1 - .3, sx * x1 + .3, lo - hi - .5, .4, z - .3, z + .3, "STONE", (150, 146, 136)) for sx in (-1, 1)]
    for sx in (-1, 1):
        for z in (z0 - .05, z1 + .05): m.box(sx * x1 - .16, sx * x1 + .16, .5, 2.72, z - .16, z + .16, "WOOD", (74, 52, 38))
    m.box(-X + .5, X - .5, lo - hi - .5, .16, -Z + .5, z0, "STONE", (164, 158, 146))
    P_ = [(x, -Z + .85) for x in np.linspace(-X + .75, X - .75, 8)] + [(sx * (X - .75), z) for sx in (-1, 1) for z in np.linspace(-Z + .85, Z - .85, 10)[1:]]
    for x, z in P_: y = EV + (RD - EV) * min((X - abs(x)) / X, (Z - abs(z)) / X) - .2; m.box(x - .1, x + .1, .1, y, z - .1, z + .1, "WOOD", (112, 82, 58), skip="ud"); m.box(x - .2, x + .2, lo - hi - .4, .12, z - .2, z + .2, "STONE", (156, 150, 140)); m.solid(x, z, .12, .12, 0, y)
    m.box(-.75, .75, .5, 2.35, z0 - .06, z0 + .02, "WOOD", (70, 46, 32)); [m.box(x - .3, x + .3, 1.3, 1.95, z0 - .03, z0 + .02, "GLASS", (38, 38, 36)) for x in (-4.4, 4.4)]; [m.box(*sorted((sx * (x1 - .02), sx * (x1 + .04))), 1.35, 1.95, z - .25, z + .25, "GLASS", (38, 38, 36)) for sx in (-1, 1) for z in (-4, 1, 6)]
    m.solid(0, (z0 + z1) / 2, x1, (z1 - z0) / 2, 0, 3.4); m.solid(0, 0, 4.6, 7.4, 3.2, 5.0); m.solid(0, 0, 1.8, 4.4, 5.0, RD); m.solid(0, 0, X, Z, 2.25, 3.1); m.paved.append((box(-X - .6, -Z - 15, X + .6, Z + .6), 7)); W.put(m, c[0], hi, c[1])


# Historic bridges -------------------------------------------------------------------------------------------------------------
def span(ways):
    """The line of a bridge from the road solver: middle, bearing, length, level in the middle and rise per metre."""
    E = pickle.load(open(f"{C.WORK}/roads3d.pkl", "rb"))[0]; e = [q for w in ways for q in E if q.way == w]; p = np.concatenate([q.p for q in e]); h = np.concatenate([q.h for q in e]); u = nrm(p[np.argmax(np.hypot(*(p - p[0]).T))] - p[0]); s = p @ u; i, j = np.argmin(s), np.argmax(s); L = float(s[j] - s[i]); c = (p[i] + p[j]) / 2
    return c, math.degrees(math.atan2(u[0], -u[1])), L, float(h[i] + h[j]) / 2, float(h[j] - h[i]) / L


def bed(c, head, s, w=5.0):
    """Lowest ground under a pier s metres along the bridge."""
    a = math.radians(head); u, v = np.array([math.sin(a), -math.cos(a)]), np.array([math.cos(a), math.sin(a)]); p = np.array([c + u * s + v * o for o in (-w, 0, w)]); return float(np.min(ground(p[:, 0], p[:, 1])))


def beam(m, a, b, w, d, kind, col, **k):
    """Rectangular bar between two points of the plane x = const: w across, d upright."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); n = nrm(np.cross(b - a, (1, 0, 0))); n = n if n[1] > 0 else -n; X_ = np.array([w / 2, 0, 0]); D = n * d / 2
    for o, q in ((n, [a + D - X_, a + D + X_, b + D + X_, b + D - X_]), (-n, [a - D - X_, a - D + X_, b - D + X_, b - D - X_]), (-X_, [a + D - X_, a - D - X_, b - D - X_, b + D - X_]), (X_, [a + D + X_, a - D + X_, b - D + X_, b + D + X_])): m.face(q, kind, o, col, **k)


def cetinkaya(W):
    """Çetinkaya Köprüsü, Bafra, 1937: seven tied concrete arches of 35 m, 255 m long, 6.80 m between the arches, nine hangers in each arch, three beams
    overhead, piers faced with dressed stone (Samsun and Bafra municipalities).  The rise of the arches, 7 m, is assumed.  Which of the two mapped lines is the old bridge is
    inferred from its position; both carry the name."""
    c, head, L, y0, sl = span([66069150]); m = Mesh(); Y = lambda s: sl * s; CO, SH, ST = (206, 200, 186), (188, 182, 168), (156, 148, 132); S, N, RISE, XR = 35.0, 7, 7.0, 3.74; e = S * N / 2
    P = lambda x, y, s: np.array([x, y, -s]); arc = lambda u: RISE * (1 - (2 * u / S) ** 2)
    for i in range(N):
        s0 = -e + S * (i + .5); u = np.linspace(-S / 2, S / 2, 17); d = .78 + .3 * (2 * u / S) ** 2
        for x in (-XR, XR):
            q = np.array([P(x, Y(s0 + v) + .15 + arc(v), s0 + v) for v in u]); t = nrm(np.gradient(q, axis=0)); n = np.stack([0 * u, -t[:, 2], t[:, 1]], 1); n *= np.sign(n[:, 1:2]); D = n * d[:, None] / 2; w = np.array([.29, 0, 0])
            for A_, B_, o in ((q + D - w, q + D + w, n), (q - D - w, q - D + w, -n), (q + D - w, q - D - w, np.array([-1.0, 0, 0])), (q + D + w, q - D + w, np.array([1.0, 0, 0]))): m.strip(A_, B_, "CONCRETE", o, col=CO)
            for j in range(1, 10): v = -S / 2 + S * j / 10; m.box(x - .14, x + .14, Y(s0 + v), Y(s0 + v) + .15 + arc(v) - .3, -s0 - v - .15, -s0 - v + .15, "CONCRETE", CO, skip="ud")
            for j in range(0, 16, 2): a, b = q[j], q[j + 2]; m.solid(x, (a[2] + b[2]) / 2, abs(b[2] - a[2]) / 2 + .1, .36, min(a[1], b[1]) * .5 + max(a[1], b[1]) * .5 - .5, (a[1] + b[1]) / 2 + .5, 0, -1, (b[1] - a[1]) / (u[j + 2] - u[j]))
        for v in (-.2 * S, 0, .2 * S): y = Y(s0 + v) + .15 + arc(v); m.box(-XR, XR, y - .3, y + .22, -s0 - v - .2, -s0 - v + .2, "CONCRETE", CO, skip="we"); m.solid(0, -s0 - v, XR, .25, y - .3, y + .25)
    g = 5.0; r = np.array([-L / 2, L / 2]); q = lambda x, y, s=r: np.array([P(x, Y(v) + y, v) for v in s])
    m.strip(q(-3.42, .02), q(3.42, .02), "PAVING", UP, col=(176, 170, 160))
    f = np.array([-e - g, e + g])
    for sg in (-1, 1):
        for a, b, o in (((3.42, .02), (3.42, .42), (-sg, 0, 0)), ((3.42, .42), (4.06, .42), UP), ((4.06, .42), (4.06, -.62), (sg, 0, 0)), ((4.06, -.62), (3.42, -.62), (0, -1, 0))): m.strip(q(sg * a[0], a[1]), q(sg * b[0], b[1]), "CONCRETE", o, col=CO)
        k = np.linspace(-L / 2, L / 2, 41); rail(m, q(sg * 3.74, .42, k), .85, (sg, 0, 0))
    m.strip(q(-3.45, -.32, f), q(3.45, -.32, f), "CONCRETE", (0, -1, 0), col=SH, sky=170); [m.box(-3.5, 3.5, Y(s) - .95, Y(s) - .3, -s - .16, -s + .16, "CONCRETE", SH, skip="uwe", sky=180) for s in np.arange(-e, e + .1, 3.5)]
    for i in range(N + 1):
        s = -e + S * i; b = bed(c, head, s) - y0; end = i in (0, N)
        if end: sg = -1 if i == 0 else 1; m.box(-4.7, 4.7, b - 1.5, Y(s) - .9, *sorted((-s + sg * 1.0, -s - sg * 6)), "STONE", ST); m.solid(0, -s - sg * 2.5, 4.7, 3.5, b - 1, Y(s) - .4); continue
        pr = unary_union([box(-3.9, -1.05, 3.9, 1.05), Polygon([(-3.9, -1.05), (-5.3, 0), (-3.9, 1.05)]), Polygon([(3.9, -1.05), (5.3, 0), (3.9, 1.05)])]); mv = lambda v, s=s: v + (0, -s)
        m.prism(shapely.transform(pr, mv), b - 2, Y(s) - 1.5, "STONE", ST, top=False); m.prism(shapely.transform(pr.buffer(.22, join_style=2), mv), Y(s) - 1.5, Y(s) - 1.05, "STONE", (170, 162, 146), bottom=True); m.box(-4.0, 4.0, Y(s) - 1.05, Y(s) - .6, -s - .5, -s + .5, "CONCRETE", CO); m.prism(shapely.transform(pr.buffer(.5, join_style=2), mv), b - 2, b + 1.4, "STONE", ST); m.solid(0, -s, 5.0, 1.1, b - 1, Y(s) - .6)
    for sg in (-1, 1):                                                                                                               # solid ends towards both banks
        k = np.array([sg * (e + g), sg * L / 2]); b = min(bed(c, head, v) for v in k) - y0 - 1; m.strip(q(-4.06, -.6, k), np.array([P(-4.06, b, v) for v in k]), "STONE", (-1, 0, 0), col=ST); m.strip(q(4.06, -.6, k), np.array([P(4.06, b, v) for v in k]), "STONE", (1, 0, 0), col=ST)
    m.solid(0, 0, L / 2, 4.1, -.95, .02, 0, -1, sl); [m.solid(sg * 3.74, 0, L / 2, .36, -.6, .45, 0, -1, sl) for sg in (-1, 1)]; W.put(m.flood(), c[0], y0, c[1], head)


def carsamba(W):
    """Tarihi Çarşamba Köprüsü, 1931: ten equal spans of reinforced-concrete Gerber beams (26 m each in print; the mapped line gives 25.4 m), roadway 4.80 m paved in
    small blocks and two pavements of 1.15 m, on foot only since 2007 (Samsun province, Wikipedia tr).  Depth of the beams, railing and lamps are assumed."""
    c, head, L, y0, sl = span([424292744]); m = Mesh(); Y = lambda s: sl * s; CO, SH, ST = (190, 184, 170), (170, 164, 152), (160, 154, 142); N = 10; S = L / N; P = lambda x, y, s: np.array([x, y, -s]); r = np.array([-L / 2, L / 2]); q = lambda x, y, s=r: np.array([P(x, Y(v) + y, v) for v in s])
    m.strip(q(-2.4, 0), q(2.4, 0), "PAVING", UP, col=(170, 158, 144))
    for sg in (-1, 1):
        for a, b, o in (((2.4, 0), (2.4, .16), (-sg, 0, 0)), ((2.4, .16), (3.62, .16), UP), ((3.62, .16), (3.62, -.32), (sg, 0, 0)), ((3.62, -.32), (2.7, -.55), (0, -1, 0))): m.strip(q(sg * a[0], a[1]), q(sg * b[0], b[1]), "CONCRETE", o, col=CO)
        k = np.linspace(-L / 2, L / 2, 81); rail(m, q(sg * 3.5, .16, k), 1.0, (sg, 0, 0))
        u = np.linspace(-L / 2, L / 2, N * 12 + 1); d = 1.15 + 1.05 * np.abs(2 * (((u + L / 2) / S) % 1.0) - 1) ** 2.2; lo = np.array([P(0, Y(v) - w, v) for v, w in zip(u, d)]); up = q(0, -.4, u)
        for x, o in ((2.7, 1), (2.2, -1)): m.strip(up + (sg * x, 0, 0), lo + (sg * x, 0, 0), "CONCRETE", (sg * o, 0, 0), col=CO if o > 0 else SH)
        m.strip(lo + (sg * 2.7, 0, 0), lo + (sg * 2.2, 0, 0), "CONCRETE", (0, -1, 0), col=SH)
        for i in range(1, N, 2): [m.box(*sorted((sg * 2.68, sg * 2.73)), Y(s) - 1.5, Y(s) - .35, -s - .03, -s + .03, "CONCRETE", (90, 86, 80), fine=True) for s in (-L / 2 + S * (i + .2), -L / 2 + S * (i + .8))]                # hinges of the hung spans
    m.strip(q(-2.2, -.38), q(2.2, -.38), "CONCRETE", (0, -1, 0), col=SH, sky=170); [m.box(-2.2, 2.2, Y(s) - 1.0, Y(s) - .38, -s - .13, -s + .13, "CONCRETE", SH, skip="uwe", sky=180) for s in np.arange(-L / 2 + S / 6, L / 2, S / 6)]
    for i in range(N + 1):
        s = -L / 2 + S * i; b = bed(c, head, s, 4) - y0
        if i in (0, N): sg = -1 if i == 0 else 1; m.box(-3.6, 3.6, b - 1.5, Y(s) - .34, *sorted((-s + sg * .2, -s + sg * 2.2)), "STONE", ST); m.solid(0, -s + sg * 1.0, 3.6, 1.2, b - 1, Y(s) - .3); continue
        pr = shapely.transform(LineString([(-2.7, 0), (2.7, 0)]).buffer(.72, 6), lambda v, s=s: v + (0, -s)); m.prism(pr, b - 2, Y(s) - 2.55, "CONCRETE", (176, 170, 156), top=False); m.prism(pr.buffer(.16), Y(s) - 2.55, Y(s) - 2.2, "CONCRETE", CO, bottom=True); m.solid(0, -s, 3.4, .75, b - 1, Y(s) - 2.2)
        rnd = np.random.default_rng(i)
        for k in range(26): a = rnd.random() * TAU; R_ = 1.2 + 1.6 * rnd.random(); x, z = (2.7 * np.sign(math.cos(a)) * rnd.random() + R_ * math.cos(a)), R_ * math.sin(a); h = .35 + .5 * rnd.random(); faced(m, [(h * 1.7, b - .6), (h * 2.0, b + h * .3), (h * 1.1, b + h * .9), (0, b + h)], 5, "EARTH", (142, 138, 130), rnd.random(), x, -s + z, fine=k > 9)      # rocks round its foot
    for k in range(11):
        s = -L / 2 + 8 + (L - 16) * k / 10; sg = 1 if k % 2 else -1; m.tube([P(sg * 3.3, Y(s) + .16, s), P(sg * 3.3, Y(s) + 4.0, s)], np.array([.07, .05]), "STEEL", (44, 48, 50), 8); m.lathe([(.05, 0), (.2, .12), (.22, .3), (.12, .44), (0, .5)], sg * 3.3, -s, 8, "LAMP", (250, 240, 214)); m.parts[-1:] = [(p + (0, Y(s) + 4.0, 0), *o) for p, *o in m.parts[-1:]]; m.lamp(sg * 3.3, Y(s) + 4.25, -s, (1, .8, .52), size=.8)
    m.solid(0, 0, L / 2, 3.65, -1.2, .05, 0, -1, sl); W.put(m.flood(), c[0], y0, c[1], head)


# Bird sanctuary ---------------------------------------------------------------------------------------------------------------
W1, W2, W3, REED = (150, 116, 82), (126, 94, 66), (104, 78, 56), (150, 128, 88)


def hide(m, w, d, floors, eaves, rise, stairs=1):
    """Timber observation tower: w x d metres, platforms at `floors`, roof of reed on posts, stairs on the east side."""
    for x in np.linspace(-w / 2, w / 2, 3):
        for z in np.linspace(-d / 2, d / 2, 3):
            if abs(x) + abs(z) > .1: m.box(x - .14, x + .14, -1.2, eaves, z - .14, z + .14, "WOOD", W2, skip="ud")
    for k, y in enumerate(floors):
        o = .35; m.box(-w / 2 - o, w / 2 + o, y - .14, y, -d / 2 - o, d / 2 + o, "WOOD", W1); m.solid(0, 0, w / 2 + o, d / 2 + o, y - .3, y + .02)
        for x in np.linspace(-w / 2, w / 2, 4): m.box(x - .08, x + .08, y - .38, y - .14, -d / 2 - o, d / 2 + o, "WOOD", W3, skip="u", fine=True)
        for a, b, n in (((-w / 2, -d / 2), (w / 2, -d / 2), (0, -1)), ((-w / 2, d / 2), (w / 2, d / 2), (0, 1)), ((-w / 2, -d / 2), (-w / 2, d / 2), (-1, 0)), ((w / 2, -d / 2), (w / 2, d / 2), (1, 0))):
            a, b, n = np.array(a), np.array(b), np.array(n); u = nrm(b - a); L = float(np.hypot(*(b - a))); gap = n[0] > 0 and k < len(floors)
            for s0, s1 in (((0, L),) if not gap else ((0, L / 2 - 1.0), (L / 2 + 1.0, L))):
                for h0, h1 in ((.12, .5), (.56, .94), (1.0, 1.12)): p, q = a + u * s0 + n * .16, a + u * s1 + n * .16; [m.strip(np.array([[p[0], y + h0, p[1]], [q[0], y + h0, q[1]]]) + np.array([n[0], 0, n[1]]) * .03 * sg, np.array([[p[0], y + h1, p[1]], [q[0], y + h1, q[1]]]) + np.array([n[0], 0, n[1]]) * .03 * sg, "WOOD", (n[0] * sg, 0, n[1] * sg), col=W1) for sg in (1, -1)]
    ys = [0.0] + list(floors)
    for sg in (-1, 1):                                                                                                               # braces
        for y0, y1 in zip(ys[:-1], ys[1:]):
            for a, b in (((-w / 2, sg * d / 2), (0, sg * d / 2)), ((w / 2, sg * d / 2), (0, sg * d / 2))): m.tube([(a[0], y0 + .1, a[1]), (b[0], y1 - .3, b[1])], .07, "WOOD", W3, 5, fine=True)
    for k, (y0, y1) in enumerate(zip(ys[:-1], ys[1:])):                                                                             # one flight per floor, along the east side, turning each time
        s = 1 if k % 2 == 0 else -1; x0, x1 = w / 2 + .5, w / 2 + 1.5; run = min(d - .4, (y1 - y0) * 1.35); n = max(6, int((y1 - y0) / .19)); z = lambda f: s * (run / 2 - run * f)
        for x in (x0, x1): m.strip([(x, y0 - .05, z(0)), (x, y1 - .05, z(1))], [(x, y0 - .33, z(0)), (x, y1 - .33, z(1))], "WOOD", (1 if x == x1 else -1, 0, 0), col=W3); m.strip([(x, y0 - .05, z(0)), (x, y1 - .05, z(1))], [(x, y0 - .33, z(0)), (x, y1 - .33, z(1))], "WOOD", (-1 if x == x1 else 1, 0, 0), col=W3)
        for i in range(n): f = (i + .5) / n; m.box(x0, x1, y0 + (y1 - y0) * (i + 1) / n - .05, y0 + (y1 - y0) * (i + 1) / n, z(f) - .15, z(f) + .15, "WOOD", W1, fine=True)
        for x in (x0, x1): m.tube([(x, y0 + .95, z(0)), (x, y1 + .95, z(1))], .035, "WOOD", W2, 5, fine=True); [m.tube([(x, y0 + (y1 - y0) * f - .1, z(f)), (x, y0 + (y1 - y0) * f + .95, z(f))], .035, "WOOD", W2, 5, fine=True) for f in (.05, .35, .65, .95)]
        m.box(x0, x1 + .1, y1 - .14, y1, *sorted((z(1) - s * .1, z(1) - s * 1.3)), "WOOD", W1); [m.box(x - .07, x + .07, -1.0, y1, z(1) - s * 1.2 - .07, z(1) - s * 1.2 + .07, "WOOD", W2, skip="ud") for x in (x0, x1)]
    e = [np.array([sx * (w / 2 + .9), eaves, sz * (d / 2 + .9)]) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; r = max(0.0, (d - w) / 2); a, b = np.array([0, eaves + rise, -r]), np.array([0, eaves + rise, r])
    for q, o in (([e[0], e[1], a], (0, 1, -1)), ([e[2], e[3], b], (0, 1, 1)), ([e[1], e[2], b, a], (1, 1, 0)), ([e[3], e[0], a, b], (-1, 1, 0))): m.face(q, "THATCH", o, REED); m.face([v - (0, .18, 0) for v in q], "WOOD", tuple(-np.array(o)), W3, sky=170)
    for p, q in zip(e, e[1:] + e[:1]): m.strip([p - (0, .18, 0), q - (0, .18, 0)], [p, q], "THATCH", (p + q) * (1, 0, 1), col=(120, 102, 72))
    m.solid(0, 0, w / 2 + .6, d / 2 + .6, eaves, eaves + rise * .6); [m.solid(x, z, .2, .2, 0, eaves) for x in (-w / 2, w / 2) for z in (-d / 2, d / 2)]


def cottage(m, w, d, h, rise, wall_=(214, 206, 190), roof=(140, 80, 62), wood=True):
    """Small house, ridge along z, with doors and windows."""
    m.box(-w / 2, w / 2, -.8, h, -d / 2, d / 2, "WOOD" if wood else "PLASTER", wall_, skip="ud"); o = .5; y0 = h - o * rise / (w / 2)
    for sg in (-1, 1): q = [(sg * (w / 2 + o), y0, -d / 2 - o), (sg * (w / 2 + o), y0, d / 2 + o), (0, h + rise, d / 2 + o), (0, h + rise, -d / 2 - o)]; m.face(q, "TILE", (sg, 1, 0), roof); m.face([(x, y - .12, z) for x, y, z in q], "WOOD", (-sg, -1, 0), W3, sky=170); m.face([(-w / 2, h, sg * d / 2), (w / 2, h, sg * d / 2), (0, h + rise, sg * d / 2)], "WOOD" if wood else "PLASTER", (0, 0, sg), wall_)
    for sg in (-1, 1):
        for z in np.arange(-d / 2 + 1.4, d / 2 - .9, 2.2): m.box(*sorted((sg * w / 2, sg * (w / 2 + .03))), 1.0, 2.1, z - .45, z + .45, "GLASS", (52, 58, 62), fine=True)
    m.box(-.5, .5, 0, 2.1, -d / 2 - .03, -d / 2, "WOOD", W3); m.solid(0, 0, w / 2, d / 2, -.5, h + rise * .5)


def frame4(q):
    """Middle, half sizes and heading of a rectangle given by its corners: the longer side runs along z."""
    q = np.asarray(q)[:4]; a, b = (q[1] - q[0] + q[2] - q[3]) / 2, (q[2] - q[1] + q[3] - q[0]) / 2
    if np.hypot(*a) > np.hypot(*b): a, b = b, a
    return q.mean(0), float(np.hypot(*a)), float(np.hypot(*b)), math.degrees(math.atan2(b[0], -b[1]))


def boardwalk(W, line, w=2.0, lift=.75, posts=2.6):
    """Planks on posts along a mapped way, level over the uneven marsh, with a handrail on both sides."""
    p, n, s = along(line, 2.6); g = ground(p[:, 0], p[:, 1]); y = np.maximum(np.maximum.accumulate(g), np.maximum.accumulate(g[::-1])[::-1]) if len(g) < 3 else np.convolve(np.pad(np.maximum(g, 0), 6, "edge"), np.ones(13) / 13, "valid"); y = np.maximum(y, g) + lift
    n = nrm(np.concatenate([n[:1], (n[1:] + n[:-1]) / 2])); L, R_ = p - n * w / 2, p + n * w / 2; v = lambda q, h: np.stack([q[:, 0], y + h, q[:, 1]], 1); m = Mesh(); N3 = np.stack([n[:, 0], 0 * y, n[:, 1]], 1)
    m.strip(v(L, 0), v(R_, 0), "WOOD", UP, col=W1); m.strip(v(L, -.22), v(R_, -.22), "WOOD", -UP, col=W3, sky=170)
    for q, sg in ((L, -1), (R_, 1)):
        m.strip(v(q, 0), v(q, -.22), "WOOD", N3 * sg, col=W3, swap=False); e = q + n * sg * .02
        for h, r in ((1.0, .045), (.55, .03)): m.tube(v(q, h), r, "WOOD", W2, 5, fine=h < .9)
        for (x, z), yy, gg in zip(q, y, g): m.box(x - .055, x + .055, min(gg, 0) - .8, yy + 1.0, z - .055, z + .055, "WOOD", W2, skip="ud", fine=True)
    for i in range(0, len(p) - 1, 3):
        j = min(i + 3, len(p) - 1); d = p[j] - p[i]; l = float(np.hypot(*d)); c = (p[i] + p[j]) / 2; m.solid(c[0], c[1], l / 2 + .1, w / 2, (y[i] + y[j]) / 2 - .3, (y[i] + y[j]) / 2 + .02, *(d / l), float(y[j] - y[i]) / l)
    W.join(m)


def stork(m, x, y, z, head, sit=False):
    """White stork standing on its nest."""
    s = Mesh(); WHT, BLK, RED = (226, 224, 216), (32, 32, 34), (178, 60, 40); h = .18 if sit else .52
    ring = lambda c, a, b, k=8: [np.array(c) + (a * math.cos(t), b * math.sin(t), 0) for t in np.linspace(0, TAU, k + 1)[:-1]]
    s.skin(np.array([ring((0, h + dy, dz), a, b) for dz, dy, a, b in ((.36, .06, .02, .02), (.2, .05, .11, .1), (0, .08, .15, .15), (-.2, .14, .12, .13), (-.3, .2, .06, .07))]), "PLASTER", WHT, caps=(True, True)); s.skin(np.array([ring((0, h + dy, dz), a, b) for dz, dy, a, b in ((.5, .02, .01, .01), (.36, .05, .1, .05), (.12, .13, .165, .07), (.02, .16, .1, .05))]), "PLASTER", BLK, caps=(True, True))
    s.tube([(0, h + .2, -.28), (0, h + .36, -.36), (0, h + .56, -.36)], np.array([.06, .045, .04]), "PLASTER", WHT, 6); s.tube([(0, h + .55, -.32), (0, h + .6, -.4), (0, h + .57, -.48)], np.array([.03, .055, .03]), "PLASTER", WHT, 6); s.tube([(0, h + .58, -.46), (0, h + .52, -.72)], np.array([.025, .006]), "SIGN", RED, 5)
    if not sit: [s.tube([(sg * .05, h - .02, .02), (sg * .05, 0, .02)], .014, "SIGN", RED, 4) for sg in (-1, 1)]
    m.put(s, x, y, z, head)


def nest(W, x, z, seed):
    """Concrete pole with a stork's nest, after a photograph from the province."""
    r = np.random.default_rng(seed); g = float(ground(x, z)); m = Mesh(); H = 8.2 + .8 * r.random(); m.lathe([(.19, -1), (.12, H)], 0, 0, 10, "CONCRETE", (162, 156, 142)); m.box(-.7, .7, H - .5, H - .38, -.05, .05, "STEEL", (120, 118, 112)); m.solid(0, 0, .2, .2, -1, H); m.solid(0, 0, .8, .8, H - .1, H + .9)
    m.skin(np.array([[(k * R_ * math.cos(a), H + y, k * R_ * math.sin(a)) for a, k in zip(np.linspace(0, TAU, 15)[:-1], 1 + .12 * np.sin(np.arange(14) * 2.4 + seed))] for R_, y in ((.15, -.12), (.5, .08), (.78, .42), (.84, .72), (.66, .86), (.3, .74), (.02, .7))]), "THATCH", (104, 84, 62))
    a = r.random() * 360; stork(m, .15, H + .76, .1, a); stork(m, -.32, H + .7, -.18, a + 140, True) if r.random() < .6 else None
    W.put(m, x, g, z, r.random() * 360)


def kus_cenneti(W):
    """Kızılırmak delta bird sanctuary: tower, cafe, toilets, second hide and boardwalks stand on their map outlines.  No source gives the heights of the two older
    towers (assumed 13 and 8 m) or their looks.  Storks do nest on poles in Doğanca (about fifty nests, Wikipedia); which poles is invented, as are the places of
    all animals.  The 12 m tower opened in October 2026 is missing: its place has not been published."""
    c, w, d, h = frame4(own.outline(274044961)); m = Mesh(); hide(m, w - .8, d - .8, [3.1, 6.2, 9.3], 11.9, 1.9); m.paved.append((box(-w / 2 - 1.5, -d / 2 - 1.5, w / 2 + 2, d / 2 + 1.5), 7)); W.put(m, c[0], around(*c, 5)[1], c[1], h)
    for way, hh, col in ((274044962, 2.9, (170, 134, 96)), (274044963, 2.7, (186, 176, 156))): c, w, d, h = frame4(own.outline(way)); m = Mesh(); cottage(m, w, d, hh, 1.7, col); m.paved.append((box(-w / 2 - 1, -d / 2 - 1, w / 2 + 1, d / 2 + 1), 7)); W.put(m, c[0], around(*c, 5)[1] + .15, c[1], h)
    c = np.asarray(Polygon(own.outline(578271415)).centroid.coords[0]); m = Mesh(); a = np.linspace(0, TAU, 13); R_ = 3.3; F_ = 4.4                                                          # round hide
    for t in a[:-1:2]: m.cyl(2.7 * math.cos(t), 2.7 * math.sin(t), .15, -1.2, 6.9, "WOOD", W2, 8, cap=False); m.solid(2.7 * math.cos(t), 2.7 * math.sin(t), .2, .2, -1, 6.9)
    faced(m, [(0, F_ - .16), (2 * R_, F_ - .16), (2 * R_, F_), (0, F_)], 12, "WOOD", W1, 0); [m.strip([(r_ * math.cos(a[i]), F_, r_ * math.sin(a[i])), (r_ * math.cos(a[i + 1]), F_, r_ * math.sin(a[i + 1]))], [(r_ * math.cos(a[i]), F_ + 1.15, r_ * math.sin(a[i])), (r_ * math.cos(a[i + 1]), F_ + 1.15, r_ * math.sin(a[i + 1]))], "WOOD", (sg * math.cos(a[i] + .26), 0, sg * math.sin(a[i] + .26)), col=W1) for i in range(12) if i != 11 for r_, sg in ((R_ - .05, 1), (R_ - .1, -1))]
    faced(m, [(8.0, 6.7), (8.0, 6.86), (4.2, 8.0), (0, 9.0)], 12, "THATCH", REED, 0); faced(m, [(0, 7.0), (7.9, 6.7)], 12, "WOOD", W3, 0, sky=170); m.solid(0, 0, R_ * .9, R_ * .9, F_ - .25, F_ + .02); m.solid(0, 0, 3.2, 3.2, 6.8, 8.0)
    for i in range(20): f = (i + .5) / 20; m.box(3.3 + 5.2 * (1 - f), 3.6 + 5.2 * (1 - f), F_ * (i + 1) / 20 - .05, F_ * (i + 1) / 20, -1.35, -.35, "WOOD", W1, fine=True)
    for z in (-1.35, -.35): m.strip([(8.8, -.1, z), (3.3, F_ - .05, z)], [(8.8, -.4, z), (3.3, F_ - .35, z)], "WOOD", (0, 0, z + .85), col=W3); m.strip([(8.8, -.1, z), (3.3, F_ - .05, z)], [(8.8, -.4, z), (3.3, F_ - .35, z)], "WOOD", (0, 0, -z - .85), col=W3); m.tube([(8.8, .9, z), (3.3, F_ + .95, z)], .035, "WOOD", W2, 5, fine=True)
    m.paved.append((Point(0, 0).buffer(5), 7)); W.put(m, c[0], around(*c, 3)[1], c[1], 200)
    for way in (1157135325, 888351777): boardwalk(W, own.outline(way))
    O = own._map(); r = np.random.default_rng(55); put = []                                                                        # nests along the mapped streets of Doğanca and at the sanctuary's gate
    for ox, oz, reach, gap in ((-1634, -44640, 620, 110), (2958, -47279, 330, 120)):
        for i, t, g in O["lines"]:
            if t.get("highway") not in ("residential", "unclassified", "tertiary", "service") or g.length < 60: continue
            q = np.asarray(g.coords); q = np.stack([q[:, 0] - C.ORIGIN_E, C.ORIGIN_N - q[:, 1]], 1)
            if np.hypot(*(q - (ox, oz)).T).min() > reach: continue
            for p, n in zip(*along(q, 47, 12)[:2]):
                p = p + n * 5.2
                if np.hypot(*(p - (ox, oz))) < reach and all(np.hypot(*(p - b)) > gap for b in put) and cover(*p)[1] < -3: put.append(p)
    for k, p in enumerate(put[:30]): nest(W, p[0], p[1], k)
    animals()


def animals():
    """Places for the birds, buffaloes and horses of the delta: on land of the right kind, chosen by a fixed throw of dice."""
    r = np.random.default_rng(1945); L = {n: (np.array([x, z]), R_) for n, x, z, R_ in (("cernek", 5853, -44312, 900), ("balik", 7043, -37482, 1300), ("uzun", 8439, -37095, 500), ("tatli", 4824, -40399, 700), ("bati", 1545, -50343, 650), ("liman", 5301, -37791, 500))}
    movers["flocks"] = [[x, z, k, n, R_, h] for x, z, k, n, R_, h in ((-1500, -44700, 0, 26, 330, 190), (2700, -47000, 0, 22, 240, 130), (5200, -45400, 0, 18, 260, 165), (5560, -45540, 0, 18, 70, 58), (5500, -45480, 2, 11, 110, 8), (1545, -50343, 2, 20, 420, 26), (3900, -47700, 2, 14, 300, 16), (8439, -37095, 2, 18, 380, 20), (5301, -37791, 2, 14, 300, 18),
                                                                      (28500, -5490, 3, 16, 55, 11), (29300, -7100, 3, 24, 230, 17), (-40850, -44250, 3, 14, 130, 14), (-4448, -54030, 3, 12, 90, 16), (3100, -51800, 3, 14, 200, 13))]
    movers["rafts"] = []                                                                                                           # ducks and coots resting on the lakes
    for name, n, k in (("cernek", 60, 3), ("balik", 60, 3), ("tatli", 50, 2), ("uzun", 40, 1), ("bati", 46, 2), ("liman", 34, 1)):
        for _ in range(k):
            for _ in range(400):
                a = r.random() * TAU; q = L[name][0] + np.array([math.cos(a), math.sin(a)]) * L[name][1] * math.sqrt(r.random()); far = [cover(*(q + (30 * math.cos(t), 30 * math.sin(t))))[1] for t in np.linspace(0, TAU, 7)]
                if min(far) > 8 and all(np.hypot(*(q - w["at"][:2])) > 420 for w in movers["rafts"]): break
            else: continue
            movers["rafts"].append(dict(at=[round(float(q[0])), round(float(q[1])), round(float(ground(*q)), 2), 190, round(20 + 14 * r.random())], birds=[[round(float(v), 1) for v in r.normal(size=2) * (13, 8)] for _ in range(n)]))
    d = np.random.default_rng(1919); afloat = lambda x, z, n, spread, *of: movers["rafts"].append(dict(at=[x, z, round(float(ground(x, z)), 2), *of], birds=[[round(float(v), 1) for v in q] for q in d.normal(size=(n, 2)) * spread]))
    afloat(5500, -45452, 60, (13, 8), 170, 24); afloat(5512, -45408, 7, (9, 5), 260, 40, 4); afloat(7043, -37482, 8, (10, 6), 300, 45, 4)      # in front of the round hide; a few Dalmatian pelicans there and on Balık Gölü
    def herd(cx, cz, n, spread, ok, tries=4000):
        out = []; h0 = r.random() * 360
        for _ in range(tries):
            if len(out) >= n: break
            x, z = cx + r.normal() * spread, cz + r.normal() * spread; k, wat, can = cover(x, z)
            if ok(k, wat, can) and all(math.hypot(x - a[0], z - a[2]) > 3.2 for a in out): out.append([round(x, 1), round(float(ground(x, z)), 2), round(z, 1), round(h0 + r.normal() * 45) % 360, round(.88 + .2 * r.random(), 2)])
        return out
    land = lambda lo, hi: lambda k, wat, can: lo < wat < hi and can < .5 and k not in (1, 2, 6, 14)
    movers["buffalo"] = sum((herd(x, z, n, s, land(-60, 1.2)) for x, z, n, s in ((4050, -47350, 26, 45), (6050, -45700, 22, 40), (3300, -45900, 24, 55), (7900, -38900, 20, 45), (2500, -48700, 24, 50))), []); movers["horses"] = sum((herd(x, z, n, s, land(-400, -3)) for x, z, n, s in ((3300, -48000, 18, 40), (6900, -44900, 16, 35), (8650, -39500, 14, 38), (1700, -47700, 15, 40))), [])
    movers["waders"] = sum((herd(x, z, n, s, land(-7, 7)) for x, z, n, s in ((5400, -45350, 26, 160), (3950, -47950, 20, 130), (8450, -38750, 24, 170), (6900, -38700, 24, 220), (2300, -49400, 22, 170), (3050, -47150, 10, 90))), [])
    def hens(cx, cz, n, spread):
        """Purple swamphens feed on open ground beside the reeds."""
        out = []
        for _ in range(9000):
            if len(out) >= n: break
            x, z = cx + d.normal() * spread, cz + d.normal() * spread; k, wat, can = cover(x, z)
            if k != 9 and k not in (1, 2, 6, 14) and wat < .5 and can < .4 and any(cover(x + 9 * math.cos(t), z + 9 * math.sin(t))[0] == 9 for t in np.linspace(0, TAU, 9)) and all(cover(x + 3 * math.cos(t), z + 3 * math.sin(t))[0] != 9 for t in np.linspace(0, TAU, 7)):
                out.append([round(x, 1), round(float(ground(x, z)), 2), round(z, 1), round(d.random() * 360), round(.9 + .2 * d.random(), 2)])
        return out
    movers["swamphens"] = sum((hens(*q) for q in ((5480, -45620, 14, 150), (3950, -47950, 18, 130), (8440, -39000, 18, 150), (4900, -45700, 10, 170), (2300, -49400, 14, 170), (2958, -47200, 10, 120))), []); print("  swamphens", len(movers["swamphens"]))


# Landing pier -----------------------------------------------------------------------------------------------------------------
def figure(kind):
    """A standing or walking man in a long coat, 1.85 m, looking north; for statues."""
    b, P = F.bone, lambda s, u, f: (s, u, -f); st = (.0, .2, .3)[kind % 3]; sw = (.02, .16, .24)[kind % 3]
    q = [b(P(.09, .95, 0), P(.1, .5, st * .7), .1, .075), b(P(.1, .5, st * .7), P(.1, .08, st), .075, .055), b(P(.1, .05, st - .03), P(.1, .05, st + .17), .055, .045), b(P(-.09, .95, 0), P(-.1, .5, -st * .4), .1, .075), b(P(-.1, .5, -st * .4), P(-.1, .08, -st), .075, .055), b(P(-.1, .05, -st - .03), P(-.1, .05, -st + .17), .055, .045),
         b(P(0, 1.0, 0), P(0, .66, 0), .175, .235 if kind != 4 else .16), b(P(0, 1.05, 0), P(0, 1.4, .02), .165, .18), b(P(-.17, 1.43, 0), P(.17, 1.43, 0), .085, .085), b(P(0, 1.48, .01), P(0, 1.6, .02), .06, .055), F.egg(P(0, 1.69, .03), (.078, .115, .095))]
    for s in (-1, 1): q += [b(P(s * .235, 1.42, 0), P(s * .275, 1.16, -s * sw), .062, .052), b(P(s * .275, 1.16, -s * sw), P(s * .25, .92, -s * sw * .2 + .1), .05, .042)]
    q += [b(P(0, 1.77, .02), P(0, 1.88, .02), .092, .078)] if kind % 2 == 0 else [F.brick(P(0, 1.8, .02), (.1, .035, .11), .03), b(P(0, 1.775, .1), P(0, 1.765, .15), .05, .03)]
    return sculpt(F.join(q, .035), (-.42, -.03, -.55), (.42, 2.0, .5), .05, "BRONZE", (112, 94, 74), fine=True)


def iskele(W):
    """Tütün İskelesi, where the Bandırma's passengers landed on 19 May 1919: outline from the map, bronze figures of Mustafa Kemal Atatürk and 18 companions coming
    ashore (press).  Height of the deck, railing and the figures' places on it are assumed."""
    c0 = own.outline(497859601); q = np.array([c0[0], c0[1], c0[2], c0[3]]); c, w, d, h = frame4(q); a = math.radians(h); u = np.array([math.sin(a), -math.cos(a)])
    if u[0] < 0: h, u = h + 180, -u                                                                                                # local north looks out to sea
    e0, e1 = float(ground(*(c - u * d / 2))), float(ground(*(c + u * d / 2))); y = max(float(ground(*(c + u * s + np.array([-u[1], u[0]]) * v))) for s in np.arange(-d / 2, d / 2, 1) for v in np.linspace(-w / 2, w / 2, 7)) + .26; m = Mesh(); m.box(-w / 2, w / 2, -.22, 0, -d / 2, d / 2 + 6, "WOOD", W1); m.box(-w / 2 - .06, w / 2 + .06, -.5, -.2, -d / 2 - .06, d / 2 + 6, "WOOD", W3, skip="u")
    for z in np.arange(-d / 2 + .6, d / 2 + 5, 3.4):
        for x in (-w / 2 + .3, 0, w / 2 - .3): m.cyl(x, z, .17, -y - 3.5, -.2, "WOOD", W3, 8, cap=False)
    for x in (-w / 2 + .1, w / 2 - .1): rail(m, [(x, 0, -d / 2 + .1), (x, 0, d / 2)], 1.0, (np.sign(x), 0, 0))
    m.face([(-w / 2, 0, d / 2 + 6), (w / 2, 0, d / 2 + 6), (w / 2, -1.1, d / 2 + 13), (-w / 2, -1.1, d / 2 + 13)], "WOOD", UP, W1); [m.face([(s * w / 2, 0, d / 2 + 6), (s * w / 2, -1.1, d / 2 + 13), (s * w / 2, -1.6, d / 2 + 6)], "WOOD", (s, 0, 0), W3) for s in (-1, 1)]          # ramp to the shore
    rail(m, [(-w / 2 + .1, 0, -d / 2 + .1), (w / 2 - .1, 0, -d / 2 + .1)], 1.0, (0, 0, -1)); m.solid(0, 3, w / 2, d / 2 + 3, -.5, .02); f = [figure(k) for k in range(5)]; r = np.random.default_rng(19)
    m.put(f[2], 0, 0, 4.6, 180, 1.12); m.solid(0, 4.6, .35, .35, 0, 2.1)
    for k in range(18): x, z = (k % 3 - 1) * 1.45 + r.normal() * .16 + (.5 if k // 3 % 2 else 0), 2.2 - (k // 3) * 1.75 + r.normal() * .2; m.put(f[(k * 2 + k // 3) % 5], x, 0, z, 180 + r.normal() * 14, 1.03 + .05 * r.random())
    for z in np.arange(-d / 2 + 3, d / 2, 7.5): [m.tube([(x, 0, z), (x, 3.4, z)], .05, "STEEL", (46, 48, 50), 8) or m.lamp(x, 3.5, z, (1, .84, .6), size=.9) for x in (-w / 2 + .25, w / 2 - .25)]
    W.put(m.flood(), c[0], y, c[1], h); W.paved.append((Polygon(own.outline(1550731882)), 15))                                     # İstiklal Meydanı


# Cable car ----------------------------------------------------------------------------------------------------------------------
def teleferik(W):
    """Amisos cable car, 2005: about 320 m long, 62 m of rise, six cabins for six in two groups of three (Wikipedia).  Both stations stand on their map outlines;
    their looks, the height of the ropes and the colour of the cabins are assumed."""
    c, w, d, h = frame4(own.outline(547297662)); q, w2, d2, h2 = frame4(own.outline(547297664)); a, b = np.array([27089.8, -8680.1]), np.array([27000.4, -8371.9]); m = Mesh(); u = nrm(b - a); n = np.array([-u[1], u[0]]); ya, yb = float(ground(*a)), float(ground(*b)); ra, rb, G, sag = ya + 7.0, yb + 7.5, 2.6, 1.2
    def station(c, w, d, h, y, rope, front):
        s = Mesh(); H = rope - y + 2.2; fl = rope - y - 3.5
        s.box(-w / 2, w / 2, -1.2, fl, -d / 2, d / 2, "CONCRETE", (184, 180, 172)); f = front
        for sg in (-1, 1): s.box(*sorted((sg * (w / 2 - .25), sg * w / 2)), fl, H, -d / 2, d / 2, "GLASS", (62, 74, 84), skip="ud"); [s.box(*sorted((sg * (w / 2 - .3), sg * (w / 2 + .06))), fl, H, z - .14, z + .14, "SIGN", (214, 216, 216), skip="ud") for z in np.linspace(-d / 2 + .15, d / 2 - .15, 6)]
        s.box(-w / 2, w / 2, fl, H, *sorted((-f * d / 2, -f * (d / 2 - .25))), "PLASTER", (212, 210, 204), skip="ud"); rf = [(-w / 2 - .8, H), (0, H + 1.3), (w / 2 + .8, H)]
        for p0, p1 in zip(rf[:-1], rf[1:]): s.face([(p0[0], p0[1], -d / 2 - 1.4), (p1[0], p1[1], -d / 2 - 1.4), (p1[0], p1[1], d / 2 + 1.4), (p0[0], p0[1], d / 2 + 1.4)], "LEAD", UP, (150, 44, 40)); s.face([(p0[0], p0[1] - .3, -d / 2 - 1.4), (p1[0], p1[1] - .3, -d / 2 - 1.4), (p1[0], p1[1] - .3, d / 2 + 1.4), (p0[0], p0[1] - .3, d / 2 + 1.4)], "SIGN", -UP, (196, 198, 200), sky=170)
        for z, sg in ((-d / 2 - 1.4, -1), (d / 2 + 1.4, 1)): [s.face([(p0[0], p0[1] - .3, z), (p1[0], p1[1] - .3, z), (p1[0], p1[1], z), (p0[0], p0[1], z)], "SIGN", (0, 0, sg), (206, 208, 208)) for p0, p1 in zip(rf[:-1], rf[1:])]
        z = f * (d / 2 - 3.4); s.lathe([(G - .15, rope - y - .12), (G, rope - y), (G - .15, rope - y + .12)], 0, z, 28, "STEEL", (90, 94, 98)); s.cyl(0, z, .3, fl, rope - y + .4, "STEEL", (150, 152, 154), 12); [s.tube([(0, rope - y, z), (G * math.cos(t), rope - y, z + G * math.sin(t))], .06, "STEEL", (120, 124, 128), 5, fine=True) for t in np.linspace(0, TAU, 7)[:-1]]
        s.solid(0, 0, w / 2, d / 2, -1, fl); [s.solid(sg * w / 2, 0, .3, d / 2, fl, H) for sg in (-1, 1)]; s.solid(0, 0, w / 2 + .8, d / 2 + 1.4, H - .3, H + 1.2); s.paved.append((box(-w / 2 - 2, -d / 2 - 2, w / 2 + 2, d / 2 + 2), 7)); return s
    hd = math.degrees(math.atan2(u[0], -u[1])); fl = lambda h_: 0 if math.cos(math.radians(h_ - hd)) > 0 else 180
    W.put(station(c, w, d, h, ya, ra, -1), c[0], ya, c[1], h + fl(h)); W.put(station(q, w2, d2, h2, yb, rb, 1), q[0], yb, q[1], h2 + fl(h2)); t = np.linspace(0, 1, 25)
    for sg in (-1, 1):
        p = a + u * 2 + (b - a - 4 * u) * t[:, None] + n * sg * G; y = ra + (rb - ra) * t - 4 * sag * t * (1 - t); m.tube(np.stack([p[:, 0], y, p[:, 1]], 1), .035, "STEEL", (58, 60, 62), 5, ends=False); m.tube(np.stack([p[:, 0], y - .28, p[:, 1]], 1), .02, "STEEL", (58, 60, 62), 4, ends=False, fine=True)
    W.join(m); movers["lift"] = [[round(float(v), 2) for v in (*(a + u * 2), ra, *(b - u * 2), rb, sag, G)]]


# Lights along the coast -----------------------------------------------------------------------------------------------------------
def dry(p, least=12, most=160):
    """The nearest place on land, `least` metres from the water: listed positions are rough and the coast of the deltas moves."""
    for r in np.arange(0, most, 5.0):
        for a in np.arange(0, 2 * math.pi, 5 / max(r, 5)):
            q = p + r * np.array([math.cos(a), math.sin(a)])
            if cover(*q)[1] < -least and all(cover(*(q + 10 * np.array(o)))[1] < -4 for o in ((1, 0), (-1, 0), (0, 1), (0, -1))): return q
    return p


def fenerler(W):
    """Lighthouses and harbour lights with their real colour, height and rhythm (US NGA list of lights 113 as copied into the map).  Shapes of the towers are assumed."""
    O = own._map(); L = [(i, t, np.array(A.app(*p), "f8").ravel()) for i, t, p in O["points"] if str(t.get("seamark:type", "")).startswith("light")]; col = dict(white=(1, .97, .9), red=(1, .06, .03), green=(.1, 1, .35), yellow=(1, .78, .2)); done = set()
    house = [(t, p) for i, t, p in L if t.get("man_made") == "lighthouse"]
    for i, t, p in L:
        if t.get("seamark:type") == "light_major" and house: t, p = dict(t), house[0][1]                                             # the list gives whole minutes; the mapped tower is the better place
        elif t.get("man_made") == "lighthouse": continue
        k = (round(p[0] / 40), round(p[1] / 40)); c = str(t.get("seamark:light:colour", "white")); num = lambda n, v: float(str(t.get("seamark:light:" + n) or v).split(";")[0]); H, per, grp, rg = num("height", 7), num("period", 0), num("group", 1), num("range", 4)
        if k in done: continue
        if c == "white" and H >= 14: p = dry(p)
        done.add(k); g = max(float(ground(*p)), 0.0); m = Mesh(); big = c == "white" and H >= 14; h = max(H - g, 4.0); PC = dict(red=(168, 40, 36), green=(38, 120, 74), yellow=(206, 170, 50)).get(c, (226, 226, 222)); ch = str(t.get("seamark:light:character", "F"))
        if big:
            m.lathe([(2.5, -2), (2.5, .5), (1.75, .55), (1.25, h - 1.6), (1.75, h - 1.35), (1.75, h - 1.1), (0, h - 1.1)], 0, 0, 20, "PLASTER", (228, 228, 224)); m.cyl(0, 0, .85, h - 1.1, h + .75, "GLASS", (90, 100, 108), 12); m.lathe([(1.1, h + .75), (.5, h + 1.35), (0, h + 1.6)], 0, 0, 12, "SIGN", (150, 40, 36)); z = np.linspace(0, TAU, 13)
            [rail(m, [(1.7 * math.cos(z[j]), h - 1.1, 1.7 * math.sin(z[j])), (1.7 * math.cos(z[j + 1]), h - 1.1, 1.7 * math.sin(z[j + 1]))], .95, (math.cos(z[j]), 0, math.sin(z[j]))) for j in range(12)]; m.box(-.45, .45, .5, 2.4, -1.8, -1.6, "WOOD", (90, 60, 44)); m.solid(0, 0, 1.6, 1.6, -1, h + 1)
        else: m.cyl(0, 0, 1.1, -3, .5, "CONCRETE", (166, 162, 154), 12); m.lathe([(.5, .5), (.34, h - .6), (.6, h - .5), (.6, h - .35), (0, h - .35)], 0, 0, 12, "SIGN", PC); m.cyl(0, 0, .22, h - .35, h + .2, "GLASS", (90, 100, 108), 8); m.solid(0, 0, .6, .6, -1, h)
        flash = ch.startswith("Fl") or ch.startswith("Oc"); m.lamp(0, h - .1, 0, col.get(c, col["white"]), mode=5 if flash and per else 0, phase=(per + 100 * (grp - 1)) * (-1 if ch.startswith("Oc") else 1) if flash and per else 0, size=1.2 + rg * .28); W.put(m, p[0], g, p[1])


def turbinler(W):
    """Wind turbines on the southern and eastern ridges: places from the map; hub 80 m and rotor 117 m (published for turbines of Kayadüzü) are used for all."""
    O = own._map(); out = []
    for i, t, p in O["points"]:
        if t.get("generator:source") != "wind": continue
        x, z = (float(v) for v in np.ravel(A.app(*p))); g = float(ground(x, z)); out.append([round(x, 1), round(g, 1), round(z, 1), 80, 117, round((i * .6180339) % 1, 3)])
        W.solid(x, z, 1.9, 1.9, g - 2, g + 78); W.lamp(x, g + 82.6, z, (1, .06, .03), mode=4, phase=i % 6, size=1.6)
    movers["turbines"] = out


def ruzgar_tulumu(W):
    """Windsocks of Samsun-Çarşamba airport where its chart shows them (DHMİ, ADC): mast of 6 m, sock of 3.6 m."""
    for s, t in ((146.3, 164.5), (718.9, 268.7), (2841.3, 151.1)):
        x, z = (float(v) for v in A.LTFH(s, t)); g = float(ground(x, z)); m = Mesh(); m.cyl(0, 0, .07, -.5, 6.1, "STEEL", (206, 208, 206), 8); m.lathe([(.44, 5.55), (.47, 5.55), (.47, 5.6), (.44, 5.6)], .5, 0, 14, "STEEL", (60, 62, 64)); m.solid(0, 0, .15, .15, 0, 6)
        W.put(m, x, g, z); movers.setdefault("socks", []).append([round(x, 2), round(g + 5.6, 2), round(z, 2)])


SITES = [stadium, hall, sheraton, saat_kuleleri, gogceli, cetinkaya, carsamba, kus_cenneti, iskele, teleferik, fenerler, turbinler, ruzgar_tulumu]
