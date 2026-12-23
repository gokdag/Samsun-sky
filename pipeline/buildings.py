"""Building footprints -> compact meshable records per L8 tile, plus footprints for the canopy mask.

Position and outline come from Overture (OpenStreetMap + Microsoft ML footprints).  Height is measured or
tagged for very few of them, so the rest is ESTIMATED from the DLR WSF 3D mean building height (90 m grid)
and the footprint size.  Roof colour is sampled from the 2026 Sentinel-2 image.
"""
import os, pickle, struct, sys, time, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, grid as G, hydro, imagery as I, own
import duckdb, numpy as np, rasterio, shapely
from detail import ROAD
from scipy import ndimage as ndi

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
L = 8


def sample(a, x, y, order=1):
    return ndi.map_coordinates(a, [y, x], order=order, mode="nearest")


def modelled():
    """Middle lines of the modelled roads where they leave the terrain, half their width, and how far they lie above it (below: negative)."""
    p, w, y = [], [], []
    for e in pickle.load(open(f"{C.WORK}/roads3d.pkl", "rb"))[0]:
        d = (e.h - e.g).astype("f8"); d = (d[1:] + d[:-1]) / 2; on = (d < -0.5) | (d > 0.35)
        if on.any() and not (e.tunnel or e.bridge):
            q = np.stack([e.p[:, 0] + C.ORIGIN_E, C.ORIGIN_N - e.p[:, 1]], 1); p.append(np.stack([q[:-1], q[1:]], 1)[on]); w.append(np.full(on.sum(), e.w / 2)); y.append(d[on])
    return shapely.linestrings(np.concatenate(p)), np.concatenate(w), np.concatenate(y)


def main():
    c = duckdb.connect()
    q = c.execute(f"SELECT wkb, height, num_floors, class, name, source FROM '{C.CACHE}/buildings/overture_buildings.parquet'").fetchall()
    q = [r for r in q if "baraj" not in (r[4] or "").lower()]             # dam bodies are mapped as buildings in places; the terrain already has them
    wkb, hgt, flo, cls, _, src = zip(*q)
    geo = shapely.from_wkb(np.array(wkb, dtype=object))
    hgt, flo = [np.array([np.nan if v is None else v for v in a], "f8") for a in (hgt, flo)]
    cls, src = np.array(cls, dtype=object), np.array(src, dtype=object)
    parts = shapely.get_type_id(geo) == 6
    geo[parts] = shapely.get_geometry(geo[parts], 0)
    geo = shapely.polygons(shapely.get_exterior_ring(geo))
    geo = shapely.transform(geo, lambda p: np.stack(G.to_tm.transform(p[:, 0], p[:, 1]), 1))
    cen = shapely.centroid(geo); cx, cy = shapely.get_x(cen), shapely.get_y(cen); area = shapely.area(geo)
    prov = hydro.province().buffer(2500); shapely.prepare(prov)
    keep = shapely.contains_xy(prov, cx, cy) & (area > 14) & (area < 80000)
    rnd = np.zeros((len(geo), 4)); rnd[keep] = np.random.default_rng(55).random((int(keep.sum()), 4))     # drawn before any house is left out, so that the others keep their looks
    keep &= ~own.replaced(cx - C.ORIGIN_E, C.ORIGIN_N - cy)
    # Photographs from above also show bridges, and the machine took some of them for buildings.
    deck = [g.buffer((ROAD.get(t.get("highway"), (3.4, 6))[0]) / 2) for _, t, g in hydro.osm()["lines"] if t.get("bridge") not in (None, "no") and ("highway" in t or "railway" in t) and g.length > 15]; tree = shapely.STRtree(deck); under = np.zeros(len(geo), bool)
    a, b = tree.query(geo, predicate="intersects"); np.maximum.at(under, a, shapely.area(shapely.intersection(geo[a], np.array(deck, dtype=object)[b])) > 0.3 * area[a]); log("left out: %d replaced by models, %d that are bridges" % (own.replaced(cx - C.ORIGIN_E, C.ORIGIN_N - cy).sum(), (under & keep).sum())); keep &= ~under
    # Nor can a house stand over a carriageway that runs below it: there the map's road and the map's house disagree by some metres.
    # What the machine saw in the middle of an open carriageway was a lorry, a gantry or the mouth of a tunnel.
    line, half, low = modelled(); road = shapely.buffer(line, half, cap_style="flat"); a, b = shapely.STRtree(road).query(geo, predicate="intersects"); over = np.zeros(len(geo))
    np.add.at(over, a, np.where((low[b] < -2.5) | (src[a] != "OpenStreetMap"), shapely.area(shapely.intersection(geo[a], road[b])) / area[a], 0)); log("left out: %d on or over a carriageway" % ((over > 0.25) & keep).sum()); keep &= over <= 0.25
    cut = low < 0; line, half, low = line[cut], half[cut], low[cut]
    geo, hgt, flo, cls, src, cx, cy, area, rnd = [v[keep] for v in (geo, hgt, flo, cls, src, cx, cy, area, rnd)]
    log("footprints in the province", len(geo), "OSM", int((src == "OpenStreetMap").sum()))

    # --- height -------------------------------------------------------------------------------------------
    with rasterio.open(f"{C.CACHE}/buildings/wsf3d_height.tif") as s:
        w = s.read(1).astype("f4") * 0.1; t = s.transform
    w[w <= 0] = np.nan
    ok = np.isfinite(w); wf = ndi.gaussian_filter(np.where(ok, w, 0), 0.7) / np.maximum(ndi.gaussian_filter(ok.astype("f4"), 0.7), 1e-3)
    wf[ndi.gaussian_filter(ok.astype("f4"), 0.7) < 0.02] = 3.0
    lon, lat = G.to_ll.transform(cx, cy)
    mean = np.clip(sample(wf, (lon - t.c) / t.a - 0.5, (lat - t.f) / t.e - 0.5), 2.4, 40)
    known = np.where(np.isfinite(hgt), hgt, np.where(np.isfinite(flo), flo * 3.0 + 1.0, np.nan))
    size = np.interp(area, [14, 40, 80, 130, 250, 500, 1200, 3000], [0.55, 0.62, 0.8, 1.0, 1.15, 1.2, 0.95, 0.75])
    k = np.isfinite(known) & (known < 60) & (cls != "mosque")
    base = mean * size
    ratio = known[k] / base[k]
    log("tagged heights %d: median tagged %.1f m, estimate before scaling %.1f m, median ratio %.2f, correlation %.2f" % (k.sum(), np.median(known[k]), np.median(base[k]), np.median(ratio), np.corrcoef(known[k], base[k])[0, 1]))
    # one gain for the urban range only: villages (mean below 5 m) are one and two storeys either way
    gain = np.interp(mean, [3.5, 9], [1.0, float(np.clip(np.median(ratio), 1.0, 1.5))])
    est = base * gain * (0.86 + 0.28 * rnd[:, 0])
    floors = np.clip(np.rint(est / 3.0), 1, 14)
    height = np.where(np.isfinite(known), np.clip(known, 2.5, 130), np.where(area < 40, 2.6 + rnd[:, 1], floors * 3.0 + 0.6))
    height = np.where((area > 1500) & ~np.isfinite(known), np.minimum(height, 11.0), height)
    err = np.where(k, est - known, np.nan)
    log("estimate vs tags: mean error %+.1f m, median absolute error %.1f m" % (np.nanmean(err), np.nanmedian(np.abs(err))))

    # --- roof colour and form -------------------------------------------------------------------------------
    rgb = np.load(f"{C.WORK}/color10.npy", mmap_mode="r")
    px = np.clip(((cx - I.WEST) / 10).astype(int), 0, I.W - 1); py = np.clip(((I.NORTH - cy) / 10).astype(int), 0, I.H - 1)
    o = np.lexsort((px, py)); col3 = np.empty((len(px), 3), "f4"); col3[o] = np.asarray(rgb[py[o], px[o]], "f4") / 40000
    red = col3[:, 0] / np.maximum(col3[:, 1], 1e-3); lum = col3.mean(1)
    env = shapely.oriented_envelope(geo); fill = area / np.maximum(shapely.area(env), 1)
    tile = (red + (rnd[:, 2] - 0.5) * 0.25 > 1.12) & (lum < 0.33)
    mosque = cls == "mosque"
    hip = tile & (fill > 0.8) & (area > 45) & (area < 900) & (height < 26)
    roof = np.where(mosque, 3, np.where(hip, 1, np.where(tile & (area < 500), 2, 0))).astype("u1")   # 0 flat, 1 hipped tiles, 2 flat tiles, 3 mosque
    log("roofs: hipped %d, flat %d, mosques %d" % (hip.sum(), (roof == 0).sum(), mosque.sum()))

    # --- ground ---------------------------------------------------------------------------------------------
    simp = shapely.simplify(geo, 0.5)
    ring = shapely.get_exterior_ring(simp); n = shapely.get_num_coordinates(ring)
    big = n > 60; ring[big] = shapely.get_exterior_ring(shapely.simplify(geo[big], 3)); n = shapely.get_num_coordinates(ring)
    big = n > 200; ring[big] = shapely.get_exterior_ring(env[big]); n = shapely.get_num_coordinates(ring)
    xy = shapely.get_coordinates(ring); start = np.concatenate([[0], np.cumsum(n)])
    dem = np.load(f"{C.WORK}/dem_final7.npy", mmap_mode="r"); f = lambda x, y: sample(np.asarray(dem), (x - I.WEST) / 20 + 1, (I.NORTH - y) / 20 + 1)
    zv = f(xy[:, 0], xy[:, 1]); pt = shapely.points(xy)
    a, b = shapely.STRtree(shapely.buffer(line, half + 1.5 - 1.2 * low)).query(pt, predicate="intersects"); np.minimum.at(zv, a, zv[a] + np.minimum(low[b] + np.maximum(shapely.distance(pt[a], line[b]) - half[b] - 1.5, 0) / 1.2, 0))   # walls go down to the slope of a cutting
    lo = np.minimum.reduceat(zv, start[:-1]); hi = np.maximum.reduceat(zv, start[:-1])
    ground = lo * 0.35 + hi * 0.65                                 # the entrance side of a house on a slope
    deep = np.clip(ground - lo + 2.0, 2.0, 25.0)
    pickle.dump(dict(xy=xy.astype("f8"), start=start), open(f"{C.WORK}/footprints.pkl", "wb"), protocol=4)

    # --- tiles ----------------------------------------------------------------------------------------------
    s = C.tile_size(L); ix = ((cx - C.E_MIN) // s).astype(int); iy = ((C.N_MAX - cy) // s).astype(int)
    key = iy * 4096 + ix; order = np.lexsort((-area * height, key)); out = os.path.join(C.OUT, "b"); os.makedirs(out, exist_ok=True)
    for f_ in os.listdir(out):
        os.remove(os.path.join(out, f_))
    uniq, first = np.unique(key[order], return_index=True); total = 0; index = {}
    for j, u in enumerate(uniq):
        ids = order[first[j]:first[j + 1] if j + 1 < len(uniq) else len(order)]
        tx, ty = int(u % 4096), int(u // 4096); west, _, _, north = C.tile_bounds(L, tx, ty)
        buf = bytearray(struct.pack("<I", len(ids)))
        for i in ids:
            p = xy[start[i]:start[i + 1] - 1]
            a2 = np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(np.roll(p[:, 0], -1), p[:, 1])
            if a2 < 0:
                p = p[::-1]                                        # counter-clockwise seen from above
            q_ = np.empty((len(p), 2), "i2"); q_[:, 0] = np.clip(np.rint((p[:, 0] - cx[i]) * 40), -32767, 32767); q_[:, 1] = np.clip(np.rint((cy[i] - p[:, 1]) * 40), -32767, 32767)
            c8 = np.clip(np.sqrt(np.clip(col3[i] / 0.5, 0, 1)) * 255, 0, 255).astype("u1")
            buf += struct.pack("<ffhHBBBBBBBB", cx[i] - west, north - cy[i], int(round(float(ground[i]) * 10)), int(round(float(height[i]) * 10)), len(p), int(roof[i]), int(min(255, deep[i] * 10)), int(rnd[i, 3] * 255), *c8.tolist(), 1 if np.isfinite(known[i]) else 0) + q_.tobytes()
        z = zlib.compress(bytes(buf), 9); total += len(z); index[f"{tx}_{ty}"] = len(ids)
        with open(os.path.join(out, f"{tx}_{ty}.bin"), "wb") as fh:
            fh.write(z)
    import json
    json.dump(dict(level=L, tiles=index), open(os.path.join(out, "index.json"), "w"))
    log(f"{len(uniq)} tiles, {total / 1e6:.1f} MB, vertices {len(xy)}, tagged {int(np.isfinite(known).sum())}")


if __name__ == "__main__":
    main()
