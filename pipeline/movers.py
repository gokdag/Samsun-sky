"""Models of what moves: birds, buffaloes and horses of the delta, the cabins of the cable car, wind turbines.

Written to public/data/s/movers.bin for src/world/Movers.ts.  Each model faces north (x right, y up, z back) and carries one number per point, `part`, that says
how it moves: birds 0 body, 1 wing; animals 0..1 how far a point follows the head; turbine 0 tower, .5 nacelle, 1 rotor.
"""
import json, math, os, struct, sys, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import config as C
from mesh import F, Mesh, nrm, sculpt

P = lambda s, u, f: (s, u, -f)                       # right, up, forward


def weigh(m, f):
    """Attach part = f(points) to a mesh."""
    m.w = np.concatenate([np.broadcast_to(np.asarray(f(p[0]), "f8"), len(p[0])) for p in m.parts]) if m.parts else np.zeros(0); return m


def merge(*ms):
    r = Mesh(); r.w = np.concatenate([m.w for m in ms]); r.parts = [p for m in ms for p in m.parts]; return r


# birds -----------------------------------------------------------------------------------------------------------------------
def bird(span, chord, L, R, neck, bill, legs, body, wing, tip, back, billc, legc, headc=None, fingers=0, pointed=False, thick=.09, pouch=None):
    """A bird on the wing.  neck: points (up, forward) from the breast to the head; wing, tip: colours of coverts and flight feathers."""
    b = Mesh(); a = np.linspace(0, 2 * math.pi, 11)[:-1]; prof = [(-.5, .02, .1), (-.42, .3, .08), (-.22, .78, .03), (0, 1, 0), (.22, .9, .01), (.38, .6, .03), (.5, .28, .05)]
    ring = lambda f, u, rx, ry: [P(rx * math.cos(t), u + ry * math.sin(t), f) for t in a]; B, T = np.array(body), np.array(back)
    rows = np.array([ring(f * L, h * L * .35, r * R, r * R * .92) for f, r, h in prof]); col = np.where((np.sin(a) > .25)[None, :, None], T, B) * np.ones((len(prof), 1, 1)); b.skin(rows, "PLASTER", col, caps=(True, True))
    n = [np.array(P(0, u, f)) for u, f in neck]; r = np.linspace(R * .5, R * .27, len(n)); hc = headc or body; b.tube(n, r, "PLASTER", hc, 8); h = n[-1]; b.tube([h + P(0, 0, -R * .5), h + P(0, R * .06, 0), h + P(0, 0, R * .55)], np.array([R * .24, R * .4, R * .2]), "PLASTER", hc, 8)
    b.tube([h + P(0, 0, R * .45), h + P(0, -R * .12, R * .45 + bill)], np.array([R * .17, R * .03]), "PLASTER", billc, 6)
    if pouch: b.tube([h + P(0, -R * .22, R * .3), h + P(0, -R * .52, R * .45 + bill * .45), h + P(0, -R * .2, R * .45 + bill * .96)], np.array([R * .2, R * .3, R * .05]), "PLASTER", pouch, 6)
    f0 = -.46 * L; b.skin(np.array([[P(x, .06 * L + t, f) for x, t in ((-w, 0), (0, .012), (w, 0), (0, -.012))] for f, w in ((f0 + .06 * L, R * .4), (f0 - .16 * L, R * .75), (f0 - .24 * L, R * .5))]), "PLASTER", tip if fingers else body, caps=(True, True))          # tail
    if legs: [b.tube([P(s * R * .25, -R * .35, f0 + .2 * L), P(s * R * .2, -.01, f0 - legs)], np.array([.016, .011]) * max(1, L / .9), "PLASTER", legc, 4) for s in (-1, 1)]
    w = Mesh(); N = 13; st = np.linspace(0, 1, N); x0 = R * .55; reach = span / 2 - x0
    for s in (-1, 1):
        rows, cols = [], []
        for t in st:
            c = chord * ((1 - .12 * t) * (1 - .42 * max(0, (t - .72) / .28) ** 2) if not pointed else max(.06, (1 - t ** 2.3) ** .75)); le = .3 * L * .5 + (.16 * chord * math.sin(min(t / .45, 1) * math.pi / 2) - (.5 if pointed else .22) * chord * max(0, t - .45) / .55 * 1.6); h = R * .45 + .05 * reach * math.sin(t * math.pi * .55)
            k = np.array([0, .12, .4, .7, 1.0, .7, .4, .12]); up = np.array([0, .8, 1, .55, 0, -.25, -.4, -.35]) * thick * c * (1 - .5 * t)
            rows.append([P(s * (x0 + reach * t), h + u, le - q * c) for q, u in zip(k, up)]); dark = np.clip((k - (.52 if t < .55 else .52 - 1.1 * (t - .55))) / .1, 0, 1)[:, None]; cols.append(np.array(wing) * (1 - dark) + np.array(tip) * dark)
        w.skin(np.array(rows), "PLASTER", np.array(cols), caps=(False, True))
        for i in range(fingers):                                                                                                   # spread primaries
            q = i / (fingers - 1); x = x0 + reach * (.985 - .1 * q); f = rows[-1][0][2] * -1 - chord * (.02 + .56 * q); l = span * .075 * (1 - .22 * q); d = nrm(np.array([1.0, .1, .22 - .75 * q])); base = np.array([x, R * .45 + .05 * reach, f]); e = np.array([-d[2], 0, d[0]]) * chord * .055
            v = [base - e, base + e, base + d * l * .7 + e * .9, base + d * l, base + d * l * .7 - e * .9]; v = [(s * p[0], p[1], -p[2]) for p in v]; w.face(v, "PLASTER", (0, 1, 0), tip); w.face([(x_, y_ - .004, z_) for x_, y_, z_ in v], "PLASTER", (0, -1, 0), tip)
    return merge(weigh(b, lambda p: 0), weigh(w, lambda p: 1))


def birds():
    W, K = (232, 230, 222), (34, 34, 38)
    return dict(
        stork=bird(2.05, .34, .78, .125, [(.03, .26), (.05, .42), (.07, .62)], .19, .42, W, W, K, W, (186, 58, 38), (186, 58, 38), fingers=5),
        heron=bird(1.6, .30, .62, .095, [(.02, .2), (-.03, .32), (.02, .42), (.06, .40)], .13, .34, W, W, (214, 214, 210), W, (206, 176, 80), (60, 60, 56)),
        pelican=bird(3.1, .46, 1.25, .2, [(.05, .44), (.2, .58), (.3, .5), (.33, .62)], .42, 0, W, (224, 224, 220), (62, 62, 66), W, (176, 160, 120), K, headc=(226, 224, 216), fingers=6, pouch=(222, 138, 46)),
        duck=bird(.92, .15, .40, .085, [(.02, .15), (.05, .24), (.07, .31)], .055, 0, (172, 164, 150), (128, 116, 102), (82, 74, 68), (118, 104, 90), (120, 124, 96), K, headc=(74, 58, 46), pointed=True),
        gull=bird(1.32, .17, .46, .08, [(.02, .17), (.04, .25)], .06, 0, W, (178, 182, 188), (120, 124, 130), (186, 190, 196), (214, 178, 70), K, pointed=True))


def wader():
    """Standing heron, 0.95 m; its colour comes from the app: egrets white, others grey or purple."""
    m = Mesh(); W = (232, 230, 224); a = np.linspace(0, 2 * math.pi, 9)[:-1]
    m.skin(np.array([[P(r * .8 * math.cos(t), u + r * math.sin(t), f) for t in a] for f, u, r in ((-.3, .40, .012), (-.2, .43, .055), (-.05, .49, .092), (.08, .54, .085), (.16, .58, .045))]), "PLASTER", W, caps=(True, True))
    m.tube([P(0, .56, .13), P(0, .66, .21), P(0, .74, .17), P(0, .84, .14), P(0, .93, .17), P(0, .95, .22)], np.array([.045, .032, .026, .022, .024, .03]), "PLASTER", W, 6); m.tube([P(0, .95, .22), P(0, .93, .38)], np.array([.018, .004]), "SIGN", (196, 166, 70), 5)
    for s in (-1, 1): m.tube([P(s * .035, .46, -.02), P(s * .04, .24, .03), P(s * .04, -.1, 0)], np.array([.018, .01, .009]), "SIGN", (58, 56, 50), 4)
    return weigh(m, lambda p: np.clip((p[:, 1] - .56) / .2, 0, 1) * (p[:, 2] < -.05))


def swimmer():
    """Dalmatian pelican on the water, 1.7 m long; the water is at the height 0."""
    m = Mesh(); W = np.array([232, 230, 222]); a = np.linspace(0, 2 * math.pi, 13)[:-1]
    rows = [(-.72, .20, .03), (-.58, .20, .11), (-.34, .19, .21), (-.05, .17, .25), (.2, .17, .22), (.36, .2, .15), (.44, .25, .09)]
    m.skin(np.array([[P(r * 1.05 * math.cos(t), u + r * .95 * math.sin(t), f) for t in a] for f, u, r in rows]), "PLASTER", np.where((np.sin(a) > .8)[None, :, None], W * .93, W) * np.ones((len(rows), 1, 1)), caps=(True, True))
    for s in (-1, 1): m.skin(np.array([[P(s * (x + w * math.cos(t)), u + h * math.sin(t), f) for t in a] for f, x, u, w, h in ((.24, .13, .3, .06, .06), (.05, .17, .31, .09, .12), (-.3, .14, .31, .08, .11), (-.62, .06, .29, .04, .05), (-.8, .03, .27, .012, .02))]), "PLASTER", np.array([W * .97, W * .95, W * .92, W * .5, W * .3])[:, None, :] * np.ones((1, len(a), 1)), caps=(True, True))      # folded wings
    n = [P(0, .22, .34), P(0, .4, .5), P(0, .55, .5), P(0, .68, .4), P(0, .82, .4), P(0, .88, .5)]; m.tube(n, np.array([.12, .085, .066, .06, .066, .075]), "PLASTER", W, 8)
    m.tube([P(0, .885, .54), P(0, .84, .72), P(0, .76, .98)], np.array([.036, .03, .016]), "SIGN", (176, 160, 120), 6); m.tube([P(0, .85, .53), P(0, .77, .7), P(0, .75, .95)], np.array([.04, .055, .012]), "SIGN", (222, 138, 46), 6)
    return weigh(m, lambda p: 0)


def swamphen():
    """Purple swamphen (saz horozu), 0.48 m, the emblem of the delta: violet blue, red bill and legs, white below the tail."""
    m = Mesh(); a = np.linspace(0, 2 * math.pi, 9)[:-1]; B, V, H, R = np.array([54, 56, 110]), np.array([66, 106, 138]), np.array([112, 120, 146]), (204, 44, 30)
    rows = [(-.21, .30, .012, B), (-.16, .285, .045, np.array([236, 236, 232])), (-.08, .265, .075, B), (.03, .265, .083, B), (.11, .29, .064, V), (.15, .32, .042, V)]
    m.skin(np.array([[P(r * .85 * math.cos(t), u + r * math.sin(t), f) for t in a] for f, u, r, _ in rows]), "PLASTER", np.array([np.where((np.sin(a) > -.2)[:, None] & (i == 1), B, c) for i, (_, _, _, c) in enumerate(rows)]), caps=(True, True))
    m.tube([P(0, .31, .13), P(0, .38, .165), P(0, .44, .165), P(0, .465, .19)], np.array([.042, .03, .027, .031]), "PLASTER", H, 6); m.tube([P(0, .49, .17), P(0, .478, .205), P(0, .455, .255)], np.array([.012, .021, .004]), "SIGN", R, 6)
    for s in (-1, 1): m.tube([P(s * .035, .23, 0), P(s * .038, .13, .025), P(s * .04, .01, -.005)], np.array([.012, .008, .007]), "SIGN", R, 4); m.tube([P(s * .04, .01, -.05), P(s * .045, .008, .08)], np.array([.005, .004]), "SIGN", R, 4)
    return weigh(m, lambda p: np.clip((p[:, 1] - .3) / .1, 0, 1) * (p[:, 2] < -.1))


# animals ----------------------------------------------------------------------------------------------------------------------
def buffalo():
    """Anatolian water buffalo: about 1.35 m at the shoulder, 2.4 m long, horns swept back."""
    b = F.bone; q = [b(P(0, .98, -.78), P(0, 1.0, .5), .37, .4), F.egg(P(0, .84, -.12), (.42, .4, .82)), b(P(0, 1.16, .42), P(0, 1.18, .1), .2, .16), b(P(0, 1.1, -.95), P(0, 1.02, -.6), .22, .3), b(P(0, 1.06, .6), P(0, 1.14, 1.12), .28, .17)]
    for s in (-1, 1):
        q += [b(P(s * .2, .86, .5), P(s * .22, .44, .5), .16, .085), b(P(s * .22, .44, .5), P(s * .22, .07, .47), .078, .075), b(P(s * .2, .9, -.78), P(s * .23, .46, -.86), .2, .09), b(P(s * .23, .46, -.86), P(s * .22, .07, -.8), .08, .075)]
    head = [b(P(0, 1.18, 1.14), P(0, .92, 1.56), .165, .1), b(P(0, .93, 1.54), P(0, .88, 1.62), .105, .09)] + [b(P(s * .15, 1.18, 1.1), P(s * .33, 1.12, 1.04), .05, .035) for s in (-1, 1)]
    m = Mesh(); sculpt(F.join(q + head, .09), (-.6, -.03, -1.75), (.6, 1.5, 1.25), .085, "HIDE", (74, 68, 66), m); m.paint(lambda p, n: np.where((p[:, 1] < .5)[:, None], np.array([92, 84, 78]), np.array([70, 64, 63])) * (1 - .2 * (p[:, 1] > 1.2))[:, None])
    for s in (-1, 1): m.tube([P(s * .1, 1.3, 1.1), P(s * .3, 1.33, 1.02), P(s * .45, 1.42, .84), P(s * .44, 1.56, .66), P(s * .34, 1.64, .58)], np.array([.065, .058, .046, .03, .008]), "PLASTER", (96, 88, 80), 6)
    m.tube([P(0, 1.16, -1.14), P(0, .9, -1.2), P(0, .5, -1.17), P(0, .38, -1.17)], np.array([.03, .022, .02, .045]), "HIDE", (52, 48, 46), 5); return weigh(m, lambda p: np.clip((-p[:, 2] - .62) / .45, 0, 1))


def horse():
    """Yılkı horse, 1.42 m at the withers; pale here, the app gives it its colour."""
    b = F.bone; C1, DARK = np.array([214, 206, 198]), np.array([72, 66, 62])
    q = [b(P(0, 1.1, -.48), P(0, 1.08, .4), .285, .27), F.egg(P(0, 1.0, -.05), (.29, .3, .6)), b(P(0, 1.2, -.55), P(0, 1.12, -.42), .24, .26), b(P(0, 1.18, .42), P(0, 1.3, .22), .2, .1), b(P(0, 1.16, .5), P(0, 1.62, .94), .2, .105), b(P(0, 1.3, .55), P(0, 1.66, .9), .12, .08)]
    for s in (-1, 1):
        q += [b(P(s * .15, 1.0, .42), P(s * .15, .52, .45), .12, .06), b(P(s * .15, .52, .45), P(s * .15, .1, .43), .05, .045), b(P(s * .15, .06, .43), P(s * .15, .04, .47), .055, .06), b(P(s * .15, 1.02, -.56), P(s * .16, .56, -.72), .17, .065), b(P(s * .16, .56, -.72), P(s * .15, .1, -.66), .055, .045), b(P(s * .15, .06, -.66), P(s * .15, .04, -.62), .055, .06)]
    head = [b(P(0, 1.68, .96), P(0, 1.42, 1.34), .125, .07), b(P(0, 1.43, 1.32), P(0, 1.38, 1.4), .075, .062)] + [b(P(s * .06, 1.76, .92), P(s * .07, 1.88, .94), .035, .012) for s in (-1, 1)]
    m = Mesh(); sculpt(F.join(q + head, .06), (-.45, -.03, -1.55), (.45, 1.98, 1.05), .07, "HIDE", (200, 190, 180), m); m.paint(lambda p, n: np.where((p[:, 1] < .38)[:, None], DARK, C1))
    a = [(1.76, .86), (1.62, .74), (1.46, .6), (1.34, .42)]; r = np.array([[P(x, u + d * .72, f - d * .7) for x, d in ((-.03, .02), (0, .13), (.03, .02), (.06, -.12), (0, -.05), (-.06, -.12))] for u, f in a]); m.skin(r, "HIDE", DARK, caps=(True, True))          # mane
    m.tube([P(0, 1.3, -.76), P(0, 1.2, -.9), P(0, .8, -.95), P(0, .45, -.92)], np.array([.04, .06, .075, .02]), "HIDE", DARK, 6); return weigh(m, lambda p: np.clip((-p[:, 2] - .36) / .42, 0, 1) * (p[:, 1] > .95))


# machines -----------------------------------------------------------------------------------------------------------------------
def cabin():
    """Cabin for six, hanging from the rope at the origin.  Form and colour assumed."""
    m = Mesh(); W, G, S = (222, 224, 224), (52, 62, 70), (110, 114, 118); m.box(-.09, .09, -.16, .1, -.3, .3, "STEEL", S); m.tube([(0, 0, 0), (0, -.7, 0), (0, -1.42, 0)], .045, "STEEL", S, 8)
    def ring(y, w, d, r=.34, n=4): return [(sx * (w - r) + r * math.cos(t), y, sz * (d - r) + r * math.sin(t)) for sx, sz, t0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)) for t in np.radians(np.linspace(t0, t0 + 90, n))]
    rows = [(-1.42, .3, .4, W), (-1.48, .72, .95, W), (-1.6, .8, 1.02, W), (-1.62, .8, 1.02, G), (-2.52, .84, 1.06, G), (-2.54, .84, 1.06, W), (-3.2, .78, 1.0, W), (-3.4, .5, .7, S)]
    for (y0, a0, b0, c0), (y1, a1, b1, c1) in zip(rows, rows[1:]): m.skin(np.array([ring(y0, a0, b0), ring(y1, a1, b1)]), "GLASS" if c0 is c1 is G or (c0 is G and c1 is G) else "PLASTER", c1 if c0 is not c1 else c0, smooth=False)
    m.skin(np.array([ring(-1.42, .3, .4), ring(-1.42, .02, .02, .01)]), "PLASTER", W, smooth=False); m.skin(np.array([ring(-3.4, .5, .7), ring(-3.4, .02, .02, .01)]), "PLASTER", S, smooth=False)
    for sx, sz in ((1, 1), (-1, 1), (-1, -1), (1, -1)): m.tube([(sx * .76, -1.58, sz * .98), (sx * .8, -2.56, sz * 1.02)], .035, "PLASTER", W, 5)
    return weigh(m, lambda p: 0)


def turbine(H=80.0, D=117.0):
    """Three blades, tubular tower: 80 m to the hub, 117 m across."""
    W = (226, 228, 228); t = Mesh(); t.lathe([(3.4, -3), (3.4, .2), (2.15, .25), (1.95, 27), (1.7, 54), (1.45, H - 1.9)], 0, 0, 16, "PLASTER", W); n = Mesh(); a = np.linspace(0, 2 * math.pi, 13)[:-1]
    box_ = lambda f, w, h: [P(w * np.sign(math.cos(q)) * abs(math.cos(q)) ** .5, H + .1 + h * np.sign(math.sin(q)) * abs(math.sin(q)) ** .5, f) for q in a]; n.skin(np.array([box_(3.4, 1.5, 1.6), box_(2.6, 1.75, 1.9), box_(-5.6, 1.75, 1.9), box_(-7.6, 1.4, 1.5)]), "PLASTER", W, caps=(True, True))
    r = Mesh(); r.skin(np.array([[P(q * math.cos(x), H + q * math.sin(x), f) for x in a] for f, q in ((3.5, 1.6), (4.6, 1.7), (5.9, 1.25), (6.7, .3))]), "PLASTER", W, caps=(False, True))
    st = [(1.2, 1.15, 1.15, 0), (5, 1.15, 1.1, .1), (12, 1.85, .5, .26), (20, 1.6, .34, .17), (34, 1.12, .2, .08), (48, .72, .11, .03), (56.5, .4, .06, 0), (D / 2, .1, .03, 0)]
    for k in range(3):
        c, s = math.cos(k * 2 * math.pi / 3), math.sin(k * 2 * math.pi / 3); rows = []
        for y, w, h, tw in st: q = [(w * math.cos(x) + .25 * w, h * math.sin(x)) for x in np.linspace(0, 2 * math.pi, 9)[:-1]]; q = [(x * math.cos(tw) - z * math.sin(tw), x * math.sin(tw) + z * math.cos(tw)) for x, z in q]; rows.append([P(x * c + y * s, H - x * s + y * c, 5.1 + z) for x, z in q])
        r.skin(np.array(rows), "PLASTER", W, caps=(False, True))
    return merge(weigh(t, lambda p: 0), weigh(n, lambda p: .5), weigh(r, lambda p: 1))


def pack(models, path):
    head, body = {}, b""
    for name, m in models.items():
        p, n, k, c, i, b = [], [], [], [], [], 0
        for q, nn, kk, uv, col, sky, idx, fine in m.parts: p.append(q); n.append(nn); k.append(kk); c.append(col); i.append(idx + b); b += len(q)
        p, n, k, c, i = map(np.concatenate, (p, n, k, c, i)); assert len(p) < 65536 and len(m.w) == len(p)
        head[name] = dict(v=len(p), i=int(i.size), at=len(body)); a = np.concatenate([np.rint(n * 127).astype("i1"), np.rint(m.w * 127).astype("i1")[:, None]], 1); q = np.concatenate([np.clip(np.rint(c), 0, 255).astype("u1"), (k & 63).astype("u1")[:, None]], 1)
        body += p.astype("<f4").tobytes() + a.tobytes() + q.tobytes() + i.astype("<u2").tobytes() + b"\0" * (-2 * i.size % 4)
        print(f"  {name:8s} {len(p):6d} points {i.size // 3:6d} triangles")
    j = json.dumps(head).encode(); j += b" " * (-len(j) % 4)
    with open(path, "wb") as f: f.write(zlib.compress(struct.pack("<I", len(j)) + j + body, 9))
    print(f"{os.path.getsize(path) / 1024:.0f} KB")


def main():
    pack({**birds(), "wader": wader(), "swimmer": swimmer(), "swamphen": swamphen(), "buffalo": buffalo(), "horse": horse(), "cabin": cabin(), "turbine": turbine()}, os.path.join(C.OUT, "s", "movers.bin"))


if __name__ == "__main__":
    main()
