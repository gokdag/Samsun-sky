"""Compare the world that ships in public/data with independent references.

Nothing here feeds back into the world. Results go to docs/validation.json and are quoted in
docs/GEO_ACCURACY.md; tests/geo reads the same file and fails when an accuracy target is missed.
"""
import glob, json, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import rasterio
import shapely
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling
from scipy import ndimage as ndi
import config as C, grid as G, hydro, imagery as I, tiles as T

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:4.0f}s]", *a, flush=True)
OUT = {}


def stats(d):
    d = np.asarray(d, "f8"); d = d[np.isfinite(d)]
    return dict(n=int(d.size), mean=round(float(d.mean()), 2), median=round(float(np.median(d)), 2), std=round(float(d.std()), 2), mae=round(float(np.abs(d).mean()), 2), p90_abs=round(float(np.percentile(np.abs(d), 90)), 2))


def shipped():
    """Heights (20 m posts) and water coverage (20 m) as the app loads them."""
    n = (I.Y1 - I.Y0 + 1) * 256, (I.X1 - I.X0 + 1) * 256
    hgt = np.full((n[0] + 1, n[1] + 1), np.nan, "f4"); wat = np.full(n, np.nan, "f4")
    for p in glob.glob(os.path.join(C.OUT, "t", "7", "*.skt")):
        x, y = map(int, os.path.basename(p)[:-4].split("_")); s = T.read(p); r, c = (y - I.Y0) * 256, (x - I.X0) * 256
        if "HGT" in s:
            hgt[r:r + 257, c:c + 257] = T.decode_height(s["HGT"])[1:258, 1:258]
        if "MSK" in s:
            import zlib
            m = np.frombuffer(zlib.decompress(s["MSK"][0]), "u1").reshape(512, 512).astype("f4") / 255
            wat[r:r + 256, c:c + 256] = (m[0::2, 0::2] + m[1::2, 0::2] + m[0::2, 1::2] + m[1::2, 1::2]) / 4
    return hgt, wat


def main():
    hgt, wat = shipped()
    log("shipped terrain", hgt.shape, "coverage", round(float(np.isfinite(hgt).mean()), 3))
    d = hydro.osm(); prov = hydro.province(d)
    filled = np.nan_to_num(hgt, nan=-999)
    sample = lambda e, n, a=filled: ndi.map_coordinates(a, [(I.NORTH - np.asarray(n)) / 20, (np.asarray(e) - I.WEST) / 20], order=1, mode="nearest")
    T20 = from_origin(I.WEST, I.NORTH, 20, 20); shape = wat.shape
    inside = rasterize([(prov, 1)], shape, transform=T20, dtype="u1").astype(bool)

    # --- 1 peaks ------------------------------------------------------------------------------------------
    rows = []
    for _, t, (lo, la) in d["points"]:
        if t.get("natural") != "peak" or not t.get("ele"):
            continue
        h = hydro.num(t["ele"]); e, n = G.to_tm.transform(lo, la)
        if h is None or not prov.contains(shapely.Point(e, n)):
            continue
        g = np.arange(-160, 161, 20.0); xx, yy = np.meshgrid(e + g, n + g); r = np.hypot(xx - e, yy - n) <= 160
        rows.append((t.get("name") or "", h, float(sample([e], [n])[0]), float(sample(xx[r], yy[r]).max())))
    a = np.array([r[1:] for r in rows])
    OUT["peaks"] = dict(source="OpenStreetMap natural=peak with ele, inside the province", at_position=stats(a[:, 1] - a[:, 0]), highest_within_160m=stats(a[:, 2] - a[:, 0]),
                        named=[dict(name=r[0], mapped=r[1], world=round(r[3], 1)) for r in sorted(rows, key=lambda r: -r[1]) if r[0]][:14])
    log("peaks", OUT["peaks"]["highest_within_160m"])

    # --- 2 random points against two other elevation models ---------------------------------------------------
    rng = np.random.default_rng(7); lake_ = np.asarray(np.load(os.path.join(C.WORK, "waterkind10.npy"), mmap_mode="r"))[::2, ::2][:shape[0], :shape[1]] == 2
    iy, ix = np.nonzero(inside & (wat < 0.02) & ~ndi.binary_dilation(lake_, iterations=11));   # lake shores use Copernicus heights themselves
    k = rng.choice(len(iy), 60000, replace=False)
    e, n = I.WEST + (ix[k] + rng.random(len(k))) * 20, I.NORTH - (iy[k] + rng.random(len(k))) * 20
    h = sample(e, n); lon, lat = G.to_ll.transform(e, n)
    gy, gx = np.gradient(filled, 20); slope = np.degrees(np.arctan(np.hypot(sample(e, n, gx), sample(e, n, gy))))
    wc = np.zeros(len(e), "u1")
    for p in G.cache("landcover", "worldcover_*.tif"):
        with rasterio.open(p) as s:
            b = s.bounds; m = (lon > b.left) & (lon < b.right) & (lat > b.bottom) & (lat < b.top)
            if m.any():
                w = rasterio.windows.from_bounds(lon[m].min(), lat[m].min(), lon[m].max(), lat[m].max(), s.transform).round_offsets().round_lengths()
                q = s.read(1, window=w); tr = s.window_transform(w); c_ = np.clip(((lon[m] - tr.c) / tr.a).astype(int), 0, q.shape[1] - 1); r_ = np.clip(((lat[m] - tr.f) / tr.e).astype(int), 0, q.shape[0] - 1); wc[m] = q[r_, c_]
    open_ = np.isin(wc, (30, 40, 60)); flat = slope < 5
    # SRTM (Terrarium tiles, zoom 11)
    z = 11; X = (lon + 180) / 360 * 2 ** z * 256; Y = (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * 2 ** z * 256
    tx0, ty0 = int(X.min() // 256), int(Y.min() // 256); tx1, ty1 = int(X.max() // 256), int(Y.max() // 256)
    M = np.full(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.nan, "f4")
    for p in glob.glob(os.path.join(C.CACHE, "validation", "terrarium", "**", "*.png"), recursive=True):
        nums = [int(v) for v in os.path.splitext(os.path.relpath(p, os.path.join(C.CACHE, "validation", "terrarium")))[0].replace("_", "/").split("/") if v.isdigit()]
        tx, ty = nums[-2:]
        if tx0 <= tx <= tx1 and ty0 <= ty <= ty1:
            v = np.asarray(Image.open(p).convert("RGB")).astype("f4"); M[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = v[..., 0] * 256 + v[..., 1] + v[..., 2] / 256 - 32768
    srtm = ndi.map_coordinates(M, [Y - ty0 * 256 - 0.5, X - tx0 * 256 - 0.5], order=1, mode="nearest")
    cop = np.full(len(e), np.nan, "f4")
    for p in G.cache("dem", "*op*.tif"):
        with rasterio.open(p) as s:
            b = s.bounds; m = (lon >= b.left) & (lon < b.right) & (lat > b.bottom) & (lat <= b.top)
            if m.any():
                q = s.read(1); cop[m] = ndi.map_coordinates(q, [(lat[m] - b.top) / s.transform.e - 0.5, (lon[m] - b.left) / s.transform.a - 0.5], order=1, mode="nearest")
    for name, ref in (("srtm", srtm), ("copernicus_glo30", cop)):
        q = h - ref
        OUT[name] = dict(all=stats(q), open_flat=stats(q[open_ & flat]), open_slopes=stats(q[open_ & ~flat]), forest=stats(q[wc == 10]))
        log(name, OUT[name])

    # --- 3 water against the JRC record 1984-2021 --------------------------------------------------------------
    occ = G.warp(os.path.join(C.CACHE, "validation", "gsw_occurrence.tif"), I.WEST, I.NORTH, 20.0, shape[1], shape[0], Resampling.bilinear, dtype="f4", fill=np.nan, src_nodata=255)
    ok = np.isfinite(occ) & np.isfinite(wat); near = ndi.binary_dilation(inside, iterations=100) & ok
    perm, never, mine = occ >= 80, occ < 1, wat > 0.5
    inland = ndi.binary_erosion(inside, iterations=10) & ok
    f = lambda p, q: round(float((p & q).sum() / max(1, p.sum())), 4)
    OUT["water"] = dict(source="JRC Global Surface Water, occurrence 1984-2021", permanent_water_reproduced=f(near & perm, mine), never_water_kept_dry=f(near & never, ~mine),
                        inland_permanent_water_reproduced=f(inland & perm, mine), our_inland_water_ever_seen_wet=f(inland & mine, occ >= 5), inland_water_km2=round(float((inland & mine).sum() * 4e-4), 1), jrc_inland_permanent_km2=round(float((inland & perm).sum() * 4e-4), 1))
    # image registration: which shift of our water mask agrees best with the record?
    A, B = np.where(near, np.nan_to_num(wat), 0), np.where(near, np.nan_to_num(occ) / 100, 0); best = None
    edge = ndi.binary_dilation(mine, iterations=4) & ndi.binary_dilation(~mine & ok, iterations=4) & near; yy, xx = np.nonzero(edge); s_ = rng.choice(len(yy), min(len(yy), 60000), replace=False); yy, xx = yy[s_], xx[s_]
    grid_ = np.arange(-50, 51, 5.0); score = np.zeros((len(grid_), len(grid_)))
    for i, dy in enumerate(grid_):
        for j, dx in enumerate(grid_):
            score[i, j] = -np.mean(np.abs(ndi.map_coordinates(A, [yy + dy / 20, xx + dx / 20], order=1) - B[yy, xx]))
    i, j = np.unravel_index(score.argmax(), score.shape)
    OUT["registration"] = dict(note="shift of the satellite water mask that best matches the JRC record", east_m=float(-grid_[j]), south_m=float(-grid_[i]), step_m=5)
    log("water", OUT["water"], OUT["registration"])

    # --- 4 coastline -----------------------------------------------------------------------------------------------
    kind = np.load(os.path.join(C.WORK, "waterkind10.npy"), mmap_mode="r"); sea = np.asarray(kind) == 1
    rim = sea ^ ndi.binary_erosion(sea, border_value=1); dist = ndi.distance_transform_edt(~rim).astype("f4") * 10
    pts = []
    zone = prov.buffer(400)
    for _, t, g in d["lines"]:
        if t.get("natural") == "coastline":
            q = g.intersection(zone)
            for part in getattr(q, "geoms", [q]):
                if part.length > 50:
                    pts += [p.coords[0] for p in shapely.line_interpolate_point(part, np.arange(0, part.length, 50))]
    p = np.array(pts); dd = ndi.map_coordinates(dist, [(I.NORTH - p[:, 1]) / 10 - 0.5, (p[:, 0] - I.WEST) / 10 - 0.5], order=1)
    jr = occ >= 50; jsea, _ = ndi.label(np.nan_to_num(occ, nan=0) >= 50); big = np.bincount(jsea[jsea > 0]).argmax(); jr = jsea == big
    jrim = jr ^ ndi.binary_erosion(jr, border_value=1); jy, jx = np.nonzero(jrim & ndi.binary_dilation(inside, iterations=15)); dj = ndi.map_coordinates(dist, [jy * 2 + 0.5, jx * 2 + 0.5], order=1)
    q = lambda v: dict(n=int(len(v)), median_m=round(float(np.median(v)), 1), p75_m=round(float(np.percentile(v, 75)), 1), p90_m=round(float(np.percentile(v, 90)), 1))
    OUT["coastline"] = dict(length_km=round(len(p) * 0.05, 1), to_openstreetmap=q(dd), to_jrc_1984_2021=q(dj))
    log("coastline", OUT["coastline"])

    # --- 5 rivers -----------------------------------------------------------------------------------------------------
    OUT["rivers"] = {}
    for name in ("Kızılırmak", "Yeşilırmak"):
        line = shapely.line_merge(shapely.unary_union([g for _, t, g in d["lines"] if t.get("waterway") == "river" and t.get("name") == name]).intersection(prov))
        parts = sorted(getattr(line, "geoms", [line]), key=lambda g: -g.length); g = parts[0]
        s = np.arange(0, g.length, 100); c = np.array([v.coords[0] for v in shapely.line_interpolate_point(g, s)])
        near_w = ndi.map_coordinates(ndi.maximum_filter(np.nan_to_num(wat), 5), [(I.NORTH - c[:, 1]) / 20 - 0.5, (c[:, 0] - I.WEST) / 20 - 0.5], order=0) > 0.3
        y = sample(c[:, 0], c[:, 1])
        flip = y[:50].mean() < y[-50:].mean()
        if flip:
            y = y[::-1]
        # judged on the water only: the mapped centreline also crosses dams, weirs and dry bars
        on = ndi.map_coordinates(np.nan_to_num(wat), [(I.NORTH - c[:, 1]) / 20 - 0.5, (c[:, 0] - I.WEST) / 20 - 0.5], order=1) > 0.9
        if flip:
            on = on[::-1]
        y = y[on]; low = np.minimum.accumulate(y)
        OUT["rivers"][name] = dict(mapped_km_in_province=round(float(line.length / 1000), 1), longest_piece_km=round(g.length / 1000, 1), centreline_within_50m_of_satellite_water=round(float(near_w.mean()), 3), start_m=round(float(y[:20].mean()), 1), end_m=round(float(y[-20:].mean()), 1), largest_rise_along_flow_m=round(float((y - low).max()), 1), p95_rise_m=round(float(np.percentile(y - low, 95)), 2), points_on_water=round(float(on.mean()), 3))
    log("rivers", OUT["rivers"])

    # --- 6 reservoirs and lakes ---------------------------------------------------------------------------------------
    # levels and fill as reported by DSİ on 24 February 2018 (Türkiye Gazetesi); the world shows 28 July 2026, so only calm reservoirs can agree
    ref = [("Hasan Uğurlu", 36.417, 40.862, 166.37, 57.4), ("Suat Uğurlu", 36.636, 41.007, 59.55, 89.9), ("Derbent", 35.816, 41.413, 56.49, 92.2),
           ("Altınkaya", 35.523, 41.290, 176.55, 74.6), ("Çakmak", 36.612, 41.107, 118.0, 87.2), ("Vezirköprü", 35.587, 41.0465, 569.5, 70.4)]
    lakes = [(g, t) for _, t, g in d["areas"] if hydro.water_kind(t) in ("reservoir", "lake") and g.area > 1e6]
    OUT["reservoirs"] = []
    for name, lo, la, v, fill in ref:
        g, t = min(lakes, key=lambda q: q[0].distance(shapely.Point(*G.to_tm.transform(lo, la)))); post = lambda g_: rasterize([(g_, 1)], shape, transform=T20, dtype="u1").astype(bool)
        z_ = hgt[:-1, :-1][post(g.buffer(-40)) & (wat > 0.99)]
        OUT["reservoirs"].append(dict(name=name, osm_name=t.get("name"), posts=int(len(z_)), world=round(float(np.median(z_)), 1), spread_p5_p95=round(float(np.percentile(z_, 95) - np.percentile(z_, 5)), 2),
                                      water_km2_2026=round(float(np.nansum(wat[post(g.buffer(150))]) * 4e-4), 1), reported_2018_02_24=dict(level=v, fill_percent=fill)))
    # every lake has to fit its banks: the source terrain 20-40 m outside must not lie below the water, nor far above it
    raw = np.load(os.path.join(C.WORK, "dem7_raw.npy"))[1:-1, 1:-1][:shape[0], :shape[1]]
    corner = lambda a: (lambda p: np.maximum.reduce([p[1:-1:2, 1:-1:2], p[0:-2:2, 1:-1:2], p[1:-1:2, 0:-2:2], p[0:-2:2, 0:-2:2]]))(np.pad(a, 1, mode="edge"))[:shape[0], :shape[1]]
    lab, _ = ndi.label(np.asarray(kind) == 2, structure=np.ones((3, 3))); L, wet_ = corner(lab), corner(np.asarray(kind)) > 0; L[~inside] = 0; gaps = []
    for i, sl in enumerate(ndi.find_objects(L), 1):
        if sl is None: continue
        q = tuple(slice(max(0, v.start - 4), v.stop + 4) for v in sl); m = L[q] == i
        bank = ndi.binary_dilation(m, iterations=2) & ~ndi.binary_dilation(m) & ~wet_[q]
        if m.sum() < 25 or bank.sum() < 10: continue
        rr, cc = np.nonzero(m); lo, la = G.to_ll.transform(I.WEST + (cc.mean() + q[1].start) * 20, I.NORTH - (rr.mean() + q[0].start) * 20)
        gaps.append((float(np.median(raw[q][bank])) - float(np.median(hgt[:-1, :-1][q][m])), int(m.sum()), lo, la))
    k = np.array(gaps); w = np.repeat(k[:, 0], k[:, 1].astype(int))
    OUT["lake_banks"] = dict(note="height of the source terrain 20-40 m outside every lake above 1 ha, relative to the lake", lakes=len(k), median_m=round(float(np.median(k[:, 0])), 1), p90_m=round(float(np.percentile(k[:, 0], 90)), 1), by_area_median_m=round(float(np.median(w)), 1),
                             water_above_banks_by_more_than_2m=int((k[:, 0] < -2).sum()), largest=[dict(gap_m=round(a, 1), ha=round(b * 0.04), lat=round(la, 4), lon=round(lo, 4)) for a, b, lo, la in sorted(gaps, key=lambda v: -abs(v[0]))[:5]])
    log("lake banks", OUT["lake_banks"])
    # --- 7 delta lakes: mapped outline against the water seen on the image date ----------------------------------------
    OUT["delta_lakes"] = []
    for name, lo, la in (("Balık Gölü", 36.0845, 41.5815), ("Cernek Gölü", 36.0703, 41.643), ("Karaboğaz Gölü", 35.784, 41.661), ("Uzungöl", 36.1012, 41.578), ("unnamed north-eastern lagoon", 36.0206, 41.7053), ("Simenit Gölü", 36.927, 41.301)):
        g, t = min(((g, t) for _, t, g in d["areas"] if hydro.water_kind(t) == "lake" and g.area > 3e5), key=lambda q: q[0].distance(shapely.Point(*G.to_tm.transform(lo, la))))
        m = rasterize([(g, 1)], shape, transform=T20, dtype="u1").astype(bool)
        OUT["delta_lakes"].append(dict(name=name, osm_name=t.get("name"), mapped_ha=round(g.area / 1e4), water_ha=round(float(np.nansum(wat[m])) * 0.04), surface_m=round(float(np.median(hgt[:-1, :-1][m & (wat > 0.9)])), 2)))
    log(OUT["delta_lakes"])
    OUT["province"] = dict(area_km2=round(prov.area / 1e6, 1), detailed_terrain_coverage=f(inside, np.isfinite(hgt[:-1, :-1])), satellite_colour_coverage=f(inside, np.isfinite(wat)))
    log(OUT["reservoirs"], OUT["province"])
    os.makedirs(os.path.join(C.ROOT, "docs"), exist_ok=True)
    json.dump(OUT, open(os.path.join(C.ROOT, "docs", "validation.json"), "w", encoding="utf8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
