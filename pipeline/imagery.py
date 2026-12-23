"""Sentinel-2 surface reflectance mosaic.

  mosaic   warp the single-day acquisition to 10 m in EPSG:5256
  finish   topographic normalisation, MTF compensation, water colour, tile pyramid
"""
import concurrent.futures as cf, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, dem as D, grid as G, tiles as T
import numpy as np
import rasterio
from rasterio.warp import Resampling, transform_bounds
from scipy import ndimage as ndi

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
BANDS = ("red", "green", "blue", "nir")
X0, Y0, X1, Y1 = 44, 51, 83, 74                                     # L7 tile range (dem.span)
W, H = (X1 - X0 + 1) * 512, (Y1 - Y0 + 1) * 512
WEST, NORTH = C.tile_bounds(7, X0, Y0)[0], C.tile_bounds(7, X0, Y0)[3]


def layer(day, band):
    return os.path.join(C.WORK, f"s2_{day}_{band}.npy")


def mosaic_band(day, band):
    """Feathered mosaic. Neighbouring granules can come from different passes, so haze and sun glint differ.

    Land and water are matched separately over the pixels both granules share: land by a line y = kx + o,
    water by an offset (glint is additive). Near-infrared brightness blends the two at the shoreline."""
    order = ["36TYL", "36TYM", "36TXL", "36TXM", "37TCF", "37TCG"]
    src = lambda g, b: os.path.join(C.CACHE, "s2", f"{day}_{g}_{b}.tif")
    if band == "scl":
        acc = G.warp([src(g, band) for g in order if os.path.exists(src(g, band))], WEST, NORTH, 10.0, W, H, Resampling.nearest, dtype="u1", fill=0, src_nodata=0, threads=4)
        np.save(layer(day, band), acc)
        return band, float((acc > 0).mean())
    acc, land = np.zeros((H, W), "u2"), np.zeros((H // 8, W // 8), bool)
    for n, g in enumerate(q for q in order if os.path.exists(src(q, band))):
        with rasterio.open(src(g, band)) as s:
            w, so, e, no = transform_bounds(s.crs, C.CRS, *s.bounds, densify_pts=41)
        j0, j1 = max(0, int((w - WEST) // 80)), min(W // 8, int((e - WEST) // 80) + 1); i0, i1 = max(0, int((NORTH - no) // 80)), min(H // 8, int((NORTH - so) // 80) + 1)
        S8 = (slice(i0, i1), slice(j0, j1)); S = (slice(i0 * 8, i1 * 8), slice(j0 * 8, j1 * 8)); hh, ww = i1 - i0, j1 - j0
        at = lambda b, res, k, how, dt: G.warp(src(g, b), WEST + j0 * 80, NORTH - i0 * 80, res, ww * k, hh * k, how, dtype=dt, fill=0, src_nodata=0, threads=4)
        a = at(band, 10.0, 8, Resampling.cubic, "u2"); lo = lambda b: at(b, 80.0, 1, Resampling.average, "f4")
        n8, g8 = lo("nir"), lo("green")
        mine = (n8 > g8 * 1.15) & (n8 > 900); wet = (n8 < 700) & (n8 < g8 * 1.1) & (g8 > 0)
        cur = acc[S]
        if n:
            both = (cur > 0) & (a > 0); b8 = both[4::8, 4::8]
            x, y = lo(band).astype("f8"), ndi.uniform_filter(cur[::2, ::2].astype("f4"), 4)[2::4, 2::4].astype("f8")
            sl, sw = b8 & land[S8] & mine, b8 & wet; k, o, ow = 1.0, 0.0, None
            if sw.sum() > 400:
                ow = float(np.median((y - x)[sw]))
            if sl.sum() > 400:
                X, Y = x[sl], y[sl]; keep = np.ones(len(X), bool)
                for _ in range(4):                                 # reject changed fields and thin cloud
                    k, o = np.polyfit(X[keep], Y[keep], 1); r = Y - (k * X + o); keep = np.abs(r) < 2.5 * np.std(r[keep])
                print(f"   {band} {g}: land y = {k:.3f} x {o:+.0f} (n={keep.sum()}, rms {np.std(r[keep]):.0f}), water {ow if ow is None else round(ow):} (n={sw.sum()})", flush=True)
                assert 0.7 < k < 1.3 and abs(o) < 400, "implausible radiometric match"
            elif ow is not None:
                o = ow
            ow = (k - 1) * 300 + o if ow is None else ow
            t = np.clip((1000 - at("nir", 10.0, 8, Resampling.bilinear, "f4")) / 600, 0, 1)
            a = np.where(a > 0, np.clip((a + np.float32(ow)) * t + (a * np.float32(k) + np.float32(o)) * (1 - t), 1, 65535), 0).astype("u2")
            d = ndi.distance_transform_edt(np.pad(cur[::8, ::8] > 0, 1))[1:-1, 1:-1].astype("f4") * 80
            f = np.clip(ndi.zoom(d, 8, order=1)[:hh * 8, :ww * 8] / 4000, 0, 1)
            acc[S] = np.where(both, cur * f + a * (1 - f), np.where(cur > 0, cur, a)).astype("u2")
        else:
            acc[S] = a
        land[S8] |= mine
    np.save(layer(day, band), acc)
    return band, float((acc > 0).mean())


def mosaic(day=C.S2_DATES[0]):
    with cf.ProcessPoolExecutor(3) as ex:
        for f in cf.as_completed([ex.submit(mosaic_band, day, b) for b in (*BANDS, "scl")]):
            log(*f.result())


COLOR_SCALE = 0.5                     # stored value 1.0 = reflectance 0.5
CLEAR_SEA = np.array([0.0035, 0.0145, 0.0235], "f4")     # water-leaving reflectance of the open southern Black Sea in summer (typical value)
SUN_EL, SUN_AZ = np.radians(63.9), np.radians(142.6)     # scene centre, 2026-07-28 08:39 UTC


def to_srgb8(r):
    v = np.clip(r / COLOR_SCALE, 0, 1)
    return (np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055) * 255 + 0.5).astype("u1")


def box2(a):
    return (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) * 0.25


def _strip(args):
    """One 512-row strip of the final 10 m reflectance (uint16, 40000 = 1.0)."""
    day, row, glint, nmin = args
    pad = 8; y0, y1 = row * 512, row * 512 + 512; a0, a1 = max(0, y0 - pad), min(H, y1 + pad)
    mm = lambda n: np.load(os.path.join(C.WORK, n), mmap_mode="r")[a0:a1]
    kind = mm("waterkind10.npy"); sea = kind == 1
    out = np.lib.format.open_memmap(os.path.join(C.WORK, "color10.npy"), mode="r+")
    # the outermost pixels of a lake are half shore and would look like milk along the bank: take the colour of the open water next to them
    fresh = (kind == 2) | (kind == 3); pure = ndi.binary_erosion(fresh, iterations=2, border_value=1); rim = np.zeros(kind.shape, bool); inner = ()
    if pure.any():
        dist, inner = ndi.distance_transform_edt(~pure, return_indices=True); rim = fresh & ~pure & (dist < 6)
    for k, b in enumerate(("red", "green", "blue")):
        dn = mm(f"s2_{day}_{b}.npy"); r = dn.astype("f4") / 1e4
        # MTF compensation: restores contrast lost in the sensor, overshoot limited to the local range
        g = ndi.gaussian_filter(r, 0.85); lo, hi = ndi.minimum_filter(r, 3), ndi.maximum_filter(r, 3); span = (hi - lo) * 0.25
        r = np.maximum(np.clip(r + 0.85 * (r - g), lo - span, hi + span), 0.002)
        s4 = np.load(os.path.join(C.WORK, f"sea40_{b}.npy"), mmap_mode="r")
        yy = (np.arange(a0, a1) + 0.5) / 4 - 0.5; xx = (np.arange(W) + 0.5) / 4 - 0.5
        i0 = max(0, int(yy[0]) - 1); i1 = min(s4.shape[0], int(yy[-1]) + 3)
        part = np.asarray(s4[i0:i1]); yi = np.clip(yy - i0, 0, part.shape[0] - 1.001); xi = np.clip(xx, 0, part.shape[1] - 1.001)
        yb, xb = yi.astype(int), xi.astype(int); ty, tx = (yi - yb)[:, None].astype("f4"), (xi - xb)[None].astype("f4")
        q = (part[yb][:, xb] * (1 - tx) + part[yb][:, xb + 1] * tx) * (1 - ty) + (part[yb + 1][:, xb] * (1 - tx) + part[yb + 1][:, xb + 1] * tx) * ty
        lift = np.load(os.path.join(C.WORK, "lift_land.npy"), mmap_mode="r")[k]
        r = r + ndi.map_coordinates(lift, np.meshgrid((np.arange(a0, a1) + 0.5) / 500 - 0.5, (np.arange(0, W, 16) + 8) / 500 - 0.5, indexing="ij"), order=1, mode="nearest").repeat(16, 1).astype("f4")
        r = np.where(sea, q, np.where(dn == 0, 0, r))
        if rim.any(): r[rim] = r[inner[0][rim], inner[1][rim]]
        out[y0:y1, :, k] = np.clip(r[y0 - a0:y0 - a0 + 512] * 40000 + 0.5, 0, 65535).astype("u2")
    return row


def forest_lift(bands, nir):
    """Undo haze over-correction. Dense forest looks alike across the region, so where its visible reflectance
    drops below the lower quartile of all 5 km cells, the missing part is added back as a smooth field."""
    wc = G.warp(G.cache("landcover", "worldcover_*.tif"), WEST, NORTH, 40.0, W // 4, H // 4, Resampling.nearest, dtype="u1", fill=0, src_nodata=0)
    tree = (wc == 10) & ((nir - bands["red"]) / (nir + bands["red"] + 1e-4) > 0.7) & (nir > 0.2) & (nir < 0.42)
    n = 125; hh, ww = -(-H // 4 // n), -(-W // 4 // n); out = np.zeros((3, hh, ww), "f4")
    for k, b in enumerate(("red", "green", "blue")):
        med = np.full((hh, ww), np.nan)
        for i in range(hh):
            for j in range(ww):
                c = (slice(i * n, i * n + n), slice(j * n, j * n + n)); t = tree[c]
                if t.sum() > 400:
                    med[i, j] = np.median(bands[b][c][t])
        floor = np.nanpercentile(med, 25); add = np.maximum(floor - med, 0)
        near = ndi.distance_transform_edt(np.isnan(add), return_distances=False, return_indices=True)
        out[k] = ndi.gaussian_filter(add[tuple(near)], 0.8)
        log(f"{b}: forest floor {floor:.4f}, largest lift {out[k].max():.4f}, cells lifted {(add > 0.001).sum()} of {np.isfinite(med).sum()}")
    np.save(os.path.join(C.WORK, "lift_land.npy"), out)


def finish(day=C.S2_DATES[0]):
    """Sea colour plus sharpened land. ESA's L2A processor already normalises terrain illumination; we verify that."""
    q = (slice(1, None, 4), slice(1, None, 4))                              # 40 m working grid
    rd = lambda n: np.load(os.path.join(C.WORK, n), mmap_mode="r")[q]
    kind = np.asarray(rd("waterkind10.npy")); nir = rd(f"s2_{day}_nir.npy").astype("f4") / 1e4; red = rd(f"s2_{day}_red.npy").astype("f4") / 1e4
    scl = np.asarray(rd(f"s2_{day}_scl.npy")); valid = nir > 0
    cloud = ndi.binary_dilation(np.isin(scl, (8, 9, 10)), iterations=2); sea = kind == 1
    dem = ndi.gaussian_filter(np.load(os.path.join(C.WORK, "dem_final7.npy"), mmap_mode="r")[1:-1, 1:-1][::2, ::2][:H // 4, :W // 4], 0.6)
    gy, gx = np.gradient(dem, 40)
    ci = (-gx * np.sin(SUN_AZ) * np.cos(SUN_EL) + gy * np.cos(SUN_AZ) * np.cos(SUN_EL) + np.sin(SUN_EL)) / np.sqrt(1 + gx * gx + gy * gy)
    veg = (np.hypot(gx, gy) > 0.15) & ((nir - red) / (nir + red + 1e-4) > 0.55) & (kind == 0) & ~cloud
    deep = sea & valid & ~cloud & ~ndi.binary_dilation(~sea, iterations=15)
    # Sun glint and residual haze lift every band by nearly the same amount and jump between detector strips.
    # The difference green - NIR cancels both and still carries the sediment plumes, so it drives the sea colour.
    ok = sea & valid & ~cloud & ~ndi.binary_dilation(kind == 0, iterations=1)
    bands = {b: rd(f"s2_{day}_{b}.npy").astype("f4") / 1e4 for b in ("red", "green", "blue")}
    idx = bands["green"] - nir; clear = float(np.median(idx[deep][::7]))
    w = np.where(ok, np.clip(idx, clear - 0.01, 0.12), 0); g = lambda sig: (ndi.gaussian_filter(w, sig), ndi.gaussian_filter(ok.astype("f4"), sig))
    num, den = g(2.5); n2, d2 = g(40)
    far = np.where(d2 > 0.02, n2 / np.maximum(d2, 1e-3), clear); t = np.where(den > 0.15, num / np.maximum(den, 1e-3), far)
    edge = np.quantile(t[ok][::11], np.r_[0.02, np.linspace(0.1, 0.9, 9), 0.95, 0.98, 0.995]); mid = np.digitize(t[ok][::3], edge)
    for k, b in enumerate(("red", "green", "blue")):
        ill = np.corrcoef(ci[veg], bands[b][veg])[0, 1]
        rel = (bands[b] - nir)[ok][::3]; f = np.array([np.median(rel[mid == i]) for i in range(1, len(edge))]); c = 0.5 * (edge[1:] + edge[:-1])
        f = np.maximum.accumulate(f)
        s4 = np.maximum(CLEAR_SEA[k] + np.interp(t, c, f) - np.interp(clear, c, f), CLEAR_SEA[k] * 0.7)
        np.save(os.path.join(C.WORK, f"sea40_{b}.npy"), s4.astype("f4"))
        log(f"{b}: residual terrain illumination r={ill:+.2f} (|r|<0.2: none left to remove), sea median {np.median(s4[sea]):.4f}, plume p99 {np.percentile(s4[ok], 99):.4f}")
        assert ill < 0.25, "terrain illumination is still present in the imagery"
    forest_lift(bands, nir)
    np.lib.format.open_memmap(os.path.join(C.WORK, "color10.npy"), mode="w+", dtype="u2", shape=(H, W, 3)).flush()
    with cf.ProcessPoolExecutor(6) as ex:
        list(ex.map(_strip, [(day, r, 0, 0) for r in range(H // 512)]))
    log("10 m reflectance ready")


def _put_rgb(L, x, y, rgb, cov):
    T.put("COL", L, x, y, T.webp(to_srgb8(rgb), 84, COLOR_SCALE)); T.put("MSK", L, x, y, T.zbytes(np.rint(cov * 255)))


def _cut7(xy):
    ix, iy = xy; i, j = (iy - Y0) * 512, (ix - X0) * 512
    c = np.load(os.path.join(C.WORK, "color10.npy"), mmap_mode="r")[i:i + 512, j:j + 512].astype("f4") / 40000
    w = np.load(os.path.join(C.WORK, "water10.npy"), mmap_mode="r")[i:i + 512, j:j + 512].astype("f4") / 255
    _put_rgb(7, ix, iy, np.where(c.sum(-1, keepdims=True) > 0, c, 0.03), w)


def _half_strip(row):
    """1024 fine rows -> 512 rows at 20 m: colour (u2), water (u1), validity (bool)."""
    c = np.load(os.path.join(C.WORK, "color10.npy"), mmap_mode="r")[row * 1024:row * 1024 + 1024].astype("f4")
    w = np.load(os.path.join(C.WORK, "water10.npy"), mmap_mode="r")[row * 1024:row * 1024 + 1024].astype("f4")
    v = (c.sum(-1) > 0).astype("f4"); n = box2(v)
    return row, np.stack([box2(c[..., k]) for k in range(3)], -1) / np.maximum(n, 0.25)[..., None] / 40000, box2(w) / 255, n > 0.9


def pyramid():
    import hydro, shapely
    prov = hydro.province().buffer(C.PROVINCE_BUFFER_M + 2000); shapely.prepare(prov)
    f6 = np.zeros((H // 2, W // 2, 3), "f4"); w6 = np.zeros((H // 2, W // 2), "f4"); v6 = np.zeros((H // 2, W // 2), bool)
    with cf.ProcessPoolExecutor(6) as ex:
        for r, c, w, v in ex.map(_half_strip, range(H // 1024)):
            f6[r * 512:r * 512 + 512], w6[r * 512:r * 512 + 512], v6[r * 512:r * 512 + 512] = c, w, v
        land = ndi.binary_dilation(w6[::8, ::8] < 0.5, iterations=10)        # 160 m cells within 1.6 km of land
        want = [(ix, iy) for iy in range(Y0, Y1 + 1) for ix in range(X0, X1 + 1)
                if land[(iy - Y0) * 32:(iy - Y0) * 32 + 32, (ix - X0) * 32:(ix - X0) * 32 + 32].any() and prov.intersects(shapely.box(*C.tile_bounds(7, ix, iy)))]
        list(ex.map(_cut7, want, chunksize=8))
    log(f"level 7: {len(want)} colour tiles")
    half3 = lambda c, v: (np.stack([box2(np.where(v, c[..., k], 0)) for k in range(3)], -1) / np.maximum(box2(v.astype("f4")), 0.25)[..., None], box2(v.astype("f4")) > 0.9)
    f5, v5 = half3(f6, v6); w5 = box2(w6); f4, v4 = half3(f5, v5); w4 = box2(w5)

    # Beyond the scene: ESA WorldCover Sentinel-2 composite (2021), tone-matched to this scene over shared land.
    def region(L, x0, y0, x1, y1):
        res = C.tile_size(L) / 512; b = C.tile_bounds(L, x0, y0); w, h = (x1 - x0 + 1) * 512, (y1 - y0 + 1) * 512
        src = G.cache("landcover", "wcs2_*.tif")
        with cf.ThreadPoolExecutor(4) as ex:
            return np.stack(list(ex.map(lambda k: G.warp(src, b[0], b[3], res, w, h, Resampling.cubic, band=k, fill=0.0, src_nodata=0, threads=2), (1, 2, 3, 4))), -1) / 1e4
    m5 = (4, 2, 27, 27)
    with cf.ThreadPoolExecutor(2) as ex:
        a4, a5 = ex.map(lambda q: region(*q), [(4, 0, 0, 15, 15), (5, *m5)])
    log("regional composite", a4.shape, a5.shape)
    x4, y4 = int(round((WEST - C.E_MIN) / 80)), int(round((C.N_MAX - NORTH) / 80))
    wn = a4[y4:y4 + f4.shape[0], x4:x4 + f4.shape[1]]; ok = v4 & (w4 < 0.01) & (wn[..., 0] > 0); fit = []
    for k in range(3):
        x, y = wn[..., k][ok].astype("f8")[::5], f4[..., k][ok].astype("f8")[::5]
        g, o = np.polyfit(x, y, 1); fit.append((g, o))
    log("regional tone match", [(round(float(g), 2), round(float(o), 4)) for g, o in fit])
    dem4 = np.load(os.path.join(C.WORK, "dem4_raw.npy"))[1:-1, 1:-1]
    def tone(a, L, x0, y0):
        out = np.stack([np.clip(a[..., k] * fit[k][0] + fit[k][1], 0.004, 0.6) for k in range(3)], -1).astype("f4")
        ndwi = (a[..., 1] - a[..., 3]) / (a[..., 1] + a[..., 3] + 1e-4); seen = a[..., 0] > 0
        res = C.tile_size(L) / 512; b = C.tile_bounds(L, x0, y0)
        yy = (np.arange(out.shape[0]) + 0.5) * res + (C.N_MAX - b[3]); xx = (np.arange(out.shape[1]) + 0.5) * res + (b[0] - C.E_MIN)
        h = ndi.map_coordinates(dem4, np.meshgrid(yy / 160, xx / 160, indexing="ij"), order=1, mode="nearest")
        low = h < 0.5; wet = (low & ((ndwi > -0.05) | ~seen)) | ((ndwi > 0.12) & (a[..., 3] < 0.12) & seen)
        deep = CLEAR_SEA
        s = np.where((low & wet)[..., None], np.clip(np.maximum(out - 0.012, 0) * 0.15 + deep * 0.85, 0, 0.06), out); s[~seen] = deep
        return s, wet.astype("f4")
    def blend(L, x0, y0, c, w, fc, fw, fv):
        res = C.tile_size(L) / 512; b = C.tile_bounds(L, x0, y0); X, Y = int(round((WEST - b[0]) / res)), int(round((b[3] - NORTH) / res)); hh, ww = fw.shape
        k = np.clip(ndi.distance_transform_edt(np.pad(fv, 1))[1:-1, 1:-1] * res / 6000, 0, 1).astype("f4"); S = (slice(Y, Y + hh), slice(X, X + ww))
        c[S] = c[S] * (1 - k[..., None]) + fc * k[..., None]; w[S] = w[S] * (1 - k) + fw * k
    c4, q4 = tone(a4, 4, 0, 0); c5, q5 = tone(a5, 5, *m5[:2]); del a4, a5
    blend(4, 0, 0, c4, q4, f4, w4, v4); blend(5, *m5[:2], c5, q5, f5, w5, v5)
    # level 6 is offset by half a tile when the first L7 row is odd
    oy = 256 if Y0 % 2 else 0; assert X0 % 2 == 0
    def tiles_of(L, x0, y0, c, w, sel=None, shift=0):
        n = 0
        def one(q):
            x, y = q; i, j = y * 512 - shift, x * 512
            if i < 0 or i + 512 > c.shape[0]:
                return 0
            if sel is not None and not sel(i, j):
                return 0
            _put_rgb(L, x0 + x, y0 + y, c[i:i + 512, j:j + 512], w[i:i + 512, j:j + 512]); return 1
        with cf.ThreadPoolExecutor(9) as ex:
            n = sum(ex.map(one, [(x, y) for y in range((c.shape[0] + shift) // 512) for x in range(c.shape[1] // 512)]))
        log(f"level {L}: {n} colour tiles")
    sel6 = lambda i, j: v6[i:i + 512:16, j:j + 512:16].mean() > 0.995 and (w6[i:i + 512:8, j:j + 512:8] < 0.5).any()
    tiles_of(6, X0 // 2, Y0 // 2, f6, w6, sel6, oy)
    tiles_of(5, *m5[:2], c5, q5); tiles_of(4, 0, 0, c4, q4)
    p, q = c4, q4
    for L in (3, 2, 1, 0):
        p = np.stack([box2(p[..., k]) for k in range(3)], -1); q = box2(q); tiles_of(L, 0, 0, p, q)


if __name__ == "__main__":
    globals()[sys.argv[1]](*sys.argv[2:])
