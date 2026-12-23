"""Samsun-Çarşamba Airport (LTFH) and the airfield of Samsun (LTFI), modelled in the frame of their runways.

  surfaces   runway, stopways, turn pads, taxiways and apron: AIP dimensions, OpenStreetMap outlines; which slabs are
             new, light concrete and where rubber darkens the runway is read from the Sentinel-2 picture of 28 July 2026
  markings   ICAO Annex 14 for a 45 m precision runway; the place of every touchdown pair and of the aiming points was
             checked against the same picture (the 300 m pair before threshold 31 is missing there, so it is missing here)
  lights     AIP AD 2.14/2.15
  buildings  outlines from OpenStreetMap, two hangars from the satellite picture.  How the terminal and the tower look
             was not to be found in any source that may be used: their elevation is OURS, kept to a plain modern type.

Axes of the local mesh: x = t (right of the runway direction 13 -> 31), z = -s (back), y = level above the sea.
"""
import math, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union
import airfields as A, config as C, craft, own
from mesh import FLOOD, Mesh, lettering, triangulate, write
from structures import Terrain

NEW, OLD, WORN, TAR = (163, 150, 131), (120, 114, 104), (106, 101, 92), (104, 100, 95)      # surface colours as the satellite sees them
WHITE, YELLOW, RED = (201, 201, 199), (206, 160, 40), (168, 36, 30)


def outline(way, f):
    """Corner points of a map way in the frame of a runway."""
    p = own.outline(way); return np.stack(f.back(p[:, 0], p[:, 1]), 1)


class Field:
    """Draws on the ground plane of an airfield; every plan is given in (s, t)."""

    def __init__(q, frame, level): q.f, q.level, q.m = frame, level, Mesh()

    def P(q, s, t, h=0.0): s, t, h = np.broadcast_arrays(np.asarray(s, "f8"), np.asarray(t, "f8"), h); return np.stack([t, q.level(s, t) + h, -s], -1)

    def sheet(q, g, kind, col, lift=0.02, cell=50.0, fine=False):
        """A polygon laid on the plane, cut into cells so that it follows the ground and streams with its surroundings."""
        g = shapely.make_valid(g); a, b, c, d = g.bounds
        if kind in ("RUNWAY", "ROAD", "PAVING"): q.m.paved.append((shapely.transform(g, lambda v: np.stack([v[:, 1], -v[:, 0]], 1)), 7))
        for i in range(math.floor(a / cell), math.ceil(c / cell)):
            for j in range(math.floor(b / cell), math.ceil(d / cell)):
                w = g.intersection(box(i * cell, j * cell, (i + 1) * cell, (j + 1) * cell))
                for w in getattr(w, "geoms", [w]):
                    if w.geom_type != "Polygon" or w.area < 1e-4: continue
                    p, t = triangulate(w); y = q.P(p[:, 0], p[:, 1], lift); u0, v0 = 600 * round(j * cell / 600), 600 * round(i * cell / 600)
                    q.m.add(y, (0, 1, 0), t, kind, np.stack([p[:, 1] - u0, p[:, 0] - v0], 1), col(p[:, 0], p[:, 1]) if callable(col) else col, hug=True, fine=fine)

    def line(q, pts, w, col=YELLOW, lift=0.05, dash=None, fine=True):
        l = LineString(pts); parts = [l] if not dash else [shapely.ops.substring(l, a, min(a + dash[0], l.length)) for a in np.arange(0, l.length, dash[0] + dash[1])]
        q.sheet(unary_union([p.buffer(w / 2, cap_style=2, join_style=2) for p in parts]), "SIGN", col, lift, fine=fine)

    def text(q, s, t, text, height, toward=1, col=WHITE, weight=0.7, width=0.62):
        """Painted characters read by somebody who moves along +s (toward = 1) or -s."""
        for g in lettering(text, height, weight, width)[0]: q.sheet(shapely.transform(g, lambda v: np.stack([s + toward * v[:, 1], t + toward * v[:, 0]], 1)), "SIGN", col, 0.05)

    def solid(q, s0, s1, t0, t1, y0, y1): q.m.solid((t0 + t1) / 2, -(s0 + s1) / 2, (t1 - t0) / 2, (s1 - s0) / 2, y0, y1)


R = lambda s0, s1, t0, t1: box(min(s0, s1), min(t0, t1), max(s0, s1), max(t0, t1))
ls = lambda *v: np.array(v, "f8").reshape(-1, 2)


def runway(q, L, half, shoulder, numbers, colour, stripes, aim, zone, centre, edge=0.9, step=15.0, breaks=()):
    """Pavement with rubber and all white markings. `zone`: (distance, bars) of the touchdown pairs for both ends."""
    m = q.m; T = np.array([-half - shoulder, -half, -16, -10, -6.5, -3, 0, 3, 6.5, 10, 16, half, half + shoulder]) if half > 20 else np.array([-half - shoulder, -half, -8, -3, 0, 3, 8, half, half + shoulder]); T = np.unique(T); cuts = [0, *breaks, L]
    for a, b in zip(cuts[:-1], cuts[1:]):
        S = np.linspace(a, b, max(2, round((b - a) / step)) + 1)
        for i in range(len(S) - 1):
            s, t = np.repeat(S[i:i + 2], len(T)), np.tile(T, 2); k = np.arange(len(T) - 1); n = len(T); c = colour(np.clip(s, a + .01, b - .01), t); v0 = 600 * math.floor(S[i] / 600)
            m.add(q.P(s, t, 0.03), (0, 1, 0), np.concatenate([np.stack([k, k + 1, k + n], 1), np.stack([k + 1, k + n + 1, k + n], 1)]), "RUNWAY", np.stack([t, s - v0], 1), c, hug=True)
    m.paved.append((box(-half - shoulder, -L, half + shoulder, 0), 7))
    for e, name in ((0, numbers[0]), (1, numbers[1])):
        at = (lambda s: s) if e == 0 else (lambda s: L - s); w, k = 1.8, stripes // 2
        for sd in (-1, 1):
            for i in range(k): t = 1.8 + i * 3.6 * (half - 2.7) / (1.8 + (k - 1) * 3.6) if half < 20 else 1.8 + i * 3.6; q.sheet(R(at(6), at(36), sd * t, sd * (t + w)), "SIGN", WHITE, .05)
            if aim[e]: q.sheet(R(at(aim[e][0]), at(aim[e][0] + aim[e][1]), sd * aim[e][2], sd * (aim[e][2] + aim[e][3])), "SIGN", WHITE, .05)
            for d, bars in zone[e]:
                for i in range(bars): q.sheet(R(at(d), at(d + 22.5), sd * (9 + 3.3 * i), sd * (10.8 + 3.3 * i)), "SIGN", WHITE, .05)
        q.text(at(48), 0, name, 9.0, 1 if e == 0 else -1)
    a, b = 69, L - 69; n = round((b - a + 20) / 50); gap = (b - a - n * 30) / (n - 1)
    for i in range(n): s = a + i * (30 + gap); q.sheet(R(s, s + 30, -centre / 2, centre / 2), "SIGN", WHITE, .05)
    for sd in (-1, 1): q.sheet(R(0, L, sd * (half - edge), sd * half), "SIGN", WHITE, .05)


def ltfh(W):
    """The airport. W: mesh in world metres for what stands outside the levelled ground."""
    f = A.LTFH; q = Field(f, lambda s, t: A.level_ltfh(s, t)[0]); m = q.m; L = f.length; ground = Terrain()
    # pavement ----------------------------------------------------------------------------------------------------------
    def concrete(s, t):
        c = np.empty((len(s), 3)); c[:] = OLD
        for a, b in ((2220, 2405), (2517, 2742)): c[(s > a) & (s < b)] = NEW                               # renewed slabs
        c[(s > 2405) & (s < 2517)] = (112, 107, 98); c *= np.where(np.abs(t) > 22.6, .94, 1)[:, None]
        g = lambda x, a, b, c_, d: np.clip(np.minimum((x - a) / (b - a), (d - x) / (d - c_)), 0, 1)          # rubber: measured centre / edge ratio 0.38 at both ends
        k = np.maximum(.40 * g(s, 220, 340, 700, 960), .42 * g(s, 2080, 2400, 2600, 2790)); return c * (1 - k * np.exp(-(np.abs(t) / 7.5) ** 4))[:, None]
    runway(q, L, 22.5, 7.5, ("13", "31"), concrete, 12, ((385, 45, 9, 9), (355, 45, 9, 9)), (((150, 3), (300, 3), (600, 2), (750, 1), (900, 1)), ((150, 3), (450, 2), (600, 2), (750, 1), (900, 1))), .9, breaks=(2220, 2405, 2517, 2742))
    over = R(-1, L + 1, -29.5, 29.5)
    for a, b in ((-60, 0), (L, L + 60)): q.sheet(R(a, b, -30, 30), "RUNWAY", (117, 111, 102))
    q.sheet(Polygon([(0, 29), (131, 29), (114, 34), (84, 51), (47, 66), (-8, 66), (-8, 29)]), "RUNWAY", (112, 107, 98), .015)                  # turn pads
    q.sheet(Polygon([(2785, -29), (2806, -33), (2838, -48), (2876, -70), (2894, -78), (2994, -78), (2999, -73), (3000, -29)]), "RUNWAY", NEW, .015)
    q.sheet(Polygon([(2862, 29), (2890, 33), (2912, 48), (2936, 66), (2994, 66), (2999, 60), (3000, 29)]), "RUNWAY", (101, 98, 90), .015)
    stand = Polygon([(-10, 50), (36, 50), (36, 226), (40, 240), (50, 251), (64, 257), (425, 257), (425, 381), (175, 381), (172, 330), (164, 312), (146, 301), (-10, 300)])
    m.sky = FLOOD; q.sheet(stand, "RUNWAY", NEW, .025); q.sheet(Polygon([(425, 240), (512, 240), (425, 381)]).union(Polygon([(425, 255), (524, 255), (524, 29), (560, 29), (560, 232), (570, 250), (592, 260), (658, 259), (656, 386), (425, 381)])), "RUNWAY", OLD, .024)
    for a, c in ((524, -1), (560, 1)): q.sheet(Polygon([(a, 29), (a + c * 34, 29), (a + c * 16, 37), (a + c * 6, 48), (a, 62)]), "RUNWAY", OLD, .02)                           # fillets of B
    q.sheet(Polygon([(-71, 199), (-9, 199), (-9, 301), (146, 301), (166, 312), (174, 330), (176, 382), (-71, 380)]), "ROAD", (0, 0, 122), .02); q.sheet(Polygon([(36, 226), (36, 238), (514, 238), (526, 246), (526, 258), (60, 258)]), "ROAD", (0, 0, 122), .018)
    m.sky = 255; q.sheet(R(-222, 440, 381, 392), "RUNWAY", (138, 130, 117), .022); q.sheet(Polygon([(787, 24), (795, 24), (797, 312), (789, 312)]), "RUNWAY", (132, 126, 115), .02); q.sheet(Polygon([(631, 313), (797, 316), (797, 324), (631, 321)]), "RUNWAY", (132, 126, 115), .021)          # service roads
    q.sheet(Polygon([(-160, 675), (-94, 674), (-99, 752), (-142, 749), (-142, 727), (-180, 726), (-179, 706), (-159, 706)]), "RUNWAY", (150, 141, 126), .02)
    for g in (R(748, 868, 322, 372), R(628, 674, 392, 458), R(672, 746, 376, 402)): q.sheet(g, "RUNWAY", (136, 130, 119), .016)
    # taxiway and stand lines -----------------------------------------------------------------------------------------------
    for w in (970389064, 1429040840, 1429040841, 1429040842, 1429040844, 35211095, 1429040843, *range(970389043, 970389064)):
        try: p = outline(w, f)
        except KeyError: continue
        m.sky = FLOOD if p[:, 1].min() > 230 else 255; q.line(p, .3)
    m.sky = 255
    for c, a, b in ((541, 522, 560), (13, -10, 36)):                                                                      # holding positions, 90 m from the centre line
        for k, dash in ((90.0, None), (90.9, None), (88.2, (.9, .9)), (89.1, (.9, .9))): q.line([(a + 8, k), (b - 8, k)], .3, dash=dash)
        for sd in (-1, 1): q.line([(c + sd * 11.8, 62), (c + sd * 11.8, 226)], .15); q.line([(c + sd * 12.15, 62), (c + sd * 12.15, 226)], .15)
    for way in (1475221869, 1475221870, 1475221871): q.line(outline(way, f), .3)
    m.sky = FLOOD; ST = [630.2, 587.9, 545.4, 503.0, 455.9, 404.8, 353.2, 301.7, 254.8, 212.4]
    for i, s in enumerate(ST):
        q.line([(s, 316), (s, 366)], .3); q.line([(s - 2.2, 360.6), (s + 2.2, 360.6)], .4); q.sheet(R(s + 2.0, s + 5.6, 337, 340.6), "SIGN", YELLOW, .045)
        for g in lettering(str(i + 1), 2.6, .9, .7)[0]: q.sheet(shapely.transform(g, lambda v: np.stack([s + 3.8 - v[:, 0], 337.5 + v[:, 1]], 1)), "SIGN", (30, 30, 30), .055)
        h = 21 if i in range(4, 8) else 19                                                                              # clear space round an aircraft
        q.line([(s - h, 318), (s - h, 372), (s + h, 372), (s + h, 318)], .2, RED)
    m.sky = 255; q.line([(-215, 386.5), (438, 386.5)], .2, WHITE, dash=(3, 6))
    # what stands at the runway ---------------------------------------------------------------------------------------------
    base = lambda s, t: float(q.level(s, t))
    for s0, d, t0 in ((374.8, 1, -1), (2635.5, -1, 1)):                                                                 # approach slope lights, 3 degrees
        for i in range(4):
            t = t0 * (37.5 + 9 * i); y = base(s0, t); m.box(t - .55, t + .55, y + .35, y + .8, -s0 - .5, -s0 + .5, "SIGN", (208, 120, 36)); [m.tube([(t + a, y, -s0 + b), (t + a, y + .4, -s0 + b)], .05, "STEEL", (150, 150, 150), 5, fine=True) for a in (-.4, .4) for b in (-.3, .3)]
            m.lamp(t, y + .6, -s0, (1, 1, 1), (0, d), 2, (3.5, 3.1667, 2.8333, 2.5)[i], 2.2)                                 # the innermost unit is the steepest; the beam travels against the approach
    def array(s, w=26.0):                                                                                               # localizer: a row of aerials across the axis
        y0 = [float(ground(*f(s, t))) for t in np.linspace(-w / 2, w / 2, 14)]
        for t, y in zip(np.linspace(-w / 2, w / 2, 14), y0):
            m.tube([(t, y - .5, -s), (t, y + 3.2, -s)], .06, "SIGN", (196, 70, 40), 5); m.tube([(t, y + 3.2, -s - 1.6), (t, y + 3.2, -s + 1.6)], .035, "SIGN", (232, 232, 232), 4)
            for k in np.linspace(-1.5, 1.5, 7): m.tube([(t - .5, y + 3.2, -s + k), (t + .5, y + 3.2, -s + k)], .012, "SIGN", (232, 232, 232), 3, fine=True)
        m.tube([(-w / 2, max(y0) + 1.6, -s), (w / 2, max(y0) + 1.6, -s)], .05, "SIGN", (196, 70, 40), 5); y = float(ground(*f(s, w / 2 + 9))); m.box(w / 2 + 7, w / 2 + 11, y - .5, y + 2.7, -s - 1.6, -s + 1.6, "PLASTER", (214, 205, 190))
    array(-325); array(3312)
    def mast(s, t, h, col, w=.55, dish=False):                                                                          # lattice mast, painted in seven bands
        y = float(ground(*f(s, t))) - .3; k = 7
        for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            for i in range(k): m.tube([(t + a * w, y + h * i / k, -s + b * w), (t + a * w, y + h * (i + 1) / k, -s + b * w)], .05, "SIGN", col[i % 2], 5)
        n = int(h / 1.4)
        for i in range(n):
            for a, b, c, d in ((-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1)): m.tube([(t + a * w, y + h * i / n, -s + b * w), (t + c * w, y + h * (i + 1) / n, -s + d * w)], .025, "SIGN", col[int(i * k / n) % 2], 3, fine=True)
        m.solid(t, -s, w + .1, w + .1, y, y + h); return y
    BAND = ((190, 44, 34), (226, 226, 224))
    for s, t, e in ((306, -140, -1), (2694, -128, 1)):                                                                  # glide path aerials
        y = mast(s, t, 16, BAND); m.lamp(t, y + 16.2, -s, (1, .05, .02), mode=4, size=1.2)
        for h in (4.5, 9, 13.5): m.box(t - 1.1, t + 1.1, y + h - .5, y + h + .5, -s + e * .7 - .12, -s + e * .7 + .12, "SIGN", (226, 226, 224))
        m.box(t - 7, t - 3.4, y, y + 3.0, -s - 1.5, -s + 1.5, "PLASTER", (214, 205, 190), solid=True)
    # lights -------------------------------------------------------------------------------------------------------------------
    W_, G_, R_, Y_, B_ = (1, .93, .8), (.12, 1, .45), (1, .06, .03), (1, .72, .25), (.12, .3, 1)
    lamp = lambda s, t, c, to=(0, 0), h=.35, **k: m.lamp(t, base(s, t) + h, -s, c, to, **k); up, dn = (0, -1), (0, 1)                                 # up: the beam travels along +s
    edge = lambda s, t: m.cyl(t, -s, .12, base(s, t), base(s, t) + .34, "SIGN", (214, 178, 60), 5, fine=True)
    for s in np.linspace(0, L, 51):
        for t in (-23.6, 23.6):
            edge(s, t); lamp(s, t, Y_ if s > L - 600 else W_, dn, size=1.1); lamp(s, t, Y_ if s < 600 else W_, up, size=1.1)
    for t in np.arange(-21, 21.1, 3): lamp(-1, t, G_, dn, size=1.6); lamp(L + 1, t, G_, up, size=1.6); lamp(-1, t, R_, up, size=.9); lamp(L + 1, t, R_, dn, size=.9)
    for s in np.arange(15, L - 1, 15):
        k = int(round(s / 15)); far = L - s
        lamp(s, .4, R_ if far < 300 or (far < 900 and k % 2) else W_, dn, .02, size=.45); lamp(s, .4, R_ if s < 300 or (s < 900 and k % 2) else W_, up, .02, size=.45)
    for s in np.arange(30, 901, 30):                                                                                          # touchdown zone of runway 13
        for sd in (-1, 1): [lamp(s, sd * t, W_, dn, .02, size=.5) for t in (9.75, 11.25, 12.75)]
    def approach(at, to, cat2):
        # Barrettes every 30 m out to 900 m, a bar 300 m before the threshold; for category II red side rows. dn / up: seen by who comes in.
        y1 = base(at(0), 0) + .4
        for d in range(30, 901, 30):
            g = float(ground(*f(at(d), 0))); y = max(y1, g + .5); T = [-2.0, -1.0, 0, 1.0, 2.0] + ([s * t for s in (-1, 1) for t in np.arange(4.5, 15.1, 1.5)] if d == 300 or (cat2 and d == 150) else [])
            for t in T: m.lamp(t, y, -at(d), W_, to, size=1.5)
            if d > 60: m.tube([(min(T), y - .1, -at(d)), (max(T), y - .1, -at(d))], .05, "SIGN", (214, 128, 40), 4, fine=True); [m.tube([(t, g - .3, -at(d)), (t, y - .1, -at(d))], .06, "SIGN", (214, 128, 40), 4, fine=True) for t in ((-1.8, 1.8) if len(T) < 9 else (-14, -8, -1.8, 1.8, 8, 14))]
            if cat2 and d <= 270: [m.lamp(sd * t, y, -at(d), R_, to, size=1.2) for sd in (-1, 1) for t in (9.75, 11.25, 12.75)]
            if d >= (300 if cat2 else 30): m.lamp(0, y + .1, -at(d), (.85, .92, 1), to, 1, d / 30, 3.2)
    approach(lambda d: -d, dn, True); approach(lambda d: L + d, up, False)
    for sd, s, to in ((-1, -1, dn), (1, -1, dn), (-1, L + 1, up), (1, L + 1, up)): lamp(s, sd * 33, (.9, .95, 1), to, .6, mode=1, phase=31, size=3)          # threshold flashes
    blue = [(a, t) for a in (524 - 10, 560 + 10, ) for t in range(70, 226, 30)] + [(a, t) for a in (-9, 37) for t in range(80, 226, 30)] + [(s, 239) for s in range(60, 512, 30)] + [(-71, t) for t in range(200, 381, 30)]
    blue += [tuple(LineString(v).interpolate(k, True).coords[0]) for v in ([(131, 30), (114, 35), (84, 52), (47, 67), (0, 67)], [(2785, -30), (2838, -49), (2894, -79), (2996, -79), (3000, -40)], [(2862, 30), (2912, 49), (2936, 67), (2996, 67), (3000, 40)]) for k in np.linspace(.05, .95, 7)]
    for s, t in blue: edge(s, t); lamp(s, t, B_, size=.7)
    for a, b in ((524, 560), (-9, 36)): [lamp(s, 91.8, R_, (1, 0), .02, size=.9) for s in np.arange(a + 1.5, b, 3)]                                               # stop bars
    # signs beside the holding positions
    for c, name in ((541, "B"), (13, "C")):
        for sd in (-1, 1): s = c + sd * 24; y = base(s, 90); m.box(89.8, 90.2, y + .15, y + 1.05, -s - 1.6, -s + 1.6, "SIGN", RED); [(m.add(np.stack([np.full(len(p), 90.22), y + .32 + p[:, 1], -s - p[:, 0]], 1), (1, 0, 0), t_, "SIGN", None, WHITE)) for g in lettering("13-31", .55, .8, .8)[0] for p, t_ in [triangulate(g)]]
    buildings(q, f, ground); parked(q, ST); m.sky = 255; print("bays", carpark(q))
    # beacons, aerials: a VOR/DME with its counterpoise, south-west of threshold 13
    s, t = -451.4, 165.1; y = float(ground(*f(s, t))); m.cyl(t, -s, 3.2, y - .3, y + 3.4, "PLASTER", (222, 220, 214), 16, solid=True); m.cyl(t, -s, 8.5, y + 3.4, y + 3.7, "STEEL", (196, 198, 200), 24); m.lathe([(1.7, y + 3.7), (1.7, y + 4.6), (.35, y + 7.0), (0, y + 7.1)], t, -s, 16, "SIGN", (226, 226, 224)); m.lamp(t, y + 7.4, -s, R_, mode=4)
    for k in range(20): a = k * math.pi / 10; m.tube([(t + 8 * math.cos(a), y - .3, -s + 8 * math.sin(a)), (t + 8 * math.cos(a), y + 3.4, -s + 8 * math.sin(a))], .06, "STEEL", (180, 182, 184), 4, fine=True) if k % 2 == 0 else None
    W.put(m, f.o[0], 0, f.o[1], f.heading)
    for w in (127071926, 958634639, 958634640): fence(W, w, ground)


def fence(W, way, ground, h=2.35):
    """The mapped boundary as a wire fence that follows the ground."""
    p = own.outline(way); d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]); s = np.unique(np.concatenate([d, np.arange(0, d[-1], 9.0)])); x, z = np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1]); y = ground(x, z)
    a, b = np.stack([x, y - .1, z], 1), np.stack([x, y + h, z], 1); T = np.gradient(a, axis=0); n = np.stack([-T[:, 2], 0 * x, T[:, 0]], 1)
    for sg in (1, -1): W.strip(a, b, "FENCE", n * sg, 9.9, 12.35, s, (150, 152, 154), flat=False)


def gable(m, s0, s1, t0, t1, y0, eaves, ridge, wall, roof, along="t", kind="STEEL", over=.5):
    """A shed with a pitched roof; along: direction of the ridge."""
    x0, x1, z0, z1 = t0, t1, -s1, -s0; m.box(x0, x1, y0 - .5, eaves, z0, z1, kind, wall, skip="ud"); m.solid((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2, y0, ridge)
    if along == "t":
        c = (z0 + z1) / 2; sl = (ridge - eaves) / ((z1 - z0) / 2)
        for z, sg in ((z0 - over, -1), (z1 + over, 1)): e = eaves - over * sl; m.face([(x0 - over, e, z), (x1 + over, e, z), (x1 + over, ridge, c), (x0 - over, ridge, c)], "LEAD", (0, 1, sg * .1), roof); m.face([(x0 - over, e - .05, z), (x1 + over, e - .05, z), (x1 + over, ridge - .05, c), (x0 - over, ridge - .05, c)], "SOFFIT", (0, -1, 0), roof, sky=130)
        for x, sg in ((x0, -1), (x1, 1)): m.face([(x, eaves, z0), (x, eaves, z1), (x, ridge, c)], kind, (sg, 0, 0), wall)
    else:
        c = (x0 + x1) / 2; sl = (ridge - eaves) / ((x1 - x0) / 2)
        for x, sg in ((x0 - over, -1), (x1 + over, 1)): e = eaves - over * sl; m.face([(x, e, z0 - over), (x, e, z1 + over), (c, ridge, z1 + over), (c, ridge, z0 - over)], "LEAD", (sg * .1, 1, 0), roof); m.face([(x, e - .05, z0 - over), (x, e - .05, z1 + over), (c, ridge - .05, z1 + over), (c, ridge - .05, z0 - over)], "SOFFIT", (0, -1, 0), roof, sky=130)
        for z, sg in ((z0, -1), (z1, 1)): m.face([(x0, eaves, z), (x1, eaves, z), (c, ridge, z)], kind, (0, 0, sg), wall)


def buildings(q, f, ground):
    m = q.m; y0 = 3.0; m.sky = FLOOD; plan = lambda p: Polygon([(t, -s) for s, t in p])
    # Terminal as photographed on 20 January 2013: low, flat, light panels between pilasters under a brown stone parapet, dark red window frames, brown porches.
    s0, s1, t0, t1 = 459, 622, 400.5, 447.5; WALL, STONE_, RED_, PANE = (196, 194, 188), (139, 128, 115), (86, 38, 40), (58, 64, 70); hp, top = y0 + 6.9, y0 + 8.9
    hall = box(t0, -s1, t1, -s0); body = plan(outline(127071925, f)).buffer(-.3, join_style=2); low = body.difference(hall.buffer(.02))
    m.prism(low, y0 - .3, y0 + 5.0, "GLASS", PANE, top="CONCRETE", top_col=(150, 146, 138)); m.prism(body.buffer(.35, join_style=2).difference(hall), y0 + 4.2, y0 + 5.5, "STONE", STONE_, top="CONCRETE", top_col=(150, 146, 138), bottom=True)
    m.box(t0, t1, y0 - .3, hp, -s1, -s0, "PLASTER", WALL, skip="ud"); m.box(t0 - .35, t1 + .35, hp, top, -s1 - .35, -s0 + .35, "STONE", STONE_, skip="u"); m.face([(t0, hp + 1.2, -s1), (t1, hp + 1.2, -s1), (t1, hp + 1.2, -s0), (t0, hp + 1.2, -s0)], "CONCRETE", (0, 1, 0), (158, 154, 146)); q.solid(s0, s1, t0, t1, y0, top)
    for x, sg in ((t0, 1), (t1, -1)): m.face([(x, hp + 1.2, -s1), (x, hp + 1.2, -s0), (x, top, -s0), (x, top, -s1)], "CONCRETE", (sg, 0, 0), (150, 146, 138))
    for s_, sg in ((s0, -1), (s1, 1)): m.face([(t0, hp + 1.2, -s_), (t1, hp + 1.2, -s_), (t1, top, -s_), (t0, top, -s_)], "CONCRETE", (0, 0, sg), (150, 146, 138))
    k = 18; w = (s1 - s0) / k
    def pane(side, a, b, h0, h1, nx, ny, frame=RED_):                                                                      # glass between dark red bars
        x = t0 if side < 0 else t1; m.box(x - .04, x + .04, h0, h1, -b, -a, "GLASS", PANE, skip="ud")
        for i in range(nx + 1): c = a + (b - a) * i / nx; m.box(x - .1, x + .1, h0, h1, -c - .05, -c + .05, "SIGN", frame, fine=0 < i < nx)
        for i in range(ny + 1): h = h0 + (h1 - h0) * i / ny; m.box(x - .1, x + .1, h - .05, h + .05, -b, -a, "SIGN", frame, fine=0 < i < ny)
    for i in range(k + 1):
        for x, sg in ((t0, -1), (t1, 1)): c = -(s1 - i * w); m.box(min(x, x + sg * .22), max(x, x + sg * .22), y0 - .3, hp, c - .3, c + .3, "PLASTER", (206, 204, 199), skip="ud")
    for i, kind in enumerate("GGPWWNNWWGGWPGGPGG"):                                                                          # bays of the apron side, from the control tower's end
        a, b = s1 - (i + 1) * w + .3, s1 - i * w - .3; c = (a + b) / 2
        if kind == "G": pane(-1, a + .4, b - .4, y0 + .15, y0 + 6.3, 5, 4)
        elif kind == "N": pane(-1, a + 1.2, b - 1.2, y0 + 4.7, y0 + 5.6, 1, 1); m.box(t0 - .06, t0 + .06, y0 + 4.75, y0 + 5.55, -b + 1.3, -a - 1.3, "SIGN", RED_); pane(-1, a + 1.6, b - 1.6, y0 - .1, y0 + 3.0, 3, 1)
        elif kind == "W": pane(-1, a + 1.3, a + 2.5, y0 + 4.5, y0 + 5.8, 1, 1); pane(-1, b - 2.5, b - 1.3, y0 + 4.5, y0 + 5.8, 1, 1)
        else:
            pane(-1, a + .6, b - .6, y0, y0 + 3.0, 4, 2); m.box(t0 - 4.4, t0, y0 + 3.2, y0 + 4.9, -b - .5, -a + .5, "STONE", STONE_, skip="e"); m.solid(t0 - 2.2, -c, 2.2, (b - a) / 2 + .5, y0 + 3.2, y0 + 4.9)
            for z in (-b + .1, -a - .1): m.box(t0 - 4.1, t0 - 3.5, y0 - .2, y0 + 3.2, z - .3, z + .3, "STONE", STONE_, skip="ud"); m.solid(t0 - 3.8, z, .3, .3, y0, y0 + 3.2)
            m.box(t0 - 4.47, t0 - 4.4, y0 + 3.6, y0 + 4.5, -c - 2.6, -c + 2.6, "SIGN", (26, 48, 104)); m.box(t0 - 4.2, t0 - .4, y0 + 3.14, y0 + 3.2, -b + 1, -a - 1, "LAMP", (255, 226, 180), fine=True)
    for i in range(k):                                                                                                       # land side: assumed to match
        a, b = s1 - (i + 1) * w + .3, s1 - i * w - .3; pane(1, a + .5, b - .5, y0 + (5.3 if low.intersects(box(t1, -b, t1 + 3, -a)) else .1), y0 + 6.5, 4, 1 if low.intersects(box(t1, -b, t1 + 3, -a)) else 4)
    for i in range(9): c = s0 + 12 + i * 17; m.box(t0 + 14, t0 + 18.5, hp + 1.2, hp + 2.7, -c - 3, -c + 3, "STEEL", (176, 178, 180)); m.box(t0 + 27, t0 + 32, hp + 1.2, hp + 1.9, -c - 5, -c + 5, "GLASS", (120, 136, 146))
    write(m, "SAMSUN ÇARŞAMBA HAVALİMANI", 1.25, (t0 - .42, hp + .42, -548), (0, 0, 1), (0, 1, 0), "SIGN", (34, 74, 150), width=.8)
    m.box(457.4, 469, y0 + 4.5, y0 + 5.0, -612, -470, "PLASTER", (214, 214, 210)); [m.cyl(467.6, -s, .22, y0 - .2, y0 + 4.5, "STEEL", (188, 192, 196), 8, cap=False, solid=True) for s in np.arange(474, 611, 11.2)]; q.solid(470, 612, 457.4, 469, y0 + 4.4, y0 + 5.0)
    q.sheet(R(462, 620, 457, 474), "PAVING", (150, 148, 144), .02); write(m, "SAMSUN ÇARŞAMBA HAVALİMANI", 1.25, (469.1, y0 + 5.12, -541), (0, 0, -1), (0, 1, 0), "SIGN", (34, 74, 150), width=.8)
    # Control tower as photographed on 3 February 2013: red and white bands, an octagonal red room under the glass; height 30 m from the map
    s, t = 700.5, 392.3; z = -s; BR, WH = (150, 72, 66), (216, 221, 225); h = 2.25; r8 = 1 / math.cos(math.pi / 8); oct_ = dict(a0=math.pi / 8, a1=2 * math.pi + math.pi / 8, sharp=20)
    for i in range(8): m.box(t - 2.65, t + 2.65, y0 + i * h - (.4 if i == 0 else 0), y0 + (i + 1) * h, z - 2.65, z + 2.65, "PLASTER", WH if i % 2 == 0 else BR, skip="ud")
    for a in (-.35, .35): m.box(t - 2.75, t - 2.65, y0, y0 + 8 * h, z + 1.5 + a - .06, z + 1.5 + a + .06, "SIGN", (70, 62, 62), fine=True)
    m.lathe([(2.65 * 1.25, y0 + 18), (3.7 * r8, y0 + 18.35), (4.15 * r8, y0 + 20.3)], t, z, 8, "PLASTER", WH, **oct_); m.lathe([(4.15 * r8, y0 + 20.3), (4.9 * r8, y0 + 20.35)], t, z, 8, "SOFFIT", BR, **oct_); m.lathe([(4.9 * r8, y0 + 20.35), (6.15 * r8, y0 + 25.4)], t, z, 8, "PLASTER", BR, **oct_)
    m.lathe([(6.15 * r8, y0 + 25.4), (6.3 * r8, y0 + 25.42), (6.3 * r8, y0 + 25.6), (4.7 * r8, y0 + 25.6)], t, z, 8, "PLASTER", WH, **oct_); m.lathe([(4.85 * r8, y0 + 25.55), (5.35 * r8, y0 + 28.4)], t, z, 8, "GLASS", (40, 48, 52), **oct_)
    m.lathe([(7.45 * r8, y0 + 27.5), (7.0 * r8, y0 + 30.0), (6.9 * r8, y0 + 30.05), (0, y0 + 30.05)], t, z, 8, "PLASTER", WH, **oct_); m.lathe([(5.2 * r8, y0 + 28.1), (7.45 * r8, y0 + 27.5)], t, z, 8, "SOFFIT", (190, 192, 192), **oct_)
    for i in range(8):
        a = i * math.pi / 4 + math.pi / 8; b = a + math.pi / 4; v = lambda r, y, a: (t + r * r8 * math.cos(a), y, z + r * r8 * math.sin(a)); m.tube([v(4.88, y0 + 25.6, a), v(5.38, y0 + 28.4, a)], .11, "SIGN", (44, 84, 140), 4)
        for hh in (.45, .8, 1.1): m.tube([v(6.7, y0 + 30 + hh, a), v(6.7, y0 + 30 + hh, b)], .05, "SIGN", (150, 40, 40), 4, fine=hh < 1)
        m.tube([v(6.7, y0 + 30, a), v(6.7, y0 + 31.1, a)], .05, "SIGN", (150, 40, 40), 4, fine=True); m.tube([v(6.2, y0 + 26.5, a), v(6.2, y0 + 26.5, b)], .035, "SIGN", (226, 228, 230), 4, fine=True); c = (a + b) / 2; m.tube([v(6.2, y0 + 30, c), v(6.2, y0 + 31.8 + (i % 3) * .5, c)], .03, "SIGN", (120, 60, 60), 4, fine=True)
        n = np.array([math.cos(c), -.24, math.sin(c)]); u = np.array([-math.sin(c), 0, math.cos(c)]); up = np.cross(n, u); up = up / np.linalg.norm(up) * (1 if np.cross(n, u)[1] > 0 else -1)
        for o in ((-.9, 0, .9) if i % 2 else (-1.4, -.5)):
            p = np.array([t + 5.62 * math.cos(c), y0 + 23.2, z + 5.62 * math.sin(c)]) + u * o; m.add([p + u * a_ * .26 + up * b_ * .55 + n * .03 for a_, b_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))], n, [(0, 1, 2), (0, 2, 3)], "GLASS", None, (36, 44, 54), fine=True)
    m.lamp(t, y0 + 32.6, z, (1, 1, 1), mode=3, size=5); m.lamp(t + .8, y0 + 33.4, z, (1, .06, .03), mode=4); m.tube([(t, y0 + 30, z), (t, y0 + 33.3, z)], .05, "STEEL", (200, 200, 200), 4); m.solid(t, z, 2.7, 2.7, y0, y0 + 20); m.solid(t, z, 5.9, 5.9, y0 + 19.5, y0 + 27.5); m.solid(t, z, 7.2, 7.2, y0 + 27.5, y0 + 31)
    # the two-storey building behind it: cream panels between orange-brown piers, strip windows, low metal roof
    foot = plan(outline(1553601287, f)); OB, CR = (178, 100, 62), (200, 184, 170); m.prism(foot.buffer(-.05), y0 - .3, y0 + 6.2, "PLASTER", CR, top=False); m.prism(foot.buffer(.15, join_style=2), y0 + 6.2, y0 + 7.4, "PLASTER", OB, top="LEAD", top_col=(150, 158, 166), bottom=True); q.solid(671, 720, 402, 427, y0, y0 + 7.4); g = np.asarray(shapely.geometry.polygon.orient(foot).exterior.coords)
    for a, b in zip(g[:-1], g[1:]):
        L_ = float(np.hypot(*(b - a))); d = (b - a) / max(L_, 1e-6); n = np.array([d[1], -d[0]]); nb = max(1, int(round(L_ / 4.6)))
        if L_ < 3: continue
        for i in range(nb + 1): c = a + d * L_ * i / nb; m.add([(c[0] + d[0] * o + n[0] * .14, y, c[1] + d[1] * o + n[1] * .14) for o, y in ((-.22, y0 - .3), (.22, y0 - .3), (.22, y0 + 6.2), (-.22, y0 + 6.2))], (n[0], 0, n[1]), [(0, 1, 2), (0, 2, 3)], "PLASTER", None, OB)
        for i in range(nb):
            for h0 in (1.5, 4.6): c0, c1 = a + d * (L_ * i / nb + .9), a + d * (L_ * (i + 1) / nb - .9); m.add([(c[0] + n[0] * .1, y, c[1] + n[1] * .1) for c, y in ((c0, y0 + h0), (c1, y0 + h0), (c1, y0 + h0 + .95), (c0, y0 + h0 + .95))], (n[0], 0, n[1]), [(0, 1, 2), (0, 2, 3)], "GLASS", None, (44, 52, 58))
    # mast with the surveillance radar, 25 m
    s, t = 698.1, 413.3; m.lathe([(1.3, y0 + 7), (1.0, y0 + 22), (2.2, y0 + 22.6), (2.2, y0 + 23)], t, -s, 12, "STEEL", (200, 202, 204)); m.cyl(t, -s, 2.2, y0 + 23, y0 + 23.1, "STEEL", (170, 172, 174), 12); m.tube([(t, y0 + 23, -s), (t, y0 + 24.2, -s)], .3, "STEEL", (190, 60, 40), 8); m.box(t - 2.6, t + 2.6, y0 + 24.1, y0 + 25.1, -s - .35, -s + .35, "SIGN", (206, 70, 40)); m.solid(t, -s, 1.6, 1.6, y0, y0 + 25)
    # rescue and fire-fighting station with five gates towards the runway
    m.prism(plan(outline(1553601295, f)).buffer(-.01), y0 - .4, y0 + 5.2, "FACADE", (204, 196, 182), top="CONCRETE", top_col=(148, 146, 142)); q.solid(755, 771, 336, 367, y0, y0 + 5.2); q.solid(771, 813, 349, 365, y0, y0 + 5.2)
    m.box(329.4, 357.6, y0 - .4, y0 + 7.0, -839.6, -813, "PLASTER", (206, 200, 190), solid=True); m.box(329, 358, y0 + 7.0, y0 + 7.5, -840, -812.6, "TILE", (148, 60, 46))
    for i in range(5): s = 816.4 + i * 5.0; m.box(329.2, 329.5, y0 - .1, y0 + 4.6, -s - 3.9, -s, "SIGN", (176, 34, 30)); m.box(329.1, 329.4, y0 + 2.6, y0 + 3.3, -s - 3.6, -s - .3, "GLASS", (60, 72, 80), fine=True)
    # hangars: two large ones seen by the satellite, the coast guard's and the flying school's from the map
    for a in (-5, 65):
        gable(m, a, a + 55, 398, 435, y0 + .4, y0 + 10.5, y0 + 13.6, (198, 200, 200), (196, 198, 198), "t")
        m.box(397.7, 398.1, y0, y0 + 9.2, -a - 52, -a - 3, "TILE", (152, 160, 166), skip="d"); [m.box(397.5, 397.8, y0, y0 + 9.2, -a - 3 - k * 7 - .12, -a - 3 - k * 7 + .12, "STEEL", (112, 120, 126), fine=True) for k in range(8)]; m.box(397.5, 398.1, y0 + 9.2, y0 + 10.2, -a - 54, -a - 1, "STEEL", (90, 112, 134))
    gable(m, -77.5, -38, 706.5, 743, 2.6, 11.6, 14.6, (204, 206, 204), (206, 208, 206), "s"); m.box(712, 738, 2.6, 10.4, 77.4, 77.8, "TILE", (150, 158, 164))
    gable(m, 692.5, 722.5, 339.5, 358.8, 3.0, 8.4, 10.6, (196, 200, 204), (180, 186, 192), "t"); m.box(339.2, 339.6, 3.0, 7.8, -719, -696, "TILE", (140, 150, 160))
    q.text(-120, 716, "H", 9, 1, WHITE, .8, .8); q.sheet(Point(-116, 716).buffer(9.4).difference(Point(-116, 716).buffer(9.0)), "SIGN", WHITE, .05); q.text(-173, 716, "H", 6, 1, WHITE, .8, .8)
    # flood-light masts along the edge of the apron: usual equipment, their places are ours
    for s in (190, 279, 379, 442, 645):
        m.tube([(396, y0 - .3, -s), (396, y0 + 20, -s)], np.array([.28, .16]), "STEEL", (182, 186, 190), 8); m.box(395.2, 396.8, y0 + 19.6, y0 + 20.6, -s - 2.4, -s + 2.4, "STEEL", (120, 124, 128)); m.solid(396, -s, .4, .4, y0, y0 + 20)
        for k in (-1.8, -.6, .6, 1.8): m.box(394.95, 395.2, y0 + 19.7, y0 + 20.4, -s + k - .4, -s + k + .4, "LAMP", (255, 236, 200)); m.lamp(394.9, y0 + 20, -s + k, (1, .9, .72), (-1, 0), size=2.2)


def carpark(q):
    """The mapped car park with its aisles: fourteen bays a row come to 252, the AIP counts 246 places. The cars are ours."""
    q.sheet(Polygon(outline(127071927, q.f)).buffer(3.5), "ROAD", (0, 0, 122), .012, cell=25); aisle = [482, 499, 516, 534, 550.5, 567.5, 584.5, 602.5]; rnd = np.random.default_rng(55); cols = craft.PAINTS; n = 0
    for a, b in zip([465] + aisle, aisle + [619.5]):
        c = (a + b) / 2; rows = [(c - 5, c), (c, c + 5)] if b - a > 16.2 else [(c - 2.5, c + 2.5)]
        for j, (s0, s1) in enumerate(rows):
            q.line([(s0 if j else s1, 520.5), (s0 if j else s1, 555.5)], .12, WHITE, .035)
            for i in range(15):
                t = 520.5 + i * 2.5; q.line([(s0, t), (s1, t)], .12, WHITE, .035); n += i < 14
                if i < 14 and rnd.random() < .5: q.m.put(craft.car(cols[rnd.integers(len(cols))], rnd.random() < .12), t + 1.25, float(q.level(s0, t)) + .03, -(s0 + s1) / 2, 180 * int(rnd.random() < .7) )
    return n


def parked(q, ST):
    """Three airliners on the stands in front of the terminal, noses towards it."""
    for k, tail in ((1, (70, 96, 128)), (2, (150, 52, 46)), (4, (52, 108, 116))): s = ST[k]; q.m.put(craft.airliner(tail).flood(), 360.6, float(q.level(s, 345)), -s, 90)


def ltfi(W):
    """Samsun's small airfield near Engiz: 960 x 30 m of asphalt."""
    f = A.LTFI; g = Terrain(); on = np.linspace(0, f.length, 40); c = np.polyfit(on, g(*f(on, 0 * on)), 1); q = Field(f, lambda s, t: np.where(np.abs(t) < 45, np.polyval(c, s), g(*f(s, t)))); L = f.length; m = q.m
    tar = lambda s, t: np.full((len(s), 3), (96, 95, 93)) * (1 - .1 * np.exp(-(t / 5) ** 2))[:, None]
    runway(q, L, 15, 1.5, ("01", "19"), tar, 8, ((150, 30, 5, 4), (150, 30, 5, 4)), ((), ()), .3, .45)
    for w in (965370819, 965370821):
        p = outline(w, f); q.sheet(LineString(p).buffer(5.5, cap_style=2).difference(R(0, L, -16, 16)), "ROAD", (0, 0, 93), .03); q.line(p, .2)
    q.sheet(Polygon(outline(1436704090, f)), "ROAD", (0, 0, 93), .025); y = float(q.level(694, -218)); m.box(-222, -214, y - .5, y + 4.2, -702, -686, "FACADE", (206, 198, 184), solid=True); m.box(-222.6, -213.4, y + 4.2, y + 4.5, -702.6, -685.4, "PLASTER", (180, 176, 170))
    for s in np.linspace(0, L, 17):
        for t in (-16.2, 16.2): m.lamp(t, float(q.level(s, t)) + .4, -s, (1, .93, .8), size=.9)
    W.put(m, f.o[0], 0, f.o[1], f.heading)


def main():
    t = time.time(); W = Mesh(); ltfh(W); ltfi(W); pickle.dump(W, open(f"{C.WORK}/airport.pkl", "wb"), protocol=4)
    print(f"[{time.time() - t:4.0f}s] airport: {W.triangles} triangles, {len(W.boxes)} solids, {len(W.lamps)} lights", flush=True)


if __name__ == "__main__":
    main()
