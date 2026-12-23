"""Where the two airfields lie, and their levelled ground.

Samsun-Çarşamba (LTFH): thresholds, levels, stands and lights from the Turkish AIP (DHMİ, AD 2 LTFH, 2026).
Its plane is laid into the terrain model, which carries waves of 0.3 m there and a bump where the terminal stands.
Samsun (LTFI): runway from OpenStreetMap, level from the terrain model.

All plans are drawn in the frame of a runway: s along it from the first threshold, t to the right of that direction.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import config as C, grid as G

dms = lambda d, m, s: d + m / 60 + s / 3600
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, "f8") - a) / (b - a), 0, 1))


def app(lon, lat):
    e, n = G.to_tm.transform(lon, lat); return np.array([e - C.ORIGIN_E, C.ORIGIN_N - n])


class Frame:
    def __init__(f, a, b):
        f.o = np.asarray(a, "f8"); d = np.asarray(b, "f8") - f.o; f.length = float(np.hypot(*d)); f.u = d / f.length; f.r = np.array([-f.u[1], f.u[0]]); f.heading = math.degrees(math.atan2(f.u[0], -f.u[1]))

    def __call__(f, s, t): s, t = np.asarray(s, "f8"), np.asarray(t, "f8"); return f.o[0] + s * f.u[0] + t * f.r[0], f.o[1] + s * f.u[1] + t * f.r[1]

    def back(f, x, z): x, z = np.asarray(x, "f8") - f.o[0], np.asarray(z, "f8") - f.o[1]; return x * f.u[0] + z * f.u[1], x * f.r[0] + z * f.r[1]


LTFH = Frame(app(dms(36, 33, 14.85), dms(41, 15, 49.61)), app(dms(36, 34, 48.30), dms(41, 14, 42.66)))
LTFI = Frame(app(36.11903, 41.50743), app(36.12082, 41.51589))
THR13, THR31, APRON = 2.4, 5.0, 3.0


def level_ltfh(s, t):
    """(height, weight against the terrain model) of the airport's plane."""
    run = THR13 + (THR31 - THR13) * np.clip(s, -80, 3080) / LTFH.length
    side = smooth(40, 240, t) * smooth(-420, -100, s) * smooth(1250, 900, s)          # the apron side
    y = run + (APRON - run) * side
    strip = smooth(170, 80, np.abs(t)) * smooth(-240, -120, s) * smooth(3240, 3120, s)
    area = smooth(520, 450, t) * smooth(-60, 40, t) * smooth(-220, -110, s) * smooth(1000, 880, s)
    return y, np.maximum(strip, area)


def lay(a, m):
    """Work the planes into the 20 m posts `a` of mosaic m. Changes `a` and returns the largest change."""
    out = 0.0
    for f, plane in ((LTFH, level_ltfh), (LTFI, None)):
        c = np.array([f(s, t) for s in (-500, f.length + 500) for t in (-700, 700)]); x0, z0, x1, z1 = *c.min(0), *c.max(0)
        j0, j1 = int((x0 + C.ORIGIN_E - m.west) / m.res), int((x1 + C.ORIGIN_E - m.west) / m.res) + 2; i0, i1 = int((m.north - C.ORIGIN_N + z0) / m.res), int((m.north - C.ORIGIN_N + z1) / m.res) + 2
        J, I = np.meshgrid(np.arange(j0, j1), np.arange(i0, i1)); s, t = f.back(m.west + J * m.res - C.ORIGIN_E, C.ORIGIN_N - (m.north - I * m.res)); w = a[i0:i1, j0:j1]
        if plane: y, k = plane(s, t)
        else:
            on = (np.abs(t) < 25) & (s > -20) & (s < f.length + 20); p = np.polyfit(s[on], w[on], 1); y = np.polyval(p, s); k = smooth(90, 45, np.abs(t)) * smooth(-120, -50, s) * smooth(f.length + 120, f.length + 50, s)
        new = w + (y - w) * k; out = max(out, float(np.abs(new - w).max())); a[i0:i1, j0:j1] = new
    return out
