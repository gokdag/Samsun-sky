"""The landmarks of Samsun, modelled one by one from published dimensions, photographs under free licences and map outlines.

Every function builds one landmark in a local frame that faces north (x right, y up, z back) and says where its measures
come from; what no source gives is marked "assumed".  Moving parts (flags, cabins, animals) live in src/world/Movers.ts
and get their places from data/landmarks written by main().
"""
import json, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parts import *
import parts, sites
from monument import lamps as lights


# Kavak ----------------------------------------------------------------------------------------------------------------------
def kavak(W):
    """Flag pole of Kavak: 116 m high, 92 t, flag 57 x 35 m (press); its place from the map. Its thickness and base are assumed."""
    x, z = A.app(36.07445, 41.08255); lo, hi = around(x, z, 7); m = Mesh(); H = 116.0
    m.cyl(0, 0, 6.2, lo - hi - 1.0, .45, "CONCRETE", (176, 172, 164), 28); m.cyl(0, 0, 2.6, .45, 1.6, "CONCRETE", (186, 182, 174), 20); m.solid(0, 0, 6.2, 6.2, -2, .45)
    prof = [(1.28, 1.6)] + [(1.25 - .86 * t, 1.7 + (H - 2.2) * t) for t in np.linspace(0, 1, 9)]; m.lathe(prof, 0, 0, 20, "SIGN", (226, 228, 230)); m.lathe([(1.7, 1.6), (1.7, 1.75), (1.25, 1.9)], 0, 0, 20, "STEEL", (180, 182, 186))
    for h in (13.7, 25.8, 37.9, 50, 62, 74): r = 1.25 - .86 * h / H; m.lathe([(r + .06, h - .12), (r + .06, h + .12)], 0, 0, 20, "STEEL", (170, 172, 176))                       # joints of its sections
    m.lathe([(.4, H - .6), (.62, H - .4), (.62, H - .1), (.2, H), (0, H)], 0, 0, 14, "BRONZE", (222, 178, 84)); m.solid(0, 0, 1.3, 1.3, 0, 60); m.solid(0, 0, .8, .8, 60, H)
    for a in range(8): t = a * math.pi / 4; m.box(5.2 * math.cos(t) - .3, 5.2 * math.cos(t) + .3, .45, .95, 5.2 * math.sin(t) - .3, 5.2 * math.sin(t) + .3, "STEEL", (70, 74, 78)); m.lamp(5.0 * math.cos(t), 1.1, 5.0 * math.sin(t), (1, .92, .78), size=1.6)
    m.lamp(0, H + .5, 0, (1, .05, .02), mode=4, size=3); m.lamp(0, H * .5, 1.2, (1, .05, .02), mode=4, size=2); m.flood(); m.paved.append((Point(0, 0).buffer(9), 7)); W.put(m, x, hi, z); flag(x, hi + H - 1.2, z, 57, 35)
    x, z = A.app(36.38493, 41.23578); lo, hi = around(x, z, 4); m = Mesh(); H = 60.0                                                                                              # a second one above Canik; its height is assumed
    m.cyl(0, 0, 3.6, lo - hi - 1, .4, "CONCRETE", (176, 172, 164), 20); m.lathe([(.72, .4), (.26, H)], 0, 0, 16, "SIGN", (226, 228, 230)); m.lathe([(.3, H - .2), (.4, H), (.2, H + .4), (0, H + .4)], 0, 0, 12, "BRONZE", (222, 178, 84)); m.solid(0, 0, .7, .7, 0, H); m.lamp(0, H + .7, 0, (1, .05, .02), mode=4, size=2); W.put(m.flood(), x, hi, z); flag(x, hi + H - .8, z, 27, 18)


# Bandirma -------------------------------------------------------------------------------------------------------------------
def cowl(m, x, y, z, r, h, col=(214, 182, 112), inside=(150, 44, 36)):
    """Ventilator with a bell mouth that looks ahead (-z), h metres high to the middle of the mouth."""
    a = np.concatenate([[0, 0], np.linspace(0, math.pi / 2, 9)]); b = 1.35 * r; up = np.concatenate([[y, y + h - b], y + h - b + b * np.sin(a[2:])]); back = np.concatenate([[z, z], z - b * (1 - np.cos(a[2:]))])
    up = np.append(up, [y + h, y + h]); back = np.append(back, [z - b - .35 * r, z - b - .6 * r]); a = np.append(a, [math.pi / 2] * 2); R = r * np.concatenate([[1, 1], np.linspace(1, 1.35, 9), [1.75, 2.0]]); w = np.linspace(0, 2 * math.pi, 19)[:-1]
    ring = lambda i, q, d=0.0: np.stack([x + q * np.cos(w), up[i] + q * np.sin(w) * np.sin(a[i]), back[i] + d + q * np.sin(w) * np.cos(a[i])], 1)
    m.skin(np.array([ring(i, R[i]) for i in range(len(a))]), "SIGN", col, fine=True); m.tube([(x, y + .02, z), (x, y + .06, z)], 1.25 * r, "SIGN", col, 18, fine=True)
    g = [ring(len(a) - 1, R[-1]), ring(len(a) - 1, R[-1] * .97, .01), ring(len(a) - 2, R[-2] * .95), ring(len(a) - 3, R[-3] * .9, .1 * r)]
    for A, B in zip(g[:-1], g[1:]): m.add(np.concatenate([A, B]), None, [t for i in range(18) for t in ((i, (i + 1) % 18, 18 + i), ((i + 1) % 18, 18 + (i + 1) % 18, 18 + i))], "SIGN", None, inside, fine=True)
    m.add(np.concatenate([[g[-1].mean(0)], g[-1]]), (0, 0, -1), [(0, i + 1, (i + 1) % 18 + 1) for i in range(18)], "SIGN", None, (40, 22, 20), fine=True)


def turned(m, q, y, z, kind, col, n, **k):
    """A body of revolution round an axis from port to starboard through (y, z): q holds (x, radius) from its inner to its outer end."""
    q = sorted(q, key=lambda e: e[0]) if q[0][0] <= q[-1][0] else q[::-1]; g = Mesh().lathe([(r, x) for x, r in q], 0, 0, n, kind, col, **k)
    for p_, n_, kd, uv, c, sky, idx, fine in g.parts: m.add(np.stack([p_[:, 1], y + p_[:, 0], z + p_[:, 2]], 1), np.stack([n_[:, 1], n_[:, 0], n_[:, 2]], 1), idx, kind, uv, c, sky, fine)


def foredeck_gear(m, deck, Z, half):
    """What stands on the raised foredeck of a small steamer of 1878: windlass with its chains, bitts, a hatch, a ventilator, a coil of rope.  Type and measures are assumed.
    deck(a), Z(a), half(a): height of the deck, place along the ship and half its width, a metres from the stern."""
    IRON, OIL, RUST, ROPE = (58, 56, 53), (42, 40, 38), (92, 66, 50), (186, 160, 112); k = dict(fine=True); y, z = deck(42.55), Z(42.55); X = lambda q, r, kind="STEEL", col=IRON, n=16: turned(m, q, y + .47, z, kind, col, n, **k)
    m.box(-1.02, 1.02, y - .1, y + .07, z - .52, z + .50, "WOOD", (120, 92, 62)); m.box(-.66, .66, y + .07, y + .11, z - .44, z + .42, "STEEL", OIL, **k)
    for sg in (-1, 1):                                                                                                               # side frames, warping heads, chain wheels, brake wheels
        side = [(z - .40, .10), (z + .38, .10), (z + .30, .24), (z + .12, .58), (z - .12, .58), (z - .30, .24)]; A = [(sg * .52, y + h, q) for q, h in side]; C_ = [(sg * .59, y + h, q) for q, h in side]
        m.face(A, "STEEL", (-sg, 0, 0), IRON); m.face(C_, "STEEL", (sg, 0, 0), IRON); [m.face([A[i], A[(i + 1) % 6], C_[(i + 1) % 6], C_[i]], "STEEL", (0, (A[i][1] + A[(i + 1) % 6][1]) / 2 - y - .3, (A[i][2] + A[(i + 1) % 6][2]) / 2 - z), IRON, **k) for i in range(6)]
        X([(sg * .64, .0), (sg * .64, .20), (sg * .68, .205), (sg * .72, .17), (sg * .80, .135), (sg * .90, .13), (sg * .97, .15), (sg * 1.01, .185), (sg * 1.04, .185), (sg * 1.05, .165), (sg * 1.05, .0)], None, n=18)
        X([(sg * .20, .0), (sg * .20, .25), (sg * .225, .255), (sg * .25, .20), (sg * .30, .17), (sg * .35, .20), (sg * .375, .255), (sg * .40, .25), (sg * .40, .0)], None, col=OIL, n=16)
        c = np.array([sg * .47, y + .74, z + .52]); w = np.linspace(0, 2 * math.pi, 17); m.tube([c + (0, -.6, 0), c], .018, "STEEL", IRON, 6, **k); m.tube([c + (.15 * math.cos(t), 0, .15 * math.sin(t)) for t in w], .013, "STEEL", RUST, 5, ends=False, **k); [m.tube([c, c + (.15 * math.cos(t), 0, .15 * math.sin(t))], .008, "STEEL", RUST, 4, ends=False, **k) for t in w[:-1:4]]
    X([(-.62, .055), (.62, .055)], None, n=10); X([(-.05, .0), (-.05, .30), (.05, .30), (.05, .0)], None, col=OIL, n=30); r = np.linspace(0, 2 * math.pi, 31)[:-1]
    for t in r: q = np.array([0, y + .47 + .315 * math.sin(t), z + .315 * math.cos(t)]); m.tube([q - (.045, 0, 0), q + (.045, 0, 0)], .018, "STEEL", IRON, 4, **k)                                     # teeth of the great wheel
    m.tube([(-.50, y + .30, z + .37), (.50, y + .30, z + .37)], .035, "STEEL", IRON, 8, **k); m.tube([(-.06, y + .30, z + .37), (.06, y + .30, z + .37)], .085, "STEEL", OIL, 14, **k)
    for sg in (-1, 1): m.tube([(sg * .44, y + .13, z + .36), (sg * .44, y + .43, z + .40)], .075, "STEEL", OIL, 12, **k); m.tube([(sg * .44, y + .43, z + .40), (sg * .44, y + .52, z + .41)], .018, "STEEL", RUST, 6, **k)              # steam cylinders
    def link(c, along, flat, L=.15, R=.045, r=.013):
        along, flat = nrm(np.asarray(along, "f8")), nrm(np.asarray(flat, "f8")); w = np.linspace(0, 2 * math.pi, 13); h = L / 2 - R
        m.tube([c + along * (R * math.sin(t) + h * np.sign(round(math.sin(t), 6))) + flat * R * math.cos(t) for t in w], r, "STEEL", RUST, 5, ends=False, **k)
    for sg in (-1, 1):                                                                                                               # chains from the wheels to the pipes in the bow
        a = np.array([sg * .30, y + .22, z - .20]); b = np.array([sg * .55, deck(44.85) + .10, Z(44.85)]); n = int(np.linalg.norm(b - a) / .115)
        for i in range(n + 1): t = i / n; c = a + (b - a) * t - (0, .10 * math.sin(math.pi * t), 0); d = b - a - np.array([0, .10 * math.pi * math.cos(math.pi * t), 0]); s_ = nrm(np.cross(d, UP)); link(c, d, s_ if i % 2 else np.cross(s_, nrm(d)))
        m.put(Mesh().lathe([(.20, -.02), (.20, .03), (.15, .085), (.115, .09), (.10, .04)], 0, 0, 16, "STEEL", OIL, **k), b[0], deck(44.85), b[2] - .04)
        for q in (40.35, 45.6):                                                                                                      # bitts
            x = sg * (half(q) - .46); u = deck(q); m.box(x - .13, x + .13, u - .02, u + .05, Z(q) - .36, Z(q) + .36, "STEEL", OIL, **k)
            for o in (-.2, .2): m.put(Mesh().lathe([(.075, .04), (.07, .34), (.095, .37), (.098, .41), (.08, .43), (0, .435)], 0, 0, 14, "STEEL", OIL, **k), x, u, Z(q) + o)
    y, z = deck(38.35), Z(38.35)                                                                                                     # hatch to the crew's room with a lid of planks, to port
    m.box(-1.62, -.86, y - .1, y + .46, z - .40, z + .44, "SIGN", (222, 222, 218)); m.face([(-1.67, y + .46, z + .49), (-.81, y + .46, z + .49), (-.81, y + .58, z - .45), (-1.67, y + .58, z - .45)], "WOOD", UP, (140, 84, 52)); m.face([(-1.67, y + .46, z - .45), (-.81, y + .46, z - .45), (-.81, y + .58, z - .45), (-1.67, y + .58, z - .45)], "WOOD", (0, 0, -1), (120, 70, 44))
    for x, sg in ((-1.67, -1), (-.81, 1)): m.face([(x, y + .46, z + .49), (x, y + .46, z - .45), (x, y + .58, z - .45)], "WOOD", (sg, 0, 0), (120, 70, 44))
    cowl(m, 1.45, y, z, .10, .84)
    w = np.linspace(0, 2 * math.pi * 5, 5 * 22 + 1); y, z = deck(40.9), Z(40.9)                                                       # coil of rope to starboard aft of the bitts
    for i, (r0, h) in enumerate(((.12, .022), (.13, .062))): m.tube([(1.05 + (r0 + .037 * t / 6.283) * math.cos(t), y + h, z + .95 + (r0 + .037 * t / 6.283) * math.sin(t)) for t in w], .02, "PLASTER", ROPE, 5, **k)


LOOKS = 190                                                                                                                          # where he looks: over the starboard bow to the town
def bandirma(W):
    """The Bandırma, full-size replica: 47.7 m long, 6.8 m broad (Wikipedia tr/en); the ship stands since 12 July 2026 on İstiklal Meydanı
    beside the Tütün İskelesi, place and direction from the map.  Everything above the hull is measured in photographs of 2008 and 2012."""
    m = Mesh(); L, RED, BLACK, WHITE, TRIM, BUFF, DECK = 47.7, (150, 44, 36), (30, 31, 34), (224, 225, 222), (164, 66, 48), (214, 182, 112), (156, 128, 92)
    I = lambda t: (lambda a: np.interp(a, *zip(*t))); Z = lambda a: L / 2 - np.asarray(a, "f8")                     # a: metres from the stern
    D = I([(0, 4.25), (5, 3.98), (14, 3.58), (24, 3.5), (34, 3.64), (37.3, 3.86), (42, 4.1), (47.7, 4.5)]); B = I([(0, .35), (.4, 1.35), (1.2, 2.1), (3, 2.8), (6, 3.22), (10, 3.4), (30, 3.4), (35, 3.18), (39, 2.62), (43, 1.72), (46, .78), (47.7, .07)])
    K = I([(0, 3.25), (.8, 2.55), (1.6, 1.75), (2.3, .9), (2.8, 0), (47.7, 0)]); Wl = I([(0, .2), (1.6, .8), (3, 1.35), (6, 2.55), (10, 3.3), (30, 3.38), (35, 3.0), (39, 2.2), (43, 1.15), (46, .42), (47.7, .05)]); Fl = I([(0, .05), (4, .3), (8, 1.5), (14, 2.45), (30, 2.5), (36, 1.55), (41, .55), (46, .12), (47.7, .03)])
    a = np.unique(np.concatenate([np.linspace(0, 3, 9), np.linspace(3, 47.7, 40)])); PL = 1.25
    def ring(s, part):
        k, d, pl = float(K(s)), float(D(s)), max(PL, float(K(s)) + .02)
        w = float(Wl(s)); f = float(Fl(s)); q = [(0, k), (f, k + .1), (f + .72 * (w - f), k + .34 * (pl - k)), (w, pl)] if part == "low" else [(w, pl), (w + .5 * (float(B(s)) - w) + .05, (pl + d) / 2), (float(B(s)), d)]
        side = [(x, y, float(Z(s))) for x, y in q]; return [(-x, y, z) for x, y, z in side[::-1]] + side[1:] if part == "low" else side
    m.skin(np.array([ring(s, "low") for s in a]), "SIGN", RED, wrap=False)
    up = np.array([ring(s, "up") for s in a]); m.skin(up, "SIGN", BLACK, wrap=False); m.skin(up * (-1, 1, 1), "SIGN", BLACK, wrap=False)
    for sg in (-1, 1): e = np.array([(sg * (max(float(Wl(s)), .05) + .015), max(PL, float(K(s)) + .02), float(Z(s))) for s in a]); m.strip(e, e + (0, .07, 0), "SIGN", (sg, 0, 0), col=WHITE); e = np.array([(sg * (float(B(s)) + .03), float(D(s)) - .32, float(Z(s))) for s in a]); m.strip(e, e + (0, .05, 0), "SIGN", (sg, 0, 0), col=(66, 66, 70), fine=True)
    def deck(s0, s1, y, kind="WOOD", col=DECK, inset=.03):
        s = np.unique(np.concatenate([[s0, s1], a[(a > s0) & (a < s1)]])); q = np.stack([np.maximum(B(s) - inset, .02), D(s) + y, Z(s)], 1); m.strip(q * (-1, 1, 1), q, kind, (0, 1, 0), v=None, col=col, swap=True)
    deck(0, 37.3, -.06); deck(37.3, 47.7, 1.06)
    fc = a[(a >= 37.3)]; fc = np.concatenate([[37.3], fc])
    for sg in (-1, 1):                                                                                                              # white bulwark of the raised forecastle
        b0 = np.stack([sg * B(fc), D(fc), Z(fc)], 1); b1 = np.stack([sg * (B(fc) + .06), D(fc) + 1.1 + .16 * (fc - 37.3) / 10.4, Z(fc)], 1); m.strip(b0, b1, "SIGN", (sg, 0, -.2), col=WHITE); m.strip(b0, b1, "SIGN", (-sg, 0, .2), col=(200, 200, 198))
        for s in (38.5, 40.0, 41.6, 43.1): c = np.array([sg * (float(B(s)) + .05), float(D(s)) + .45, float(Z(s))]); r = .16; w = np.linspace(0, 2 * math.pi, 13)[:-1]; t = nrm([float(B(s + .5) - B(s - .5)) * sg, 0, -1.0]); n = nrm(np.cross(t, UP)) * (1 if np.cross(t, UP)[0] * sg > 0 else -1); m.add([c + n * .02 + t * r * math.cos(k) + UP * r * math.sin(k) for k in w], n, [(0, i, i + 1) for i in range(1, 11)], "GLASS", None, (24, 26, 30), fine=True)
        rail(m, [(sg * float(B(s)), float(D(s)) + 1.1 + .16 * (s - 37.3) / 10.4, float(Z(s))) for s in np.linspace(37.3, 47.4, 12)], .75, (sg, 0, 0)); rail(m, [(sg * (float(B(s)) - .05), float(D(s)), float(Z(s))) for s in np.linspace(.2, 14.2, 14)], .95, (sg, 0, 0)); rail(m, [(sg * (float(B(s)) - .05), float(D(s)), float(Z(s))) for s in np.linspace(27.2, 37.2, 9)], .95, (sg, 0, 0))
    m.face([(-B(37.3), D(37.3) - .06, Z(37.3)), (B(37.3), D(37.3) - .06, Z(37.3)), (B(37.3), D(37.3) + 1.1, Z(37.3)), (-B(37.3), D(37.3) + 1.1, Z(37.3))], "SIGN", (0, 0, 1), WHITE)
    def house(s0, s1, w, y0, y1, win=(), roof=None, trim=.14, over=.25, col=WHITE):
        m.box(-w, w, y0, y1, float(Z(s1)), float(Z(s0)), "SIGN", col, skip="d"); m.solid(0, float(Z((s0 + s1) / 2)), w, (s1 - s0) / 2, y0, y1)
        if roof: m.box(-w - over, w + over, y1, y1 + trim, float(Z(s1)) - over, float(Z(s0)) + over, "SIGN", roof)
        for s, u, ww, h in win:
            for sg in (-1, 1): m.box(sg * w - .02, sg * w + .02, y0 + u, y0 + u + h, float(Z(s)) - ww / 2, float(Z(s)) + ww / 2, "GLASS", (36, 42, 48), fine=True)
    dk = lambda s: float(D(s)) - .06
    house(3.3, 9.6, 1.95, dk(6), dk(6) + 1.95, [(s, .95, .5, .55) for s in (4.3, 5.4, 7.6, 8.7)], TRIM); [m.box(sg * 1.95 - .02, sg * 1.95 + .02, dk(6) + .05, dk(6) + 1.75, float(Z(6.9)), float(Z(6.2)), "WOOD", (112, 62, 40), fine=True) for sg in (-1, 1)]       # poop house
    for s in (.9, 3.2, 6.4, 9.8): [m.tube([(sg * (float(B(s)) - .15), dk(s), float(Z(s))), (sg * (float(B(s)) - .15), dk(s) + 2.15, float(Z(s)))], .025, "SIGN", WHITE, 5, fine=True) for sg in (-1, 1)]
    for sg in (-1, 1): m.tube([(sg * (float(B(s)) - .15), dk(s) + 2.15, float(Z(s))) for s in (.9, 3.2, 6.4, 9.8)], .03, "SIGN", TRIM, 5, fine=True)
    house(14.1, 27.4, 2.75, dk(20), dk(20) + .85); top = dk(20) + .85                                                                 # casing over boiler and engine
    house(21.6, 28.1, 2.0, top, top + 2.05, [(25.2, 1.05, .35, .35), (26.2, 1.05, .35, .35), (27.2, 1.05, .35, .35)]); [m.box(sg * 2.0 - .02, sg * 2.0 + .02, top + .05, top + 1.8, float(Z(s)) - .36, float(Z(s)) + .36, "WOOD", (112, 62, 40), fine=True) for sg in (-1, 1) for s in (22.6, 24.2)]
    fl = top + 2.05; m.box(-2.9, 2.9, fl, fl + .1, float(Z(28.4)), float(Z(21.4)), "WOOD", (196, 192, 184)); house(23.4, 27.8, 1.85, fl + .1, fl + 2.45, [(s, 1.25, .5, .7) for s in (24.0, 24.75, 26.3, 27.05)], TRIM, .12, .55)                                          # wheelhouse with windows all round its front
    for i in range(5): x = -1.4 + i * .7; m.box(x - .27, x + .27, fl + 1.35, fl + 2.05, float(Z(27.8)) - .02, float(Z(27.8)) + .02, "GLASS", (36, 42, 48), fine=True)
    rl = [(-2.85, fl + .1, float(Z(28.35))), (2.85, fl + .1, float(Z(28.35)))]; rail(m, rl, .95, (0, 0, -1)); [rail(m, [(sg * 2.85, fl + .1, float(Z(28.35))), (sg * 2.85, fl + .1, float(Z(21.45)))], .95, (sg, 0, 0)) for sg in (-1, 1)]
    fx = float(Z(19.3)); m.lathe([(.86, top), (.7, top + .25), (.68, top + 4.75)], 0, fx, 20, "SIGN", BUFF); m.lathe([(.7, top + 4.75), (.7, top + 5.65), (.6, top + 5.7), (.55, top + 5.0)], 0, fx, 20, "SIGN", (28, 28, 30)); m.solid(0, fx, .7, .7, top, top + 5.7)                         # funnel
    for sg in (-1, 1):                                                                                                               # two crossed anchors on it
        g = unary_union([LineString(q).buffer(.05) for q in ([(-.34, -.4), (.34, .4)], [(.34, -.4), (-.34, .4)], [(-.52, -.12), (-.42, -.42), (-.1, -.5)], [(.52, -.12), (.42, -.42), (.1, -.5)], [(-.1, .46), (-.4, .24)], [(.1, .46), (.4, .24)])])
        for g in getattr(g, "geoms", [g]):
            p, t = triangulate(shapely.segmentize(g, .12)); w = p[:, 0] / .69; m.add(np.stack([sg * .695 * np.cos(w), top + 2.9 + p[:, 1], fx - .695 * np.sin(w)], 1), (sg, 0, 0), t, "SIGN", None, (176, 40, 34), fine=True)
        cowl(m, sg * .62, top, float(Z(21.0)), .16, 2.7, BUFF)                                                                         # ventilators
        s = np.linspace(-1.9, 1.9, 9); hb = .72 * np.sqrt(np.clip(1 - (s / 1.95) ** 2, 0, 1)) + .02; c = np.array([sg * 2.35, top + 1.35, float(Z(17.7))])                                                            # lifeboats
        m.skin(np.array([[c + (hh * math.sin(k), .78 * (.55 if abs(math.cos(k)) < .1 else 0) - .55 * abs(math.cos(k)) * (hh / .74) ** .5 + .35, q) for k in np.linspace(-math.pi / 2, math.pi / 2, 9)] for q, hh in zip(s, hb)]), "SIGN", (228, 228, 224), wrap=False)
        m.add([c + (0, .76, q) + (x * h_, 0, 0) for q, h_ in zip(s, hb) for x in (-1, 1)], (0, 1, 0), [(2 * i + a_, 2 * i + b_, 2 * i + c_) for i in range(8) for a_, b_, c_ in ((0, 1, 2), (1, 3, 2))], "SIGN", None, (170, 172, 168))
        for q in (-1.35, 1.35): m.tube([(sg * 2.9, top, c[2] + q), (sg * 2.95, top + 2.3, c[2] + q), (sg * 2.6, top + 2.9, c[2] + q), (sg * 2.3, top + 2.85, c[2] + q)], .05, "SIGN", WHITE, 6, fine=True)
    def mast(s, h, rake, boom):
        b, t = np.array([0, dk(s), float(Z(s))]), np.array([0, dk(s) + h, float(Z(s)) + rake]); m.tube([b, b + (t - b) * .55, t], np.array([.21, .17, .08]), "SIGN", BUFF, 10); m.solid(0, float(Z(s)) + rake / 2, .3, .3 + rake / 2, dk(s), dk(s) + h)
        e = b + (0, boom[1], boom[0]); m.tube([b + (0, .5, .25), e], np.array([.13, .09]), "SIGN", BUFF, 8); hd = b + (t - b) * .74; m.tube([hd, e], .018, "STEEL", (60, 60, 62), 3, fine=True); m.tube([e, e - (0, boom[1] - 1.6, 0)], .02, "STEEL", (50, 50, 52), 3, fine=True); m.box(-.1, .1, e[1] - boom[1] + 1.4, e[1] - boom[1] + 1.7, e[2] - .1, e[2] + .1, "STEEL", (40, 40, 42), fine=True)
        for sg in (-1, 1):                                                                                                           # shrouds with ratlines
            F_ = [np.array([sg * (float(B(s)) - .02), dk(s) + .1, float(Z(s)) + o]) for o in (-.7, .1, .9)]
            for f in F_: m.tube([f, hd], .018, "STEEL", (52, 50, 48), 3, fine=True)
            for i in range(1, 22): k = i / 26; m.tube([F_[0] + (hd - F_[0]) * k, F_[2] + (hd - F_[2]) * k], .012, "STEEL", (70, 60, 50), 3, fine=True)
        return b, t, hd
    mast(14.7, 15.8, 1.75, (5.5, 7.2)); _, tp, hd = mast(36.8, 17.4, 2.4, (7.1, 6.1))
    for q in (tp, hd): m.tube([q, (0, float(D(47)) + 1.2, float(Z(47.2)))], .018, "STEEL", (60, 60, 62), 3, fine=True)
    m.tube([(0, dk(46.9) + 1.1, float(Z(46.9))), (0, dk(46.9) + 3.3, float(Z(47.2)))], .03, "SIGN", WHITE, 5, fine=True)
    foredeck_gear(m, lambda q: float(D(q)) + 1.06, lambda q: float(Z(q)), lambda q: float(B(q)))
    for sg in (-1, 1):                                                                                                               # anchors at the bow, names
        c = np.array([sg * (float(B(44.0)) + .1), float(D(44)) + .5, float(Z(44.0))]); m.tube([c + (0, .75, .5), c, c - (0, .55, .45)], .07, "STEEL", (24, 24, 26), 6); m.tube([c + (0, .05, -.95), c - (0, .5, .35), c - (0, .75, -.35)], .06, "STEEL", (24, 24, 26), 6)
        for s, h in ((43.2, .46), (3.4, .4)):
            t = nrm(np.array([sg * float(B(s + 1.4) - B(s - 1.4)), 0, -2.8])); y = float(D(s)) - 1.02; k = float((D(s) - y - .2) / (D(s) - PL)); w = float(B(s)) * (1 - k) + float(Wl(s)) * k; write(m, "BANDIRMA", h, (sg * (w + .13), y, float(Z(s))), t * sg, UP, "SIGN", (232, 232, 230), .02, .95, .92)
    m.tube([(0, dk(.4), float(Z(.5))), (0, dk(.4) + 2.6, float(Z(-.7)))], .035, "SIGN", (222, 222, 220), 5)
    # gangway on the starboard side, as at the old berth; keel blocks and shores
    for i in range(13): m.box(3.3 + i * .27, 3.6 + i * .27, 3.55 - i * .285, 3.62 - i * .285, float(Z(10.6)), float(Z(9.6)), "STEEL", (196, 198, 200), fine=True)
    for q in (10.6, 9.6): m.tube([(3.3, 3.62, float(Z(q))), (6.9, -.1, float(Z(q)))], .05, "STEEL", (216, 217, 218), 5); m.tube([(3.3, 4.6, float(Z(q))), (6.9, .9, float(Z(q)))], .03, "STEEL", (216, 217, 218), 5, fine=True)
    for s in np.arange(4, 46, 3.5): m.box(-.45, .45, -.75, float(K(s)) + .02, float(Z(s)) - .3, float(Z(s)) + .3, "CONCRETE", (150, 146, 140))
    for s in (9, 16, 23, 30, 36):
        for sg in (-1, 1): m.tube([(sg * (float(Wl(s)) + 1.5), -.7, float(Z(s))), (sg * float(Wl(s)), 1.35, float(Z(s)))], .09, "STEEL", (120, 124, 128), 6)
    post = 39.6; m.solid(0, float(Z(post)), .35, .35, 0, float(D(post)) + 2.9)                                                          # Mustafa Kemal Pasha on the raised foredeck; reaches down to the keel, so that no gap opens below it
    m.solid(0, 0, 3.3, 20.5, 0, 3.9); m.solid(0, float(Z(43.5)), 1.3, 4, 0, 5.3); m.solid(0, float(Z(2)), 2.2, 2, 1.5, 4.2)
    p = own.outline(554505019)[:-1]; c = p.mean(0); u, _, vt = np.linalg.svd(p - c); d = vt[0] * (1 if vt[0][0] > 0 else -1); hd_ = math.degrees(math.atan2(d[0], -d[1])); q = (p - c) @ d; mid = c + d * (q.max() + q.min()) / 2; lo, hi = around(*mid, 24); y = max(hi, 1.6) + .12
    pad = shapely.affinity.rotate(box(-8.5, -28.5, 8.5, 28.5), 0); m.prism(pad, -.95 - (y - lo) - 1, -.75, "CONCRETE", (158, 152, 142), top="PAVING", top_col=(166, 158, 146)); m.paved.append((pad.buffer(2), 7))
    for sg in (-1, 1):                                                                                                               # flood lamps along both sides
        for s in (-20, -7, 7, 20): m.box(sg * 7.4 - .2, sg * 7.4 + .2, -.75, -.35, s - .3, s + .3, "STEEL", (60, 62, 66), fine=True); m.lamp(sg * 7.4, -.2, s, (1, .92, .78), size=.8)
    contact(m, 0, float(Z(post)), .42, lambda z: D(L / 2 - z) + 1.06, "WOOD", DECK, lambda x, z: (L / 2 - z - 37.3, x + B(L / 2 - z) - .03))
    t = math.radians(LOOKS - hd_); C = np.array([0, float(D(post)) + 1.06, float(Z(post))]); ahead, right = np.array([math.sin(t), 0, -math.cos(t)]), np.array([math.cos(t), 0, math.sin(t)])
    for x, u, z, _ in lights.BANDIRMA:                                                                                               # two small floodlights on the deck before him
        c = C + right * x - ahead * z; b = C - c; b[1] = 0; b = nrm(b); w = np.cross(UP, b); g = nrm(b + UP * .9); v = np.cross(g, w); B = lambda i, j, k: c + UP * .17 + w * i + v * j + g * k
        for f, e in (([(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], g), ([(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)], -g), ([(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)], -w), ([(1, -1, -1), (1, -1, 1), (1, 1, 1), (1, 1, -1)], w), ([(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)], -v), ([(-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)], v)):
            m.face([B(i * .10, j * .065, k * .035) for i, j, k in f], "STEEL", e, (44, 45, 48), fine=True)
        m.face([B(i * .085, j * .05, .037) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))], "LAMP", g, (255, 240, 214), fine=True); m.tube([c, c + UP * .14], .018, "STEEL", (44, 45, 48), 6, fine=True)
    m.flood(); W.put(m, mid[0], y + .75, mid[1], hd_); h = math.radians(hd_); s = -float(Z(post)); stand = [round(float(q), 3) for q in (mid[0] + math.sin(h) * s, y + .75 + D(post) + 1.06, mid[1] - math.cos(h) * s)]
    movers["monuments"] = [dict(files=[["bandirma", "painted"], ["bandirma-head", "painted"]], at=stand, heading=LOOKS, shadow=2048, flood=.006, lamps=lights.BANDIRMA, aim=lights.BANDIRMA_AIM, spill=1, body=[.25, 1.75], floor=[.22, .155, .09])]          # the figure itself comes from pipeline/monument
    s = -float(Z(-.7)); flag(mid[0] + math.sin(h) * s, y + .75 + dk(.4) + 2.55, mid[1] - math.cos(h) * s, 1.8, 1.2)


# Büyük Cami -----------------------------------------------------------------------------------------------------------------
def buyuk_cami(W):
    """Büyük Cami (Ulu Cami, 1884): 18.30 x 30.20 m on a platform of 1.10 m, dome 15.90 m wide on an octagon with 16 windows, four corner turrets, three small
    domes, a portico of five arches, two minarets of about 35 m with one balcony (thesis, Atatürk Üniversitesi, pp. 144-151). Heights of walls: from photographs, +-1 m."""
    m = Mesh(); ST, ST2, LD = (158, 145, 121), (150, 137, 114), (124, 130, 136); w = 9.15; Zp, Zm, Zh, Ze = -15.1, -10.4, -3.6, 15.1; R, Lf = (1, 0, 0), (-1, 0, 0)
    m.box(-w - 1.1, w + 1.1, -3, 0, Zp - 1.1, Ze + 1.1, "STONE", ST2, skip="d", solid=True)                                          # platform
    for i in range(6): m.box(-3.6 - i * .32, 3.6 + i * .32, -.18 * (i + 1) - .02, -.18 * i, Zp - 1.1 - .34 * (i + 1), Zp - 1.1, "STONE", (148, 142, 130), skip="s"); m.box(w + 1.1, w + 1.1 + .34 * (i + 1), -.18 * (i + 1) - .02, -.18 * i, 3.4 - i * .32, 7.4 + i * .32, "STONE", (148, 142, 130), skip="w")
    # portico: five glazed arches, one at each end
    hp = 6.3; arcs = [arch(u, .95, 2.5, 4.35) for u in (-7.1, -3.55, 3.55, 7.1)] + [arch(0, .02, 2.5, 5.28)]; wall(m, (0, 0, Zp), Lf, box(-w, 0, w, hp), arcs, "STONE", ST, .45, bars=(.42, .5), rim=.24); wall(m, (w, 0, (Zp + Zm) / 2), (0, 0, -1), box((Zp - Zm) / 2, 0, (Zm - Zp) / 2, hp), [arch(0, .95, 2.5, 4.35)], "STONE", ST, .45, bars=(.42, .5), rim=.24)
    wall(m, (-w, 0, (Zp + Zm) / 2), (0, 0, 1), box((Zp - Zm) / 2, 0, (Zm - Zp) / 2, hp), [arch(0, .95, 2.5, 4.35)], "STONE", ST, .45, bars=(.42, .5), rim=.24)
    for u in (-8.88, -5.32, -1.78, 1.78, 5.32, 8.88): m.box(u - .27, u + .27, 0, 4.35, Zp - .16, Zp, "STONE", ST, skip="s"); m.box(u - .36, u + .36, 0, .85, Zp - .24, Zp, "STONE", ST2, skip="s"); m.box(u - .34, u + .34, 4.1, 4.38, Zp - .24, Zp, "STONE", (170, 157, 133), skip="s")
    m.box(-1.15, 1.15, 0, 2.75, Zp + .3, Zp + .42, "WOOD", (74, 52, 40)); m.box(-2.6, 2.6, 3.1, 3.2, Zp - 1.6, Zp, "STEEL", (54, 56, 60)); m.box(-1.0, 1.0, 2.75, 3.1, Zp - .3, Zp - .2, "SIGN", (58, 78, 150)); y = cornice(m, -w, w, Zp, Zm + .4, hp, "STONE", (168, 155, 131), ((.14, .18), (.3, .18), (.2, .24)))
    a = np.linspace(0, math.pi, 13); zc, rz = (Zp + Zm) / 2, (Zm - Zp) / 2 + .1; v = np.stack([0 * a, y + 1.15 * np.sin(a), zc - rz * np.cos(a)], 1); m.strip(v - (w, 0, 0), v + (w, 0, 0), "LEAD", (0, 1, 0), 0, None, None, LD, swap=True)                       # lead barrel vault
    for sg in (-1, 1): m.add(v + (sg * w, 0, 0), (sg, 0, 0), [(0, i, i + 1) for i in range(1, 12)], "STONE", v[:, [2, 1]], ST)
    # middle part, a little higher, with three small domes
    hm = 8.4; side = lambda s0, s1, h, H: [s for s in H]
    for sg in (-1, 1):
        r = (0, 0, -1) if sg > 0 else (0, 0, 1); wall(m, (sg * w, 0, (Zm + Zh) / 2), r, box((Zm - Zh) / 2, 0, (Zh - Zm) / 2, hm), [arch(sg * -1.6, 1.2, 1.35, 3.0), arch(sg * -1.6, 5.1, 1.35, 2.4)], "STONE", ST, .5, bars=(.45, .5), rim=.2)
    m.face([(-w, hp, Zm), (w, hp, Zm), (w, hm, Zm), (-w, hm, Zm)], "STONE", (0, 0, -1), ST); y = cornice(m, -w, w, Zm, Zh + .3, hm, "STONE", (168, 155, 131), ((.14, .18), (.3, .18), (.16, .16)))
    for x in (-5.0, 0, 5.0): m.lathe([(2.35, y - .02), (2.35, y + .55), (2.5, y + .6)], x, (Zm + Zh) / 2 + .35, 8, "STONE", ST, a0=math.pi / 8, a1=2 * math.pi + math.pi / 8); dome(m, x, (Zm + Zh) / 2 + .35, 2.25, y + .6, 1.75, LD, 24, alem=.55)
    # prayer hall: two rows of windows, three to a side
    hh = 11.8
    for sg in (-1, 1):
        r = (0, 0, -1) if sg > 0 else (0, 0, 1); zc = (Zh + Ze) / 2; H = [arch(u, v, 1.5, h) for u in (-5.6, 0, 5.6) for v, h in ((1.2, 3.5), (6.3, 3.0))]; wall(m, (sg * w, 0, zc), r, box((Zh - Ze) / 2, 0, (Ze - Zh) / 2, hh), H, "STONE", ST, .55, bars=(.5, .55), rim=.22)
        for u in (Zh + .45, Zh + 6.4, Ze - 6.4, Ze - .45): m.box(sg * w - (.18 if sg < 0 else 0), sg * w + (.18 if sg > 0 else 0), 0, hh, u - .42, u + .42, "STONE", ST)
    wall(m, (0, 0, Ze), R, box(-w, 0, w, hh), [arch(u, v, 1.5, h) for u in (-5.2, 5.2) for v, h in ((1.2, 3.5), (6.3, 3.0))], "STONE", ST, .55, bars=(.5, .55), rim=.22); star(m, (0, 8.0, Ze), R, .85); m.face([(-w, hm, Zh), (w, hm, Zh), (w, hh, Zh), (-w, hh, Zh)], "STONE", (0, 0, -1), ST)
    for sg in (-1, 1): star(m, (sg * w, 10.35, (Zh + Ze) / 2), (0, 0, -sg), .55)
    for u in (-w + .45, 0, w - .45): m.box(u - .42, u + .42, 0, hh if u else 6.9, Ze, Ze + .18, "STONE", ST)
    y = cornice(m, -w, w, Zh, Ze, hh, "STONE", (168, 155, 131), ((.15, .2), (.36, .22), (.2, .2)))
    zc = (Zh + Ze) / 2; r8 = 8.55 / math.cos(math.pi / 8)                                                                              # octagon with two windows a side
    for i in range(8):
        t = i * math.pi / 4; n = np.array([math.sin(t), 0, math.cos(t)]); wd = 2 * 8.55 * math.tan(math.pi / 8); wall(m, np.array([0, y, zc]) + n * 8.55, (math.cos(t), 0, -math.sin(t)), box(-wd / 2, 0, wd / 2, 2.7), [arch(u, .45, 1.15, 1.85) for u in (-1.65, 1.65)], "STONE", ST, .4, bars=(.4, .45), rim=.14, frame=.055)
    m.lathe([(r8 + .02, y + 2.7), (r8 + .28, y + 2.8), (r8 + .28, y + 3.02), (7.95, y + 3.08)], 0, zc, 8, "STONE", (168, 155, 131), a0=math.pi / 8, a1=2 * math.pi + math.pi / 8, sharp=10); dome(m, 0, zc, 8.1, y + 3.05, 6.6, LD, 56, alem=1.35)
    for sx in (-1, 1):
        for z in (Zh + 1.35, Ze - 1.35): m.lathe([(1.35, y), (1.35, y + 2.9), (1.55, y + 3.0), (1.55, y + 3.2)], sx * (w - 1.35), z, 8, "STONE", ST, a0=math.pi / 8, a1=2 * math.pi + math.pi / 8, sharp=10); dome(m, sx * (w - 1.35), z, 1.4, y + 3.2, 1.3, LD, 16, alem=.5)
    # minarets
    for sx in (-1, 1):
        x, z = sx * (w - 1.35), Zm + 1.5; m.box(x - 1.5, x + 1.5, 6, 10.1, z - 1.5, z + 1.5, "STONE", ST); cornice(m, x - 1.5, x + 1.5, z - 1.5, z + 1.5, 10.1, "STONE", (168, 155, 131), ((.12, .15), (.24, .15)))
        m.lathe([(1.35, 10.4), (1.66, 10.9), (1.72, 11.4), (1.52, 12.0), (1.12, 12.45), (1.2, 12.6), (1.2, 12.85), (1.02, 13.0), (.94, 24.0), (1.02, 24.1), (1.02, 24.3), (1.2, 24.6), (1.42, 24.8), (1.66, 25.15), (1.86, 25.35), (1.86, 25.5)], x, z, 20, "STONE", ST, sharp=30)
        m.lathe([(1.86, 25.5), (.8, 25.5)], x, z, 20, "PAVING", (150, 142, 126)); m.lathe([(1.82, 25.5), (1.82, 26.55), (1.7, 26.6), (1.7, 25.5)], x, z, 20, "STONE", (166, 153, 130)); m.lathe([(.84, 25.5), (.8, 30.3), (1.0, 30.4), (1.0, 30.6)], x, z, 16, "STONE", ST)
        m.lathe([(1.08, 30.6), (.62, 32.1), (.05, 34.2)], x, z, 16, "LEAD", LD); m.lathe([(.05, 34.0), (.14, 34.3), (.05, 34.5), (.1, 34.7), (0, 35.3)], x, z, 8, "BRONZE", (222, 178, 84), sharp=80); m.solid(x, z, 1.5, 1.5, 0, 12.5); m.solid(x, z, 1.05, 1.05, 12, 34.5); m.solid(x, z, 1.8, 1.8, 24.6, 26.6)
        for k in range(8): t = k * math.pi / 4; m.lamp(x + 1.8 * math.cos(t), 26.8, z + 1.8 * math.sin(t), (.5, 1, .6), size=.35)
    m.solid(0, (Zp + Zm) / 2, w, (Zm - Zp) / 2, 0, hp + 1.6); m.solid(0, (Zm + Zh) / 2, w, (Zh - Zm) / 2, 0, hm + .5); m.solid(0, (Zh + Ze) / 2, w, (Ze - Zh) / 2, 0, hh + .6); [m.solid(0, zc, r, r, 12, h) for r, h in ((7.9, 15.4), (6.2, 18.6), (3.6, 20.8))]
    m.paved.append((box(-w - 9, Zp - 12, w + 9, Ze + 4), 7)); m.flood(); p = own.outline(244702425)[:-1]; c = p.mean(0); lo, hi = around(*c, 17); W.put(m, c[0], hi + 1.0, c[1], 170.5 - 180)


# monuments ------------------------------------------------------------------------------------------------------------------
PARK = ((497859638, 2.2), (497859639, 2.2), (497859640, 2.6), (497859644, 2.4), (497859645, 2.4), (497859643, 1.8), (497859646, 1.8), (497859647, 1.8))      # paths round the Statue of Honour, half their width (assumed)
def onur(W):
    """Statue of Honour, 1932. The rider and the pedestal come from pipeline/monument; here stands what surrounds them, measured in the photographs of 2014 to 2023 whose cameras are known:
    a round island (radius 6.95 m) with a square paving, steps that fan out at its corners, four beds between them that slope down to the kerb, with golden euonymus, marigolds and a clipped
    hedge (as in 2021), black masts with floodlights, bronze coloured posts with a bowl. The left side is measured (+-0.15 m), the right one taken as its mirror image.
    The ground is the plane that own.LEVELLED lays below the park; the paving of the island lies half a metre above it."""
    X, Z = A.app(36.33647, 41.28909); Y = around(X, Z, 7.1, 48)[1] + .52; H = 320; m = Mesh(); rnd = np.random.default_rng(1932); ST, DK, CO = (163, 160, 152), (112, 113, 116), (150, 148, 144); h_ = math.radians(H)
    low = lambda x, z: ground(X + np.asarray(x) * math.cos(h_) - np.asarray(z) * math.sin(h_), Z + np.asarray(x) * math.sin(h_) + np.asarray(z) * math.cos(h_)) - Y      # ground below a place of the local frame
    pol = lambda r, a: np.stack([r * np.sin(a), -r * np.cos(a)], -1)                                                                    # a: radians clockwise from the front
    disc = lambda r: Polygon(pol(r, np.linspace(0, 2 * math.pi, 121)[:-1])); arms = [45, 135, 225, 315]; HALF, END = 3.74, 3.70          # paving to the beds, ends of the beds beside the steps
    corners = unary_union([box(min(sx * END, sx * 9), min(sz * END, sz * 9), max(sx * END, sx * 9), max(sz * END, sz * 9)) for sx in (-1, 1) for sz in (-1, 1)])
    m.prism(unary_union([box(-HALF, -HALF, HALF, HALF), corners.intersection(disc(5.95))]), -.6, 0, "STONE", ST, top="PAVING", top_col=(172, 168, 160))
    for r0, r1, y in ((5.9, 6.28, -.125), (6.23, 6.62, -.25)): m.prism(corners.intersection(disc(r1).difference(disc(r0))), -.9, y, "STONE", CO)          # the steps; the lowest one is the kerb
    m.prism(disc(6.95).difference(disc(6.60)), -1.6, -.37, "STONE", DK, top_col=CO)
    beds = [g for g in disc(6.61).difference(unary_union([box(-HALF, -HALF, HALF, HALF), corners])).geoms if g.area > 2]
    soil = lambda x, z: -.05 - .29 * np.clip((np.hypot(x, z) - 5.0) / 1.55, 0, 1)
    for g in beds:
        m.cap(g, soil, "EARTH", (92, 70, 52)); q = np.asarray(shapely.segmentize(shapely.geometry.polygon.orient(g).exterior, .3).coords); d = np.diff(q, axis=0)                                # soil, and a low edging where it stands above the steps
        for (x0, z0), (x1, z1), (dx, dz) in zip(q[:-1], q[1:], d):
            if min(abs(x0), abs(z0), abs(x1), abs(z1)) > END - .02: m.face([(x0, -.9, z0), (x1, -.9, z1), (x1, float(soil(x1, z1)) + .03, z1), (x0, float(soil(x0, z0)) + .03, z0)], "STONE", (dz, 0, -dx), DK)
        rim = g.intersection(disc(6.44)).difference(disc(6.02)); x0, z0, x1, z1 = g.bounds; wide = x1 - x0 > z1 - z0
        middle = box(-2.75, z0, 2.75, z1) if wide else box(x0, -2.75, x1, 2.75); inner = box(-4.72, -4.72, 4.72, 4.72)
        gold = g.buffer(.06).intersection(disc(6.5)).difference(middle.difference(inner)).difference(rim.intersection(middle.buffer(.35)).buffer(.02))
        green = rim.intersection(middle.buffer(.33)).buffer(-.02); mid = g.intersection(middle).difference(inner.buffer(.04)).difference(rim.buffer(.03))
        hedge(m, green, soil, .37, [(58, 84, 38), (72, 100, 44), (48, 72, 34), (86, 112, 52)], rnd, .040, 90, (50, 72, 36), .03, quad=False)
        hedge(m, gold, lambda x, z: soil(x, z) - (.15 * np.clip((4.75 - np.maximum(np.abs(x), np.abs(z))) / .9, 0, 1) if wide else .09 * np.clip((5.35 - np.abs(x)) / .5, 0, 1)), .27, [(150, 170, 44), (182, 190, 58), (120, 150, 44), (204, 206, 82), (96, 130, 42)], rnd, .058, 110, (126, 138, 44), .06)
        hedge(m, mid.buffer(-.02), soil, .20, [(64, 98, 42), (80, 116, 50), (54, 86, 38)], rnd, .055, 70, (54, 80, 38), .04, quad=False)
        x0, z0, x1, z1 = mid.bounds; p = rnd.uniform((x0, z0), (x1, z1), (int((x1 - x0) * (z1 - z0) * 170), 2)); p = p[shapely.contains(mid.buffer(-.05), shapely.points(p))]; c = np.sin(p[:, 0] * 2.3 + 1.0) + np.sin(p[:, 1] * 2.9) + rnd.normal(size=len(p)) * .8
        for on, cols in ((c > -.2, [(238, 128, 18), (228, 104, 14), (244, 146, 30)]), (c <= -.2, [(250, 196, 44), (246, 180, 30), (252, 208, 70)])): q = p[on]; blooms(m, np.stack([q[:, 0], soil(q[:, 0], q[:, 1]) + .20 + rnd.uniform(-.02, .07, len(q)), q[:, 1]], 1), .034, cols, rnd)
    black, bronze = (30, 30, 31), (96, 73, 48)
    for i, a in enumerate(arms):
        x, top, z, _ = lights.ONUR[i]; t = nrm(np.array([-x, 0, -z])); w = np.array([-t[2], 0, t[0]])                                    # mast with its floodlight
        m.tube([(x, -.4, z), (x, top - .15, z)], .038, "SIGN", black, 8); c = np.array([x, top, z]); u = nrm(np.array([t[0] * .8, .6, t[2] * .8])); v = np.cross(u, w); B = lambda i, j, k: c + w * i + v * j + u * k
        for f, e in (([(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], u), ([(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)], -u), ([(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)], -w), ([(1, -1, -1), (1, -1, 1), (1, 1, 1), (1, 1, -1)], w), ([(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)], -v), ([(-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)], v)):
            m.face([B(i * .21, j * .15, k * .09) for i, j, k in f], "SIGN", e, (62, 62, 64), fine=True)
        m.face([B(i * .18, j * .12, .092) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))], "LAMP", u, (236, 240, 246), fine=True); m.lamp(*(c + u * .1), (1, .97, .90), to=(t[0], t[2]), size=.7)
        x, z = pol(*((5.07, math.radians(a + (8.2 if a == 45 else -8.2))) if a in (45, 315) else (5.22, math.radians(a + (8.8 if a == 225 else -8.8)))))                                               # post with a bowl, 2.66 m high
        m.lathe([(.075, -.2), (.075, -.02), (.045, .02), (.042, 2.20), (.05, 2.24), (.06, 2.30), (.155, 2.42), (.225, 2.56), (.235, 2.61), (.25, 2.62), (.25, 2.66), (.225, 2.67), (.205, 2.62), (0, 2.56)], x, z, 18, "BRONZE", bronze, sharp=40)
    for a in (0, 90, 180, 270):                                                                                                         # floodlight box before each face
        c = np.array(lights.ONUR[4 + a // 90][:3]); t = nrm(np.array([-c[0], 0, -c[2]])); w = np.array([-t[2], 0, t[0]]); up = nrm(np.array([t[0] * .75, .66, t[2] * .75])); v = np.cross(up, w); B = lambda i, j, k: c + w * i + v * j + up * k
        for f, e in (([(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], up), ([(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)], -up), ([(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)], -w), ([(1, -1, -1), (1, -1, 1), (1, 1, 1), (1, 1, -1)], w), ([(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)], -v), ([(-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)], v)):
            m.face([B(i * .17, j * .10, k * .06) for i, j, k in f], "STEEL", e, (58, 58, 62), fine=True)
        m.face([B(i * .15, j * .08, .062) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))], "LAMP", up, (255, 236, 200), fine=True); m.tube([(c[0], -.4, c[2]), (c[0], c[1] - .05, c[2])], .025, "STEEL", (58, 58, 62), 6, fine=True)
    # paving: the round place and the paths of the park as the map has them, laid on the ground
    way = lambda i: shapely.transform(LineString(own.outline(i)), lambda v: np.stack([(v[:, 0] - X) * math.cos(h_) + (v[:, 1] - Z) * math.sin(h_), -(v[:, 0] - X) * math.sin(h_) + (v[:, 1] - Z) * math.cos(h_)], 1))
    paths = unary_union([way(i).buffer(r) for i, r in PARK]).intersection(disc(62)); flat = unary_union([disc(13.4), paths]).buffer(1.2).buffer(-1.2).difference(disc(6.8))
    for i in range(-32, 32):
        for j in range(-32, 32):
            g = flat.intersection(box(i * 2, j * 2, i * 2 + 2, j * 2 + 2))
            for g in getattr(g, "geoms", [g]):
                if g.geom_type != "Polygon" or g.area < 1e-3: continue
                p, t = triangulate(g); m.add(np.stack([p[:, 0], low(p[:, 0], p[:, 1]) + .04, p[:, 1]], 1), (0, 1, 0), t, "PAVING", p, (141, 140, 137), hug=True)
    # lawns of the park between the paths, watered and mown (photographs of 2006 to 2023)
    here = lambda q: [(x * math.cos(h_) + z * math.sin(h_), -x * math.sin(h_) + z * math.cos(h_)) for x, z in q]
    lawn = Polygon(here(own.HONOUR_PARK)).intersection(disc(60)).difference(unary_union([flat.buffer(.05), disc(7), Point(*here([own.HONOUR_BASIN[:2]])[0]).buffer(own.HONOUR_BASIN[2] + .6)]))
    for i in range(-32, 32):
        for j in range(-32, 32):
            g = lawn.intersection(box(i * 2, j * 2, i * 2 + 2, j * 2 + 2))
            for g in getattr(g, "geoms", [g]):
                if g.geom_type != "Polygon" or g.area < 1e-3: continue
                p, t = triangulate(g); f = np.sin(p[:, 0] * .61 + 1) * np.sin(p[:, 1] * .47) + .5 * np.sin(p[:, 0] * 1.7 + p[:, 1] * 1.3); m.add(np.stack([p[:, 0], low(p[:, 0], p[:, 1]) + .03, p[:, 1]], 1), (0, 1, 0), t, "GRASS", p, np.array([66, 117, 81]) * (1 + .06 * f)[:, None], hug=True)
    m.paved.append((flat.union(disc(7)).buffer(.3), 7)); y = 4.10; m.solid(0, 0, 1.7, 1.98, 0, 3.4); m.solid(0, 0, 2.46, 2.46, -.5, .44); m.solid(0, 0, 1.36, 1.7, 3.3, y + .3); m.solid(0, 0, 6.2, 6.2, -1.6, -.05)
    for a0, a1, l0, l1, z0, z1 in ((-2.05, .55, -.62, .66, 4.1, 5.5), (-2.5, -1.9, -.2, .2, 4.6, 6.3), (-1.9, -.1, -.58, .56, 5.4, 6.5), (-1.2, 1.5, -.58, .53, 6.2, 7.2), (1.4, 2.3, -.5, .65, 5.85, 6.95),     # horse: hind legs, tail, quarters, barrel, forelegs,
                                   (-.4, 1.08, -.6, .3, 7.1, 8.72), (-.25, .52, -.85, .87, 5.75, 6.9), (-1.3, .13, -.7, .73, 5.8, 7.3), (-1.48, -.2, -.36, .68, 7.2, 8.3), (-1.46, -.64, -.28, .35, 8.2, 8.88)):    # head; rider: boots, thighs and sabre, trunk, head
        m.solid(-(l0 + l1) / 2, -(a0 + a1) / 2, (l1 - l0) / 2, (a1 - a0) / 2, z0, z1)                                                  # metres ahead, to the left and up, measured on the bronze
    m.flood(lambda p: np.clip((11.5 - np.hypot(p[:, 0], p[:, 2])) / 4.0, 0, 1) * np.where(np.hypot(p[:, 0], p[:, 2]) > 7.0, .5, 1)); W.put(m, X, Y, Z, H)
    movers["monuments"] = [dict(files=[["onur-horse", "bronze"], ["onur-rider", "bronze"], ["onur-plates", "bronze"], ["onur-stone", "painted"]], at=[round(float(q), 3) for q in (X, Y, Z)], heading=H, shadow=3072, flood=.004, lamps=lights.ONUR, aim=lights.ONUR_AIM, spill=.04, body=[1.85, 4.1])]


def amazon(W):
    """Amazon monument in Batıpark: figure, pedestal and walls after photographs, outlines from the map; the total of about 12.5 m follows from the pedestal's 4.5 m width in them. Lions 10 m high (Dünya)."""
    b, j = F.bone, F.join; BR = (74, 74, 78); P = lambda x, y, z=0.0: (x, y, -z); fig = []                                             # z: towards the viewer; she holds the spear in her right hand
    legs = []
    for s in (-1, 1): legs += [b(P(s * .2, .06, .02), P(s * .2, .06, .2), .065, .05), b(P(s * .2, .1), P(s * .185, .5, .03), .06, .085), b(P(s * .2, .12), P(s * .2, .26), .075, .085), b(P(s * .185, .52, .03), P(s * .11, .98), .085, .115)]
    skirt = lambda p: np.maximum(np.maximum(np.hypot(p[:, 0] * .86, p[:, 2]) - (.155 + .32 * np.clip(1.12 - p[:, 1], 0, 1) + .012 * np.sin(np.arctan2(p[:, 0], p[:, 2]) * 18)), p[:, 1] - 1.12), .70 - p[:, 1]) * .8
    body = [F.egg(P(0, 1.2), (.165, .2, .12)), F.egg(P(0, 1.36, .005), (.205, .17, .13)), b(P(-.2, 1.47), P(.2, 1.47), .075, .075), b(P(0, 1.48), P(0, 1.6), .055, .05), F.egg(P(-.085, 1.36, .1), (.075, .075, .06)), F.egg(P(.085, 1.36, .1), (.075, .075, .06))]
    head = [F.egg(P(0, 1.69, .012), (.083, .118, .1)), b(P(0, 1.665, .11), P(0, 1.69, .1), .014, .014)]; hair = [F.egg(P(0, 1.73, -.02), (.105, .1, .11)), b(P(-.075, 1.72, -.03), P(-.115, 1.46, -.02), .045, .05), b(P(.075, 1.72, -.03), P(.115, 1.46, -.02), .045, .05), b(P(0, 1.7, -.08), P(0, 1.42, -.1), .08, .07)]
    arms = [b(P(-.25, 1.45), P(-.33, 1.2, .02), .062, .05), b(P(-.33, 1.2, .02), P(-.27, 1.3, .22), .05, .038), F.ball(P(-.265, 1.31, .235), .045), b(P(.25, 1.45), P(.33, 1.2, .0), .062, .05), b(P(.33, 1.2, 0), P(.3, 1.12, .2), .05, .038)]
    m = Mesh(); k = 3.6; f = j([j(legs, .03), skirt, j(body, .035), j(head, .015), j(hair, .03), j(arms, .02)], .02); g = Mesh(); sculpt(f, (-.5, -.02, -.42), (.5, 1.9, .3), .0165, "BRONZE", BR, g); shield = []
    # crescent shield (pelta) on her left arm, spear
    c = Point(0, 0).buffer(.3, 24).difference(Point(0, .27).buffer(.17, 24)); o = np.array(P(.405, 1.22, .1)); n = nrm((1, 0, -.35)); r = nrm(np.cross(UP, n)); q, t = triangulate(c)
    for d, sg in ((.03, 1), (0, -1)): g.add(o + q[:, :1] * r + q[:, 1:] * UP + n * d, n * sg, t, "BRONZE", q, (88, 88, 92))
    e = np.asarray(c.exterior.coords); g.strip(o + e[:, :1] * r + e[:, 1:] * UP, o + e[:, :1] * r + e[:, 1:] * UP + n * .03, "BRONZE", np.array([r * a[0] + UP * a[1] for a in e]), col=BR); sp = P(-.29, 0, .245), P(-.27, 2.2, .22); g.tube([sp[0], sp[1]], .0155, "BRONZE", (110, 106, 116), 8); g.lathe([(.016, 2.19), (.036, 2.24), (0, 2.4)], sp[1][0], sp[1][2], 6, "STEEL", (190, 190, 192))
    H = 4.35; m.put(g, 0, H + .3, 0, 0, k); ST, GR = (172, 172, 170), (150, 152, 152); m.box(-1.55, 1.55, H, H + .32, -1.45, 1.45, "STONE", ST)
    for a, b_, y0, y1, col in ((2.35, 2.2, -1.2, .35, GR), (2.42, 2.28, .35, .6, (176, 132, 84)), (2.42, 2.28, H - .35, H - .1, (176, 132, 84)), (2.3, 2.15, H - .1, H, ST)): m.box(-a, a, y0, y1, -b_, b_, "STONE" if col != (176, 132, 84) else "PLASTER", col)
    m.skin(np.array([[(sx * a, h, sz * b_) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for a, b_, h in ((2.25, 2.1, .6), (2.05, 1.92, H - .35))]), "STONE", ST, smooth=False)
    for i in range(4):                                                                                                               # a relief panel on each side, corner blocks
        t = i * math.pi / 2; n = np.array([math.sin(t), 0, -math.cos(t)]); r = np.array([-math.cos(t), 0, -math.sin(t)]) * -1.0; r = np.cross(UP, n); d = 2.2 if i % 2 == 0 else 2.33; up = nrm(UP - n * .05); at = n * (d - .16) + UP * .95
        g = box(-1.28, 0, 1.28, 2.75); q, tr = triangulate(g); m.add(at + q[:, :1] * r + q[:, 1:] * up + n * .0, n, tr, "BRONZE", q, (62, 62, 66)); fr = box(-1.45, -.16, 1.45, 2.91).difference(g); q, tr = triangulate(fr); m.add(at + q[:, :1] * r + q[:, 1:] * up + n * .12, n, tr, "STONE", q, (186, 186, 182))
        for u, h in ((-.6, 1.9), (.55, 1.6)):
            for a, b_, w in (((u - .22, .35), (u, .95), .11), ((u + .22, .35), (u, .95), .11), ((u, .95), (u + .05, h - .45), .2), ((u, h - .2), (u, h - .16), .13), ((u, h - .5), (u + .45, h - .25), .07)): c = LineString([a, b_]).buffer(w, 4); q, tr = triangulate(c); m.add(at + q[:, :1] * r + q[:, 1:] * up + n * .05, n, tr, "BRONZE", q, (92, 92, 96), fine=True)
        for sg in (-1, 1):
            for l in range(7): c = at + r * sg * 1.72 + up * (.12 + l * .4) + n * .1; [m.add([c + r * a * .2 + up * b_ * .13 for a, b_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))], n, [(0, 1, 2), (0, 2, 3)], "STONE", None, (190, 190, 186), fine=True)]
    m.solid(0, 0, 2.4, 2.3, 0, H); m.solid(0, 0, 1.1, .9, H, H + 6.6); s = Mesh(); p = own.outline(1125572682)[:-1]; c = p.mean(0); lo, hi = around(*c, 12); s.put(m.flood(), c[0], hi + .1, c[1], 185.7); W.join(s)
    for way in (1231395597, 1231395598):                                                                                             # curved relief walls beside it
        q = own.outline(way); g = Polygon(q).buffer(0); y = hi + .1; w = Mesh(); w.prism(g, lo - 1, y + 2.1, "PLASTER", (214, 212, 204), top=False); w.prism(g.buffer(.12, join_style=2), y + 2.1, y + 2.35, "PLASTER", (176, 132, 84), bottom=True); x0, z0 = q[:-1].mean(0); W.join(w.flood()); W.solid(x0, z0, 4, 2, y, y + 2.3)
    lion = lion_()
    for way, face in ((1125567707, 90), (1125567708, 270)):
        q = own.outline(way)[:-1]; c = (q.min(0) + q.max(0)) / 2; lo, hi = around(*c, 11); d = np.linalg.svd(q - q.mean(0))[2][0]; h = math.degrees(math.atan2(d[0], -d[1])); h += 180 if abs((h - face + 180) % 360 - 180) > 90 else 0; W.put(lion, c[0], hi + .1, c[1], h); b = Mesh(); b.prism(box(-4.6, -12, 4.6, 12.3).buffer(1.2), lo - hi - .8, .02, "CONCRETE", (186, 182, 172), top="PAVING", top_col=(176, 172, 162)); W.put(b, c[0], hi + .1, c[1], h); W.paved.append((Point(*c).buffer(13), 7))
    W.paved.append((Point(*own.outline(1125572682)[:-1].mean(0)).buffer(17), 7))


def lion_():
    """Lying lion, 10 m high and 25 m long; pose and colour are assumed (the source gives the height, the map the outline)."""
    b, j, P = F.bone, F.join, lambda f, u, s=0.0: (s, u, -f); parts = [b(P(-7.5, 2.9), P(1.5, 3.7), 3.0, 2.7), F.egg(P(3.0, 4.7), (2.7, 3.4, 2.8)), F.egg(P(-8.0, 2.9), (3.6, 2.9, 3.2))]
    for s in (-1, 1): parts += [b(P(2.6, 2.0, s * 2.4), P(9.6, .95, s * 2.2), 1.25, .85), F.egg(P(10.6, .8, s * 2.2), (1.15, .85, 1.5)), F.egg(P(-6.6, 2.0, s * 3.0), (1.3, 2.3, 2.9)), b(P(-6.0, .9, s * 3.6), P(-2.6, .75, s * 3.7), .8, .7)]
    neck = [b(P(3.6, 5.2), P(5.0, 7.0), 2.5, 2.2), F.egg(P(4.8, 7.0), (2.55, 2.75, 2.2)), F.egg(P(3.6, 5.6), (2.8, 3.0, 2.4))]; head = [F.egg(P(6.4, 7.5), (1.55, 1.6, 1.7)), F.egg(P(7.75, 6.95), (.95, .78, 1.0)), F.egg(P(7.5, 6.35), (.75, .45, .8)), F.egg(P(8.55, 7.35), (.42, .26, .3))]
    for s in (-1, 1): head += [F.egg(P(5.4, 9.05, s * 1.25), (.5, .62, .35)), F.egg(P(7.1, 7.95, s * .8), (.5, .3, .5))]
    tail = [(-10.9, 2.0, .5), (-11.6, 1.0, 2.6), (-10.0, .6, 4.4), (-7.6, .55, 4.9)]; parts += [b(P(*p), P(*q), .42, .4) for p, q in zip(tail[:-1], tail[1:])] + [F.egg(P(-6.9, .7, 5.0), (.6, .6, .9))]
    mane = lambda p: j(neck, .9)(p) + .11 * np.sin(p[:, 0] * 3.1 + np.sin(p[:, 1] * 2.1) * 1.3) * np.sin(p[:, 1] * 1.7 + p[:, 2] * 1.9); m = Mesh(); sculpt(j([j(parts, .8), mane, j(head, .35)], .25), (-5.8, -.3, -12.4), (5.8, 10.4, 12.6), .3, "PLASTER", (186, 150, 98), m)
    m.paint(lambda p, n: np.where((np.hypot(p[:, 1] - 6.4, p[:, 2] + 4.0) < 3.4)[:, None] & (p[:, 2] > -5.9)[:, None], (150, 104, 60), np.where((p[:, 1] > 6.9)[:, None] & (p[:, 2] < -8.4)[:, None], (70, 52, 42), (190, 154, 102)))); m.solid(0, 2.5, 3.4, 9, 0, 5.8); m.solid(0, -5, 2.6, 3.4, 0, 9.6); m.solid(0, -9, 3.4, 2.4, 0, 2); return m.flood()


SITES = [kavak, bandirma, buyuk_cami, onur, amazon] + sites.SITES


def _one(k):
    parts.flags.clear(); parts.movers.clear(); m = Mesh(); SITES[k](m); return m, list(parts.flags), dict(parts.movers)


def main():
    """All landmarks, or only those named on the command line, which then replace their old selves in work/landmarks.pkl."""
    import multiprocessing
    t = time.time(); ground(0, 0); names = [f.__name__ for f in SITES]; todo = [names.index(n) for n in sys.argv[1:]] or list(range(len(SITES))); path = f"{C.WORK}/landmarks.pkl"
    done = pickle.load(open(path, "rb"))["sites"] if sys.argv[1:] else {}
    with multiprocessing.get_context("fork").Pool(min(6, len(todo))) as p:
        for k, r in zip(todo, p.imap(_one, todo)): done[names[k]] = r; print(f"  {names[k]:14s} {r[0].triangles:7d} triangles", flush=True)
    W = Mesh(); out = dict(flags=[])
    for n in names:
        if n not in done: continue
        m, fl, mv = done[n]; W.join(m); out["flags"] += fl
        for k, v in mv.items(): out.setdefault(k, []).extend(v)
    pickle.dump(dict(sites=done), open(path, "wb"), protocol=4); json.dump(out, open(os.path.join(C.OUT, "landmarks.json"), "w"), separators=(",", ":"))
    print(f"[{time.time() - t:4.0f}s] landmarks: {W.triangles} triangles, {len(W.boxes)} solids, {len(out['flags'])} flags", flush=True)


if __name__ == "__main__":
    main()
