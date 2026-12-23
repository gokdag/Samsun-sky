"""Vehicles: a twin-jet airliner with its stairs, in the size of the Boeing 737-800 that most flights to Samsun use.

The livery is neutral on purpose: which airline stands on which stand changes by the hour.
"""
import math
import numpy as np
from mesh import Mesh, nrm

WHITE, BELLY, DARK, TYRE = (232, 233, 234), (176, 180, 184), (40, 44, 50), (34, 34, 36)
#          from the nose, half width, half height, height of the middle
HULL = [(0.0, .04, .04, 2.62), (.25, .52, .46, 2.66), (.8, .95, .84, 2.78), (1.6, 1.32, 1.2, 2.98), (2.6, 1.6, 1.6, 3.2), (3.8, 1.78, 1.86, 3.32), (5.4, 1.88, 2.0, 3.38), (8, 1.88, 2.0, 3.38), (14, 1.88, 2.0, 3.38), (20, 1.88, 2.0, 3.38), (25.5, 1.88, 2.0, 3.38),
        (28.5, 1.8, 1.86, 3.52), (31.5, 1.52, 1.5, 3.84), (34.5, 1.1, 1.08, 4.22), (37, .64, .68, 4.56), (39, .3, .34, 4.82), (39.5, .12, .14, 4.88)]


def around(x, a, lift=0.0):
    """Point on the fuselage x metres behind the nose; a = 0 on top, 90 degrees on the right."""
    h = np.asarray(HULL); w, v, c = (np.interp(x, h[:, 0], h[:, k]) for k in (1, 2, 3)); a = math.radians(a); return np.array([(w + lift) * math.sin(a), c + (v + lift) * math.cos(a), x])


def blade(m, st, kind, col, thick=0.11, **k):
    """Wing or fin through stations (leading edge point, chord, direction of thickness)."""
    f = np.array([(0, 0), (.06, .55), (.3, 1), (.65, .62), (1, .03), (.65, -.45), (.3, -.7), (.06, -.45)]); R = [[np.asarray(p, "f8") + (0, 0, u * c) + nrm(n) * w * c * thick / 2 for u, w in f] for p, c, n in st]
    return m.skin(np.array(R), kind, col, caps=(False, True), **k)


def airliner(tail=(70, 96, 128), stairs=True):
    """Nose to the north; the nose wheel stands at the origin."""
    m = Mesh(); g = Mesh(); n = 20; t = np.linspace(0, 2 * math.pi, n, endpoint=False)
    R = np.array([[(w * math.sin(a), c + v * math.cos(a), x) for a in t] for x, w, v, c in HULL]); C_ = np.where((np.cos(t) > -0.45)[None, :, None], WHITE, BELLY) * np.ones((len(HULL), 1, 1)); m.skin(R, "SIGN", C_)
    for sd in (-1, 1):
        for x in np.arange(5.9, 31.2, 0.508): m.add([around(x + i * .13, sd * (90 - j), .012) for i, j in ((-1, 5), (1, 5), (1, 15.5), (-1, 15.5))], (sd, 0.15, 0), [(0, 1, 2), (0, 2, 3)], "GLASS", None, DARK, fine=True)
        for x, w, h0, h1 in ((5.0, .43, 101, 48), (32.2, .4, 104, 47), (17.2, .26, 96, 66), (18.6, .26, 96, 66)):              # doors and exits
            for a, b, c, d in ((-w, -w + .035, h0, h1), (w - .035, w, h0, h1), (-w, w, h0, h0 - 1.2), (-w, w, h1 + 1.2, h1)):
                q = [around(x + a, sd * v, .012) for v in np.linspace(c, d, 6)] + [around(x + b, sd * v, .012) for v in np.linspace(c, d, 6)]; m.add(q, (sd, .1, 0), [(i, i + 1, i + 6) for i in range(5)] + [(i + 1, i + 7, i + 6) for i in range(5)], "SIGN", None, (120, 124, 130), fine=True)
        for a0, a1, x0, x1, x2, x3 in ((1.5, 24, 1.72, 1.72, 2.62, 2.72), (26, 47, 1.75, 1.98, 3.0, 2.78), (49, 66, 2.05, 2.5, 3.3, 3.1)):                   # flight deck windows
            m.add([around(x0, sd * a0, .015), around(x1, sd * a1, .015), around(x2, sd * a1, .015), around(x3, sd * a0, .015)], nrm(around(2.4, sd * (a0 + a1) / 2) - (0, 3.1, 3.4)), [(0, 1, 2), (0, 2, 3)], "GLASS", None, (26, 30, 36))
        up = lambda d: (-sd * math.sin(math.radians(d)), math.cos(math.radians(d)), 0)
        blade(m, [((sd * 1.0, 2.05, 13.6), 8.6, up(6)), ((sd * 1.9, 2.12, 14.1), 7.6, up(6)), ((sd * 5.3, 2.5, 15.95), 5.1, up(6)), ((sd * 11, 3.12, 18.95), 3.35, up(6)), ((sd * 16.6, 3.72, 21.9), 1.72, up(6)), ((sd * 17.15, 3.92, 22.3), 1.5, up(40)), ((sd * 17.45, 4.5, 22.75), 1.25, up(78)), ((sd * 17.9, 6.15, 23.85), .55, up(82))], "SIGN", (196, 199, 202), .12)
        blade(m, [((sd * .5, 4.6, 33.1), 4.0, up(7)), ((sd * 1.2, 4.68, 33.6), 3.7, up(7)), ((sd * 7.17, 5.42, 37.2), 1.35, up(7))], "SIGN", (200, 203, 206), .1)
        c, y = sd * 4.83, 1.62; prof = [(12.55, .8), (12.4, .92), (12.55, 1.03), (13.2, 1.1), (14.6, 1.1), (16.2, .92), (17.2, .72)]
        ring = lambda x, r: [(c + r * math.sin(a), y + r * (1 if math.cos(a) > 0 else .93) * math.cos(a), x) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)]
        m.skin(np.array([ring(*q) for q in prof]), "SIGN", (214, 216, 219)); m.skin(np.array([ring(12.55, .8), ring(13.3, .74), ring(13.35, .02)]), "SIGN", (30, 31, 34)); m.skin(np.array([ring(17.2, .72), ring(16.9, .6), ring(17.9, .34), ring(18.6, .03)]), "STEEL", (92, 90, 88))
        m.add([(c, 2.66, 13.6), (c, 2.75, 17.6), (c, 2.2, 17.6), (c, 2.4, 13.6)], (sd, 0, 0), [(0, 1, 2), (0, 2, 3)], "SIGN", None, (205, 207, 210)); m.add([(c, 2.66, 13.6), (c, 2.75, 17.6), (c, 2.2, 17.6), (c, 2.4, 13.6)], (-sd, 0, 0), [(0, 1, 2), (0, 2, 3)], "SIGN", None, (205, 207, 210))
        x = sd * 2.86; m.tube([(x * .82, 2.0, 19.5), (x, .56, 19.6)], .13, "STEEL", (150, 152, 155), 6)
        for o in (-.43, .43): m.tube([(x + o - .19, .56, 19.6), (x + o + .19, .56, 19.6)], .56, "SIGN", TYRE, 14)
        m.tube([(sd * .24 - .1, .34, 4.0), (sd * .24 + .1, .34, 4.0)], .34, "SIGN", TYRE, 12)
    m.tube([(0, 1.6, 4.3), (0, .34, 4.0)], .09, "STEEL", (150, 152, 155), 6)
    fin = [((0, 5.0, 29.6), 8.4, (1, 0, 0)), ((0, 5.6, 31.6), 6.4, (1, 0, 0)), ((0, 6.5, 32.7), 5.5, (1, 0, 0)), ((0, 12.5, 37.5), 2.1, (1, 0, 0))]; blade(m, fin, "SIGN", tail, .09)
    if stairs:                                                                                                       # to the front door on the left
        top, a = 2.72, np.array([-2.05, 0, 5.0]); k = 17
        for i in range(k): z = 5.0; x = -3.3 - i * .29; h = top - i * top / k; m.box(x - .29, x, h - .04, h, z - .75, z + .75, "STEEL", (150, 154, 158), fine=True); m.box(x - .02, x, h - .17, h, z - .75, z + .75, "STEEL", (130, 134, 138), fine=True)
        m.box(-3.35, -1.95, top - .12, top, 4.2, 5.8, "STEEL", (170, 173, 176)); e = -3.3 - k * .29
        for z in (4.22, 5.78):
            m.tube([(-3.3, top - .1, z), (e, .12, z)], .09, "SIGN", (225, 226, 228), 6); m.tube([(-1.95, top + 1.05, z), (-3.3, top + 1.05, z), (e, 1.2, z)], .035, "SIGN", (225, 226, 228), 5, fine=True)
            for q in np.linspace(0, 1, 7): m.tube([(-3.3 + (e + 3.3) * q, top - (top - .1) * q - .1, z), (-3.3 + (e + 3.3) * q, top + 1.05 - (top - .15) * q, z)], .02, "SIGN", (225, 226, 228), 4, fine=True)
            m.tube([(-3.2, top - .1, z), (-3.2, .3, z)], .06, "STEEL", (150, 152, 155), 5)
        m.box(-7.4, -2.6, .35, .62, 4.35, 5.65, "SIGN", (200, 176, 60))
        for x in (-7.0, -3.2): m.tube([(x, .3, 4.2), (x, .3, 5.8)], .3, "SIGN", TYRE, 10)
    m.solid(0, 19.7, 19.7, 2.0, 1.2, 5.5, 0, 1)
    for sd in (-1, 1): d = nrm([sd * 15, 0, 7.5]); m.solid(sd * 9.6, 20.2, 9, 2.1, 1.4, 3.9, d[0], d[2])
    m.solid(0, 35.5, 3.6, .5, 5, 12.4, 0, 1)
    return g.put(m, 0, 0, -4.0)


def car(col, van=False):
    """A parked car, nose to the north, wheels on the ground."""
    m = Mesh(); L, w, h0, h1 = (2.45, .92, .98, 1.95) if van else (2.15, .88, .86, 1.44); side = [(-L, .32), (-L + .06, .72), (-L * .56, h0), (-L * .22, h1), (L * .52, h1), (L * .86, h0 + .04), (L, .82), (L, .32)]
    for x, n in ((-w, -1), (w, 1)):
        P = [(x * (.86 if y > h0 + .1 else 1), y, z) for z, y in side]; m.add([P[0], P[1], P[2], P[5], P[6], P[7]], (n, .05, 0), [(0, 1, 2), (0, 2, 3), (0, 3, 4), (0, 4, 5)], "SIGN", None, col); m.add([P[2], P[3], P[4], P[5]], nrm((n, .28, 0)), [(0, 1, 2), (0, 2, 3)], "GLASS", None, DARK)
        for z in (-L * .62, L * .6): m.tube([(x * 1.01 - n * .2, .31, z), (x * 1.01, .31, z)], .31, "SIGN", TYRE, 8, fine=True)
    for i in range(len(side) - 1):
        (z0, y0), (z1, y1) = side[i], side[i + 1]; k0, k1 = (.86 if y0 > h0 + .1 else 1), (.86 if y1 > h0 + .1 else 1); g = i in (2, 4)
        m.face([(-w * k0, y0, z0), (w * k0, y0, z0), (w * k1, y1, z1), (-w * k1, y1, z1)], "GLASS" if g else "SIGN", (0, 1 if 0 < i < 6 else 0, -1 if i < 3 else 1 if i > 3 else 0), DARK if g else col)
    return m


PAINTS = [(214, 215, 216)] * 7 + [(150, 153, 157)] * 4 + [(84, 88, 94)] * 3 + [(34, 36, 40)] * 3 + [(128, 34, 32), (38, 62, 104), (42, 84, 70), (170, 150, 118)]
