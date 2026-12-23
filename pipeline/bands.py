"""Matrix from Sentinel-2 bands (B4, B3, B2 reflectance) to linear sRGB reflectance.

Raw B4/B3/B2 shown as RGB makes vegetation too dark and too blue-green, because the narrow red
band sits in the chlorophyll absorption line while the eye's red response peaks near 600 nm.
The matrix is a white-preserving least-squares fit over typical natural reflectance curves,
integrated with the CIE 1931 observer (Wyman et al. 2013 fits) under D65.  The curves are
generic textbook shapes, so this is a perceptual approximation and not a calibration.
"""
import numpy as np

wl = np.arange(400, 701, 10)
knots = {
    "broadleaf": ([400, 460, 500, 520, 540, 550, 560, 580, 600, 640, 670, 680, 690, 700], [.030, .034, .042, .070, .098, .102, .096, .068, .056, .043, .034, .035, .052, .11]),
    "conifer": ([400, 460, 500, 520, 540, 550, 560, 580, 600, 640, 670, 680, 690, 700], [.018, .021, .026, .040, .055, .058, .055, .042, .036, .029, .024, .025, .036, .07]),
    "crop": ([400, 460, 500, 520, 540, 550, 560, 580, 600, 640, 670, 680, 690, 700], [.028, .033, .045, .085, .125, .131, .123, .083, .066, .048, .035, .037, .062, .15]),
    "grass": ([400, 460, 500, 520, 550, 560, 580, 600, 640, 670, 680, 700], [.035, .042, .055, .082, .118, .117, .100, .090, .078, .068, .072, .15]),
    "straw": ([400, 450, 500, 550, 600, 650, 700], [.08, .11, .16, .22, .28, .33, .38]),
    "soil light": ([400, 450, 500, 550, 600, 650, 700], [.09, .12, .16, .21, .265, .295, .32]),
    "soil dark": ([400, 450, 500, 550, 600, 650, 700], [.04, .05, .065, .085, .11, .125, .14]),
    "red tile": ([400, 450, 500, 530, 560, 580, 600, 640, 700], [.06, .065, .075, .085, .125, .20, .28, .34, .38]),
    "concrete": ([400, 450, 500, 550, 600, 700], [.20, .235, .26, .28, .295, .31]),
    "asphalt": ([400, 500, 600, 700], [.075, .085, .095, .10]),
    "sand": ([400, 450, 500, 550, 600, 700], [.16, .20, .25, .30, .345, .39]),
    "sea": ([400, 450, 490, 520, 560, 600, 650, 700], [.030, .036, .036, .029, .018, .006, .0035, .002]),
    "turbid": ([400, 450, 490, 530, 560, 580, 600, 650, 700], [.030, .042, .055, .075, .083, .080, .060, .046, .030]),
    "white": ([400, 700], [.9, .9]),
}
S = np.array([np.interp(wl, *k) for k in knots.values()])


def g(l, m, a, b):
    return np.exp(-0.5 * ((l - m) / np.where(l < m, a, b)) ** 2)


cmf = np.array([1.056 * g(wl, 599.8, 37.9, 31.0) + 0.362 * g(wl, 442.0, 16.0, 26.7) - 0.065 * g(wl, 501.1, 20.4, 26.2),
                0.821 * g(wl, 568.8, 46.9, 40.5) + 0.286 * g(wl, 530.9, 16.3, 31.1),
                1.217 * g(wl, 437.0, 11.8, 36.0) + 0.681 * g(wl, 459.0, 26.0, 13.8)])
d65 = np.array([82.75, 91.49, 93.43, 86.68, 104.86, 117.01, 117.81, 114.86, 115.92, 108.81, 109.35, 107.80, 104.79, 107.69, 104.41, 104.05,
                100.0, 96.33, 95.79, 88.69, 90.01, 89.60, 87.70, 83.29, 83.70, 80.03, 80.21, 82.28, 78.28, 69.72, 71.61])
M = np.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]])


def rgb(s):
    v = M @ (cmf * d65 @ s.T)
    return (v / (M @ (cmf * d65).sum(1))[:, None]).T


def band(s, c, w):
    f = np.arange(int(c - w / 2), int(c + w / 2) + 1)
    return np.array([np.interp(f, wl, x).mean() for x in s])


if __name__ == "__main__":
    B = np.stack([band(S, 664.6, 31), band(S, 559.8, 36), band(S, 492.4, 66)], 1)
    T = rgb(S)
    w = 1 / (T.mean(1) + 0.01)                       # relative error matters
    out = []
    for c in range(3):                               # rows sum to one: solve for deviations from a grey
        A = np.stack([B[:, 0] - B[:, 1], B[:, 2] - B[:, 1]], 1) * w[:, None]
        x = np.linalg.lstsq(A, (T[:, c] - B[:, 1]) * w, rcond=None)[0]
        out.append([x[0], 1 - x.sum(), x[1]])
    out = np.array(out)
    print(np.round(out, 4).tolist())
    for n, b, t in zip(knots, B, T):
        print(f"{n:11s} bands {np.round(b, 3)}  true {np.round(t, 3)}  fit {np.round(out @ b, 3)}")
