"""Bare-earth elevation pyramid.

Source: GEDTM30 v1.2 (1 arc-second global ensemble DTM). Open water is levelled with the water
mask built by hydro.py. Output: posts every 20 m (L7) up to 2.56 km (L0).
"""
import concurrent.futures as cf, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, grid as G, tiles as T
import numpy as np
from rasterio.warp import Resampling, transform_bounds
from scipy import ndimage as ndi

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
CORE_LL = (34.0, 40.3, 38.1, 42.2)


def span(level, ll):
    w, s, e, n = transform_bounds("EPSG:4326", C.CRS, *ll, densify_pts=41)
    t = list(C.tiles_in(level, w, s, e, n))
    xs, ys = [i for i, _ in t], [j for _, j in t]
    return min(xs), min(ys), max(xs), max(ys)


class Mosaic:
    """Posts of a tile range, including one extra sample on every side."""

    def __init__(self, level, x0, y0, x1, y1):
        self.level, self.x0, self.y0, self.x1, self.y1 = level, x0, y0, x1, y1
        self.res = C.tile_size(level) / C.HEIGHT_CELLS
        self.w, self.h = (x1 - x0 + 1) * 256 + 3, (y1 - y0 + 1) * 256 + 3
        b = C.tile_bounds(level, x0, y0)
        self.west, self.north = b[0] - self.res, b[3] + self.res

    def warp(self, src, how=Resampling.bilinear, **k):
        return G.warp(src, self.west, self.north, self.res, self.w, self.h, how, posts=True, **k)

    def tile(self, a, ix, iy):
        x, y = (ix - self.x0) * 256, (iy - self.y0) * 256
        return a[y:y + 259, x:x + 259]

    def tiles(self):
        return ((ix, iy) for iy in range(self.y0, self.y1 + 1) for ix in range(self.x0, self.x1 + 1))


def half(a):
    """[1 2 1] low-pass; the caller picks the shared lattice points."""
    k = np.array([1, 2, 1], "f4") / 4
    return ndi.convolve1d(ndi.convolve1d(a, k, axis=0, mode="nearest"), k, axis=1, mode="nearest")


def coarser(fine, fm, cm, base):
    """Overwrite the part of `base` (mosaic cm) that is covered by the finer mosaic."""
    f = half(fine)
    X = np.arange(cm.w); Y = np.arange(cm.h)
    fx = np.rint((cm.west + X * cm.res - fm.west) / fm.res).astype(int)
    fy = np.rint((fm.north - (cm.north - Y * cm.res)) / fm.res).astype(int)
    ox, oy = (fx >= 0) & (fx < fm.w), (fy >= 0) & (fy < fm.h)
    base[np.ix_(oy, ox)] = f[np.ix_(fy[oy], fx[ox])]
    return base


def sky_view(a, res, out_step):
    """Mean cos^2 of the horizon angle over 16 azimuths."""
    small = a[::out_step, ::out_step]; r = res * out_step
    acc = np.zeros_like(small)
    pad = 96
    p = np.pad(small, pad, mode="edge")
    H, W = small.shape
    for k in range(16):
        t = 2 * np.pi * k / 16; best = np.zeros_like(small)
        for d in (1, 2, 3, 5, 8, 12, 18, 27, 40, 60, 90):
            dx, dy = int(round(d * np.cos(t))), int(round(d * np.sin(t)))
            L = np.hypot(dx, dy) * r
            np.maximum(best, (p[pad + dy:pad + dy + H, pad + dx:pad + dx + W] - small) / L, out=best)
        acc += 1 / (1 + best * best)
    return acc / 16


def with_region(m, a, core, region, how):
    """Outside the 1 arc-second window use the 240 m regional copy, feathered over 2 km, never leaving a cliff."""
    import rasterio
    from rasterio.warp import reproject
    from rasterio.transform import from_origin
    inside = np.zeros((m.h // 4 + 1, m.w // 4 + 1), "f4")
    t = from_origin(m.west - m.res / 2, m.north + m.res / 2, m.res * 4, m.res * 4)
    for p in core:
        with rasterio.open(p) as s:
            k = 16; one = np.ones((s.height // k, s.width // k), "f4")
            tmp = np.zeros_like(inside)
            reproject(one, tmp, src_transform=s.transform * rasterio.Affine.scale(s.width / one.shape[1], s.height / one.shape[0]), src_crs=s.crs, dst_transform=t, dst_crs=C.CRS, resampling=Resampling.nearest)
            inside = np.maximum(inside, tmp)
    d = ndi.distance_transform_edt(np.pad(inside, 0)) * m.res * 4
    k = ndi.zoom(np.clip((d - 500) / 2000, 0, 1).astype("f4"), 4, order=1)[:m.h, :m.w]
    r = np.nan_to_num(m.warp(region, how), nan=0.0)
    return np.nan_to_num(a, nan=0.0) * k + r * (1 - k)


def build():
    core = G.cache("dem", "gedtm_core_*.tif"); region = G.cache("dem", "gedtm_region.tif"); cop = G.cache("dem", "cop_*.tif")
    os.makedirs(C.WORK, exist_ok=True)
    m7 = Mosaic(7, *span(7, C.AOI_LL)); m6 = Mosaic(6, *span(6, CORE_LL)); m5 = Mosaic(5, *span(5, CORE_LL)); m4 = Mosaic(4, 0, 0, 15, 15)
    log("L7 posts", m7.w, "x", m7.h, "tiles", (m7.x0, m7.y0, m7.x1, m7.y1))
    a7 = m7.warp(core, Resampling.cubic)
    c7 = m7.warp(cop, Resampling.cubic)
    sea = np.isnan(a7)
    log("GEDTM gaps in the detail region %.1f %%, of those land in COP-DEM %.3f %%" % (sea.mean() * 100, (sea & (c7 > 0.5)).mean() * 100))
    a7 = np.where(sea, np.nan_to_num(c7, nan=0.0), a7)
    np.save(os.path.join(C.WORK, "dem7_raw.npy"), a7.astype("f4")); np.save(os.path.join(C.WORK, "cop7.npy"), c7.astype("f4"))
    np.save(os.path.join(C.WORK, "sea7_gedtm.npy"), sea)
    a6 = with_region(m6, m6.warp(core, Resampling.average), core, region, Resampling.bilinear)
    np.save(os.path.join(C.WORK, "dem5_raw.npy"), np.nan_to_num(m5.warp(region, Resampling.bilinear), nan=0.0).astype("f4"))
    a4 = np.nan_to_num(m4.warp(region, Resampling.average), nan=0.0)
    np.save(os.path.join(C.WORK, "dem6_raw.npy"), a6.astype("f4")); np.save(os.path.join(C.WORK, "dem4_raw.npy"), a4.astype("f4"))
    log("raw mosaics done; L7 range %.1f..%.1f m" % (a7.min(), a7.max()))


def finish():
    """Cut the final pyramid from the water-levelled L7 mosaic (dem7.npy)."""
    m7 = Mosaic(7, *span(7, C.AOI_LL)); m6 = Mosaic(6, *span(6, CORE_LL)); m5 = Mosaic(5, *span(5, CORE_LL)); m4 = Mosaic(4, 0, 0, 15, 15)
    load = lambda n: np.load(os.path.join(C.WORK, n))
    p7 = os.path.join(C.WORK, "dem7.npy")
    a7 = load("dem7.npy") if os.path.exists(p7) else load("dem7_raw.npy")
    import airfields; log("airfields levelled, largest change %.1f m" % airfields.lay(a7, m7))
    import own; log("ground measured in photographs, largest change %.1f m" % own.lay(a7, m7))
    a6 = coarser(a7, m7, m6, load("dem6_raw.npy"))
    a5 = coarser(a6, m6, m5, load("dem5_raw.npy"))
    a4 = coarser(a5, m5, m4, load("dem4_raw.npy"))
    levels = [(m7, a7), (m6, a6), (m5, a5), (m4, a4)]
    pm, pa = m4, a4
    for L in (3, 2, 1, 0):
        m = Mosaic(L, 0, 0, (1 << L) - 1, (1 << L) - 1)
        a = coarser(pa, pm, m, np.zeros((m.h, m.w), "f4")); levels.append((m, a)); pm, pa = m, a
    # The outermost border column falls outside its parent mosaic; repeat the edge there.
    for m, a in levels[3:]:
        a[0], a[-1] = a[1], a[-2]; a[:, 0], a[:, -1] = a[:, 1], a[:, -2]
    np.save(os.path.join(C.WORK, "dem_final7.npy"), a7.astype("f4"))
    svf7 = sky_view(a7[1:-1, 1:-1], 20.0, 2)
    log("sky view factor: min %.2f mean %.3f" % (svf7.min(), svf7.mean()))
    def cut(m, a, svf, st):
        n = 0
        for ix, iy in m.tiles():
            t = m.tile(a, ix, iy)
            if m.level >= 5 and not t.any():
                continue                                          # open sea: the parent tile is already exact
            T.put("HGT", m.level, ix, iy, T.height_section(t, 0.05 if m.level >= 4 else 0.1))
            x, y = (ix - m.x0) * 256 // st, (iy - m.y0) * 256 // st
            s = svf[y:y + 256 // st + 1, x:x + 256 // st + 1]
            k = max(1, (s.shape[0] - 1) // 64)
            T.put("SVF", m.level, ix, iy, T.zbytes(np.rint(np.clip(s[::k, ::k], 0, 1) * 255)))
            n += 1
        return m.level, n
    with cf.ThreadPoolExecutor(8) as ex:
        fs = []
        for m, a in levels:
            s = svf7 if m.level == 7 else sky_view(a[1:-1, 1:-1], m.res, 2)
            fs.append(ex.submit(cut, m, a, s, 2))
        for f in cf.as_completed(fs):
            log("level %d: %d tiles" % f.result())


if __name__ == "__main__":
    {"build": build, "finish": finish}[sys.argv[1]]()
