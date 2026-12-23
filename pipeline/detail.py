"""2.5 m layers for the province: canopy height, shoreline, roads and land cover.

  CAN  measured canopy height (Meta/WRI CHMv2, about 0.9 m ground sampling)
  WAT  signed distance to the shoreline (Sentinel-2 edge, plus OSM centre lines for narrow streams)
  ROD  signed distance to the road edge (OSM centre lines, width from tags or road class)
  CLS  land cover (WorldCover + Copernicus leaf type + OSM) and road type

usage: detail.py [all | stale | prune | <ix>_<iy> ...]      L7 tile indices
  stale   rebuild only the tiles whose stored shoreline no longer matches the 10 m water mask
  prune   only delete tiles outside the covered area
"""
import concurrent.futures as cf, io, math, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, grid as G, hydro, imagery as I, tiles as T
import numpy as np, rasterio, shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds
from scipy import ndimage as ndi
from PIL import Image

RES, PAD, N = 2.5, 32, 2048
M = N + 2 * PAD
ROAD = dict(motorway=(11.5, 1), motorway_link=(6.5, 1), trunk=(9.5, 1), trunk_link=(6.0, 1), primary=(8.5, 2), primary_link=(6.0, 2), secondary=(7.5, 2), secondary_link=(5.5, 2),
            tertiary=(6.2, 3), tertiary_link=(5.0, 3), unclassified=(5.0, 3), residential=(5.2, 4), living_street=(4.6, 4), service=(3.8, 4), pedestrian=(4.5, 4), road=(4.5, 4), track=(3.0, 5))
WC = {10: 1, 20: 3, 30: 4, 40: 5, 50: 6, 60: 7, 70: 7, 80: 8, 90: 9, 95: 9, 100: 4}
CONIFER, SHRUB, GRASS, CROP, BUILT, BARE, LAKE, WET, RIVER, SEA, SAND, ROCK, ORCHARD, PAVED = 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15
BASIN = 0     # sea along a quay: no surf
S = {}


def init():
    """Per-process indexes of the vector data."""
    d = hydro.osm()
    roads, water, bridges, polys = [], [], [], []
    for _, t, g in d["lines"]:
        if g.geom_type != "LineString":
            continue
        tun = t.get("tunnel") not in (None, "no")
        if "highway" in t and t["highway"] in ROAD and not tun:
            w, k = ROAD[t["highway"]]
            lanes = hydro.num(t.get("lanes")); w = max(w, lanes * 3.3 + 1.2) if lanes and lanes < 9 else w
            w = hydro.num(t.get("width")) or w
            roads.append((g, min(w, 30), k)); (bridges.append((g, w)) if t.get("bridge") not in (None, "no") else None)
        elif t.get("railway") in ("rail", "light_rail", "tram", "narrow_gauge") and not tun:
            roads.append((g, 3.4, 6)); (bridges.append((g, 5)) if t.get("bridge") not in (None, "no") else None)
        elif t.get("aeroway") in ("runway", "taxiway"):
            roads.append((g, hydro.num(t.get("width")) or (45 if t["aeroway"] == "runway" else 18), 7))
        elif t.get("waterway") in hydro.WIDTH and not tun and t.get("intermittent") != "yes":
            water.append((g, min(hydro.num(t.get("width")) or hydro.WIDTH[t["waterway"]], 60)))
    for _, t, g in d["areas"]:
        k = None
        if t.get("natural") in ("beach", "sand", "dune"): k = SAND
        elif t.get("natural") == "wetland": k = WET
        elif t.get("natural") in ("bare_rock", "scree", "rock"): k = ROCK
        elif t.get("landuse") in ("orchard", "vineyard"): k = ORCHARD
        elif t.get("landuse") == "quarry": k = BARE
        elif t.get("aeroway") == "apron": k = -7
        if k is not None: polys.append((g, k))
    fp = pickle.load(open(os.path.join(C.WORK, "footprints.pkl"), "rb"))
    b = np.stack([np.minimum.reduceat(fp["xy"][:, 0], fp["start"][:-1]), np.maximum.reduceat(fp["xy"][:, 0], fp["start"][:-1]), np.minimum.reduceat(fp["xy"][:, 1], fp["start"][:-1]), np.maximum.reduceat(fp["xy"][:, 1], fp["start"][:-1])], 1)
    S.update(roads=roads, rt=shapely.STRtree([r[0] for r in roads]), water=water, wt=shapely.STRtree([w[0] for w in water]), bridges=bridges, bt=shapely.STRtree([b_[0] for b_ in bridges]),
             ports=hydro.ports(d), polys=polys, pt=shapely.STRtree([p[0] for p in polys]), fp=fp, fb=b, w10=np.load(f"{C.WORK}/water10.npy", mmap_mode="r"), k10=np.load(f"{C.WORK}/waterkind10.npy", mmap_mode="r"))


def edt_sd(inside):
    if inside.all(): return np.full(inside.shape, 999, "f4")
    if not inside.any(): return np.full(inside.shape, -999, "f4")
    return ((ndi.distance_transform_edt(inside) - 0.5).clip(0) - (ndi.distance_transform_edt(~inside) - 0.5).clip(0)).astype("f4") * RES


def lines_sd(items, west, north):
    """Exact signed distance (half width - distance) near centre lines, with the attribute of the nearest line."""
    best, kind = np.full((M, M), -999, "f4"), np.zeros((M, M), "u1")
    for sel in (lambda w: w >= 7, lambda w: w < 7):
        A, B, W, K = [], [], [], []
        for g, w, k in items:
            if sel(w):
                p = shapely.get_coordinates(g); A.append(p[:-1]); B.append(p[1:]); W.append(np.full(len(p) - 1, w)); K.append(np.full(len(p) - 1, k))
        if not A: continue
        A, B, W, K = map(np.concatenate, (A, B, W, K))
        hit = (np.maximum(A[:, 0], B[:, 0]) > west - 40) & (np.minimum(A[:, 0], B[:, 0]) < west + M * RES + 40) & (np.maximum(A[:, 1], B[:, 1]) > north - M * RES - 40) & (np.minimum(A[:, 1], B[:, 1]) < north + 40)
        A, B, W, K = A[hit], B[hit], W[hit], K[hit]
        if not len(A): continue
        o = np.argsort(W, kind="stable"); A, B, W, K = A[o], B[o], W[o], K[o]          # wider roads overwrite
        n = np.maximum(1, np.ceil(np.hypot(*(B - A).T) / 1.2).astype(int)); s = np.repeat(np.arange(len(A)), n)
        f = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n) + 0.5) / n[s]
        P = A[s] + (B - A)[s] * f[:, None]; c, r = ((P[:, 0] - west) / RES).astype(int), ((north - P[:, 1]) / RES).astype(int)
        ok = (c >= 0) & (r >= 0) & (c < M) & (r < M) & (P[:, 0] >= west) & (P[:, 1] <= north)
        if not ok.any(): continue
        sid = np.full((M, M), -1, "i4"); sid[r[ok], c[ok]] = s[ok]
        d, (ri, ci) = ndi.distance_transform_edt(sid < 0, return_indices=True)
        rr, cc = np.nonzero(d * RES < 45); q = sid[ri[rr, cc], ci[rr, cc]]
        x, y = west + (cc + 0.5) * RES, north - (rr + 0.5) * RES
        e = (B - A)[q]; v = np.stack([x, y], 1) - A[q]; t = np.clip((v * e).sum(1) / np.maximum((e * e).sum(1), 1e-6), 0, 1)
        sd = (W[q] / 2 - np.hypot(v[:, 0] - t * e[:, 0], v[:, 1] - t * e[:, 1])).astype("f4")
        up = sd > best[rr, cc]; best[rr[up], cc[up]] = sd[up]; kind[rr[up], cc[up]] = K[q][up]
    return best, kind


def up4(a):
    """10 m window (with 8 cells of padding) -> 2.5 m, bilinear."""
    return ndi.zoom(a.astype("f4"), 4, order=1, grid_mode=True, mode="nearest")


def canopy(west, north):
    out = np.zeros((M, M), "f4"); t = from_origin(west, north, RES, RES)
    b = transform_bounds(C.CRS, 3857, west, north - M * RES, west + M * RES, north, densify_pts=5)
    for p in G.cache("chm", "*.tif"):
        with rasterio.open(p) as s:
            w = s.window(b[0] - 5, b[1] - 5, b[2] + 5, b[3] + 5).round_offsets().round_lengths()
            try: w = w.intersection(rasterio.windows.Window(0, 0, s.width, s.height))
            except rasterio.errors.WindowError: continue
            if w.width < 2 or w.height < 2: continue
            a = s.read(1, window=w); st = s.window_transform(w)
        for how, k in ((Resampling.max, 0.6), (Resampling.q3, 0.4)):
            d = np.zeros((M, M), "u1"); reproject(a, d, src_transform=st, src_crs=3857, dst_transform=t, dst_crs=C.CRS, resampling=how, num_threads=1, init_dest_nodata=False)
            part = d.astype("f4") * k; out_ = part if how is Resampling.max else out_ + part
        out = np.maximum(out, out_)
    return out


def enc(sd, texel):
    """0.04 texel per unit (10 cm at L9) for the first 100 units, ten times coarser beyond."""
    k = np.abs(sd) / (0.04 * texel)
    return np.clip(np.rint(np.sign(sd) * np.where(k <= 100, k, 100 + (k - 100) / 10) + 128), 0, 255).astype("u1")


def enc_road(sd, texel):
    return np.clip(np.rint(sd / (0.04 * texel) + 128), 0, 255).astype("u1")


def tile(q):
    ix, iy = q
    if not S: init()
    b = C.tile_bounds(7, ix, iy); west, north = b[0] - PAD * RES, b[3] + PAD * RES
    j, i = (ix - I.X0) * 512 - 8, (iy - I.Y0) * 512 - 8
    def win(a):
        i0, j0 = max(0, i), max(0, j); s = np.asarray(a[i0:i + 528, j0:j + 528])
        return np.pad(s, ((i0 - i, 528 - s.shape[0] - (i0 - i)), (j0 - j, 528 - s.shape[1] - (j0 - j))), mode="edge")
    box = shapely.box(west, north - M * RES, west + M * RES, north); tr = from_origin(west, north, RES, RES)
    w10, k10 = win(S["w10"]).astype("f4") / 255, win(S["k10"])

    # water ------------------------------------------------------------------------------------------------
    f = ndi.zoom(w10, 4, order=3, grid_mode=True, mode="nearest"); sd = edt_sd(f > 0.5)
    gy, gx = np.gradient(f); lin = (f - 0.5) / np.maximum(np.hypot(gx, gy), 0.02) * RES
    near = np.abs(sd) < 5; sd[near] = np.clip(lin[near], -6, 6); sat = ndi.gaussian_filter(sd, 0.8)
    # harbours: exact distance to the mapped quays
    harbours = [p for p in S["ports"] if p["zone"].intersects(box)]; ras = lambda g: rasterize([(g, 1)], (M, M), transform=tr, dtype="u1").astype(bool) if not g.is_empty else np.zeros((M, M), bool)
    for p in harbours:
        wet_ = ~ras(p["land"]); so = edt_sd(wet_); edge = p["land"].boundary.intersection(box.buffer(60)); edge = [g for g in getattr(edge, "geoms", [edge]) if g.geom_type == "LineString" and not g.is_empty]
        if edge:
            ex, _ = lines_sd([(g, 0, 1) for g in edge], west, north); near = ex > -30; so[near] = np.where(wet_, -ex, ex)[near]
        new = ndi.binary_dilation((sat < -4) & (so > 25), iterations=16); so = np.minimum(so, np.where(new, sat, 999))
        k = np.clip(ndi.distance_transform_edt(ras(p["zone"])) * RES / 100, 0, 1); sat = np.where(k > 0, sat * (1 - k) + so * k, sat).astype("f4")
    lines = [S["water"][k] for k in S["wt"].query(box)]
    if lines:
        s2, _ = lines_sd([(g, w, 1) for g, w in lines], west, north)
        s2 = np.where((sat < 0) & (sat > -12), np.minimum(s2, -4), s2); wat = np.maximum(sat, s2)
    else: wat = sat
    # roads ------------------------------------------------------------------------------------------------
    rl = [S["roads"][k] for k in S["rt"].query(box)]
    rod, rk = lines_sd(rl, west, north) if rl else (np.full((M, M), -999, "f4"), np.zeros((M, M), "u1"))
    ap = [(g, 1) for g, k in (S["polys"][k] for k in S["pt"].query(box)) if k == -7]
    if ap:
        a = edt_sd(rasterize(ap, (M, M), transform=tr, dtype="u1").astype(bool)); up = a > rod; rod[up] = a[up]; rk[up] = 7
    br = [S["bridges"][k] for k in S["bt"].query(box)]
    if br:
        deck, _ = lines_sd([(g, w + 1.5, 1) for g, w in br], west, north); wat = np.minimum(wat, -deck)
    # everything else that OSM draws across water without a bridge tag is a causeway or a mapping gap: water wins on wide water
    rod = np.where((wat > 2) & (sat > 6), np.minimum(rod, -2), rod)

    # land cover ---------------------------------------------------------------------------------------------
    g10 = lambda src: G.warp(src, west, north, 10, 528, 528, Resampling.nearest, dtype="u1", fill=0, src_nodata=0, threads=1)
    wc = g10(G.cache("landcover", "worldcover_*.tif")); lut = np.zeros(256, "u1"); lut[list(WC)] = list(WC.values()); c10 = lut[wc]
    best, cls = np.zeros((M, M), "f4"), np.full((M, M), GRASS, "u1")
    for k in np.unique(c10):
        if k: m = up4(ndi.gaussian_filter((c10 == k).astype("f4"), 0.7)); u = m > best; best[u] = m[u]; cls[u] = k
    dlt = g10(G.cache("landcover", "dlt_*.tif")); con = up4(ndi.gaussian_filter((dlt == 2).astype("f4"), 0.8)); bro = up4(ndi.gaussian_filter((dlt == 1).astype("f4"), 0.8)); conifer = con > np.maximum(bro, 0.25)
    for k in S["pt"].query(box):
        g, v = S["polys"][k]
        if v < 0: continue
        m = rasterize([(g, 1)], (M, M), transform=tr, dtype="u1").astype(bool)
        cls[m & ((cls != 1) if v in (SAND, ROCK, BARE) else True)] = v

    # canopy --------------------------------------------------------------------------------------------------
    can = canopy(west, north); fb = S["fb"]
    ids = np.nonzero((fb[:, 1] > west) & (fb[:, 0] < west + M * RES) & (fb[:, 3] > north - M * RES) & (fb[:, 2] < north))[0]
    if len(ids):
        xy, st = S["fp"]["xy"], S["fp"]["start"]
        gs = shapely.polygons([shapely.linearrings(xy[st[k]:st[k + 1]]) for k in ids]); can[rasterize([(g, 1) for g in gs], (M, M), transform=tr, dtype="u1", all_touched=True).astype(bool)] = 0
    can[(wat > 1) | (can < 1.4)] = 0
    can[(rod > 0) & (rk != 5)] = 0
    tall = ndi.uniform_filter((can > 2.5).astype("f4"), 9); tree = (can > 2.4) & ~np.isin(cls, (ORCHARD,))
    cls = np.where((cls == 1) & (tall < 0.08), SHRUB, cls)
    cls = np.where(tree & conifer, CONIFER, np.where(tree & (tall > 0.45) & np.isin(cls, (1, SHRUB, GRASS, CROP, BUILT, BARE)), 1, cls)); cls = np.where((cls == 1) & conifer, CONIFER, cls)
    kind = np.repeat(np.repeat(k10, 4, 0), 4, 1); wet = wat > 0
    # the refined shoreline reaches a little beyond the 10 m mask: such water is of the kind next to it, only mapped streams are rivers by default
    beyond = (sat > 0) & (kind == 0)
    if beyond.any() and k10.any():
        far, (yy, xx) = ndi.distance_transform_edt(k10 == 0, return_indices=True); next_ = np.where(far <= 6, k10[yy, xx], 0)
        kind = np.where(beyond, np.repeat(np.repeat(next_, 4, 0), 4, 1), kind)
    seaside = ndi.maximum_filter(k10 == 1, 81); seaside = np.repeat(np.repeat(seaside, 4, 0), 4, 1)
    cls = np.where((cls == BARE) & seaside, SAND, cls)
    cls = np.where(wet, np.where(kind == 1, SEA, np.where(kind == 2, LAKE, RIVER)), np.where(np.isin(cls, (LAKE, SEA)), GRASS, cls)).astype("u1")
    for p in harbours:
        paved, rock = ras(p["paved"]), ras(p["rock"]); can[ras(p["built"]) | rock] = 0
        # the canopy model takes the dark line where a quay meets the water for bushes; aprons carry none
        brink = ndi.distance_transform_edt(~wet) * RES < 12 if wet.any() else wet
        quayside = ndi.distance_transform_edt(~paved) * RES < 45 if paved.any() else paved
        can[(paved & ((can < 5) | brink)) | (wet & quayside)] = 0
        cls[paved & ~wet] = PAVED; cls[rock & ~wet] = ROCK; cls[quayside & wet & (cls == SEA)] = BASIN
    cls |= (np.where(rod > -9, rk, 0).astype("u1") << 4)

    # cut -------------------------------------------------------------------------------------------------------
    p = slice(PAD, PAD + N); L = [(9, can[p, p], wat[p, p], rod[p, p], cls[p, p])]
    for lv in (8, 7):
        _, a, w, r, c = L[-1]; w, r = np.clip(w, -200, 200), np.clip(r, -200, 200); L.append((lv, I.box2(a), I.box2(w), I.box2(r), c[1::2, 1::2]))
    size = np.zeros(4, int); cnt = 0
    for lv, a, w, r, c in L:
        n = a.shape[0] // 512; tx = RES * 2 ** (9 - lv)
        for v in range(n):
            for u in range(n):
                z = (slice(v * 512, v * 512 + 512), slice(u * 512, u * 512 + 512))
                x, y = ix * n + u, iy * n + v
                if (w[z] > 60).all():                                            # open water needs no detail; drop what an earlier run left here
                    for nm in ("CAN", "WAT", "ROD", "CLS"):
                        f_ = os.path.join(T.SEC, nm, str(lv), f"{x}_{y}.bin")
                        if os.path.exists(f_): os.remove(f_)
                    continue
                sec = [T.webp(np.clip(a[z] * 5, 0, 255).astype("u1"), 58, 0.2, method=4), T.webp(enc(w[z], tx), 60, 0.04 * tx, method=4, exact=True), T.webp(enc_road(r[z], tx), 60, 0.04 * tx, method=4, exact=True), T.webp(c[z], 60, method=4, exact=True)]
                for k, (nm, sc) in enumerate(zip(("CAN", "WAT", "ROD", "CLS"), sec)): T.put(nm, lv, x, y, sc); size[k] += len(sc[0])
                cnt += 1
    return ix, iy, cnt, size.tolist()


POI = [(36.06, 41.60), (35.95, 41.73), (36.00, 41.37), (36.33, 41.29), (36.25, 41.34), (36.64, 41.36), (35.80, 41.42), (36.10, 41.25), (36.95, 41.28), (36.64, 41.00), (36.42, 40.87), (35.52, 41.29), (35.99, 40.86)]


def prune(want):
    """Delete L8/L9 sections below L7 tiles that this stage no longer covers; pack.py would ship them."""
    keep = set(want); n = 0
    for name in ("CAN", "WAT", "ROD", "CLS"):
        for L in (7, 8, 9):
            d = os.path.join(T.SEC, name, str(L))
            for f in os.listdir(d) if os.path.isdir(d) else ():
                x, y = map(int, f[:-4].split("_"))
                if (x >> (L - 7), y >> (L - 7)) not in keep:
                    os.remove(os.path.join(d, f)); n += 1
    print("orphaned sections deleted:", n, flush=True)


def outdated(q):
    """Does the stored 2.5 m shoreline contradict the current water mask? Bridges may, so a few tiles are rebuilt needlessly."""
    x, y = q; w = np.load(f"{C.WORK}/water10.npy", mmap_mode="r")
    m = np.asarray(w[(y - I.Y0) * 512:(y - I.Y0 + 1) * 512, (x - I.X0) * 512:(x - I.X0 + 1) * 512]).astype("i2")
    a = np.full((N, N), 127, "i2"); n = 0
    for v in range(4):
        for u in range(4):
            s = T.get("WAT", 9, x * 4 + u, y * 4 + v)
            if s is not None:
                a[v * 512:v * 512 + 512, u * 512:u * 512 + 512] = np.asarray(Image.open(io.BytesIO(s[0])).convert("RGB"))[..., 0].astype("i2") - 128; n += 1
    b = a.reshape(512, 4, 512, 4).mean((1, 3))
    return n == 0 or ((m > 200) & (b < -40)).sum() > 3 or ((m < 50) & (b > 60)).sum() > 40


def main():
    t0 = time.time()
    if sys.argv[1:] and sys.argv[1] not in ("all", "stale", "prune"):
        want = [tuple(map(int, a.split("_"))) for a in sys.argv[1:]]
    else:
        prov = hydro.province().buffer(C.PROVINCE_BUFFER_M); shapely.prepare(prov)
        w = np.load(f"{C.WORK}/water10.npy", mmap_mode="r")
        P = np.stack(G.to_tm.transform(*zip(*POI)), 1)
        d = lambda q: min(np.hypot(*(P - np.array([(C.tile_bounds(7, *q)[0] + C.tile_bounds(7, *q)[2]) / 2, (C.tile_bounds(7, *q)[1] + C.tile_bounds(7, *q)[3]) / 2])).T))
        want = [(x, y) for y in range(I.Y0, I.Y1 + 1) for x in range(I.X0, I.X1 + 1) if prov.intersects(shapely.box(*C.tile_bounds(7, x, y))) and (w[(y - I.Y0) * 512:(y - I.Y0) * 512 + 512:8, (x - I.X0) * 512:(x - I.X0) * 512 + 512:8] < 128).any()]
        want.sort(key=d); prune(want)
        if sys.argv[1:] == ["prune"]:
            return
        if sys.argv[1:] == ["stale"]:
            with cf.ProcessPoolExecutor(8) as ex:
                want = [q for q, o in zip(want, ex.map(outdated, want, chunksize=8)) if o]
            if not want:
                print("shorelines up to date", flush=True); return
    print(len(want), "L7 tiles", flush=True); tot = np.zeros(4, int); cnt = 0
    with cf.ProcessPoolExecutor(min(7, len(want)), initializer=init) as ex:
        fs = [ex.submit(tile, q) for q in want]
        for k, f in enumerate(cf.as_completed(fs)):
            x, y, c, s = f.result(); tot += s; cnt += c
            if k % 20 == 0 or k == len(want) - 1: print(f"[{time.time() - t0:5.0f}s] {k + 1}/{len(want)} {x}_{y} tiles {cnt} MB CAN/WAT/ROD/CLS {(tot / 1e6).round(1).tolist()}", flush=True)


if __name__ == "__main__":
    main()
