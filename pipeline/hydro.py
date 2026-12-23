"""Water: where it is, how high it stands, and what colour it has.

Sea, reservoirs and broad rivers follow the near-infrared edge of the 2026 Sentinel-2 image, so the
shoreline matches the imagery exactly. OpenStreetMap supplies names, natural lakes that carry summer
vegetation, and rivers too narrow for 10 m pixels.
"""
import os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, dem as D, grid as G, imagery as I
import numpy as np
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy import ndimage as ndi
from shapely.ops import polygonize, unary_union

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
DAY = C.S2_DATES[0]
DISTRICTS = {"Vezirköprü", "Alaçam", "Asarcık", "Atakum", "Ayvacık", "Bafra", "Canik", "Havza", "Kavak", "Ladik", "19 Mayıs", "Salıpazarı", "Tekkeköy", "Terme", "Yakakent", "Çarşamba", "İlkadım"}
WIDTH = dict(river=16.0, canal=9.0, stream=3.5, drain=3.0, ditch=2.2)
T10 = from_origin(I.WEST, I.NORTH, 10, 10)


def osm():
    return pickle.load(open(os.path.join(C.WORK, "osm.pkl"), "rb"))


def province(d=None):
    d = d or osm()
    return unary_union([g for _, t, g in d["areas"] if t.get("boundary") == "administrative" and t.get("name") in DISTRICTS])


def num(s):
    try:
        return float(str(s).replace(",", ".").split()[0].rstrip("m"))
    except (ValueError, AttributeError, IndexError):
        return None


def water_kind(t):
    """osm area tags -> 'reservoir' | 'lake' | 'river' | None"""
    w = t.get("water")
    if t.get("waterway") == "riverbank" or w in ("river", "stream", "canal", "stream;river", "oxbow"):
        return "river"
    if t.get("landuse") in ("reservoir",) or w in ("reservoir", "basin") or "Baraj" in (t.get("name") or ""):
        return "reservoir"
    if t.get("natural") == "water":
        return "lake"
    return None


QUAY, MOUND = 2.2, 1.5     # metres above the (tideless) sea; typical values, no survey is available


def ports(d):
    """Harbours. Quays, moles and piers are straight and often narrower than a 10 m pixel, so here the mapped
    coastline decides, and the satellite only adds ground that is newer than the map.
    Returns per harbour: zone, land inside it, the paved part, the narrow built part of that, rubble mounds."""
    wide, spots, basin, quays, piers, rocks, coast = [], [], [], [], [], [], []
    for _, t, g in d["lines"] + d["areas"]:
        m = t.get("man_made"); line = g.geom_type.endswith("LineString")
        if t.get("natural") == "coastline": coast.append(g if line else g.exterior)
        if t.get("landuse") in ("harbour", "port") or t.get("leisure") == "marina": wide.append(g); basin.append(g)
        elif m == "quay": wide.append(g); quays.append(g)
        elif m == "pier": piers.append(g.buffer(max(2.0, (num(t.get("width")) or 5) / 2), cap_style="flat") if line else g); spots.append(g)
        elif m in ("breakwater", "groyne"): rocks.append(g.buffer(4.5) if line else g); spots.append(g)
    prov = province(d).buffer(3000); shapely.prepare(prov)
    zones = unary_union([g.buffer(800) for g in wide] + [g.buffer(300 if g.length > 200 else 60) for g in spots]); out = []
    tree = shapely.STRtree(coast)
    for z in getattr(zones, "geoms", [zones]):
        if not prov.intersects(z): continue
        frame = shapely.box(*z.buffer(300).bounds); lines = [coast[k].intersection(frame) for k in tree.query(frame)]
        parts = [q for g in lines for q in getattr(g, "geoms", [g]) if q.geom_type == "LineString" and q.length > 0]
        if not parts: continue
        # OpenStreetMap draws coastlines with the land on their left
        a = np.concatenate([np.asarray(q.coords)[:-1] for q in parts]); b = np.concatenate([np.asarray(q.coords)[1:] for q in parts]); v = b - a; n = np.hypot(*v.T); ok = n > 0.8
        mid, side = (a[ok] + b[ok]) / 2, np.stack([-v[ok, 1], v[ok, 0]], 1) / n[ok, None] * 0.25
        L, R = shapely.points(mid + side), shapely.points(mid - side); land = []
        for p in polygonize(unary_union(parts + [frame.exterior])):
            shapely.prepare(p)
            if int(shapely.contains(p, L).sum()) > int(shapely.contains(p, R).sum()): land.append(p)
        ground = unary_union(land); near = lambda gs: [g for g in gs if g.intersects(z)]
        thin = ground.difference(ground.buffer(-22).buffer(23)); thin = unary_union([g for g in getattr(thin, "geoms", [thin]) if g.area > 60])
        rock = unary_union(near(rocks)); pier = unary_union(near(piers)); ground = unary_union([ground, pier, rock])
        built = unary_union([thin, pier] + [g.buffer(28).intersection(ground) for g in near(quays)]).difference(rock)
        paved = unary_union([built] + [g.intersection(ground) for g in near(basin)])
        out.append(dict(zone=z, land=ground.intersection(z), paved=paved.intersection(z), built=built.intersection(z), rock=rock.intersection(z)))
    return out


def port_shore(f, d):
    """Replace the water fraction around harbours by the mapped one, keeping larger new ground seen by the satellite."""
    n = 0
    for p in ports(d):
        w, s, e, nn = p["zone"].bounds; c0, r0 = int((w - I.WEST) / 10) - 2, int((I.NORTH - nn) / 10) - 2; c1, r1 = int((e - I.WEST) / 10) + 3, int((I.NORTH - s) / 10) + 3
        q = (slice(max(0, r0), min(f.shape[0], r1)), slice(max(0, c0), min(f.shape[1], c1))); h, wd = f[q].shape
        if h < 4 or wd < 4: continue
        t = from_origin(I.WEST + q[1].start * 10, I.NORTH - q[0].start * 10, 2.5, 2.5)
        ras = lambda g: rasterize([(g, 1)], (h * 4, wd * 4), transform=t, dtype="u1").reshape(h, 4, wd, 4).mean((1, 3), dtype="f4") if not g.is_empty else np.zeros((h, wd), "f4")
        land, k = ras(p["land"]), np.clip(ndi.distance_transform_edt(ras(p["zone"]) > 0.5) / 10, 0, 1)
        new, _ = ndi.label((f[q] < 0.5) & (k > 0) & (ndi.distance_transform_edt(land < 0.5) > 2.5)); size = np.bincount(new.ravel()); size[0] = 0
        keep = ndi.binary_dilation((size >= 40)[new], iterations=4)
        want = np.minimum(1 - land, np.where(keep, f[q], 1)); n += int((np.abs(want - f[q]) * k > 0.5).sum()); f[q] = f[q] * (1 - k) + want * k
        log("harbour at %.3f E %.3f N: land %.2f km2, paved %.2f, newer than the map %.2f" % (*G.to_ll.transform(p["zone"].centroid.x, p["zone"].centroid.y), p["land"].area / 1e6, p["paved"].area / 1e6, size[size >= 40].sum() / 1e4))
    log("shoreline pixels taken from the map in harbours:", n)


def lake_levels(kind, cop, raw, wet):
    """Surface level of every lake and reservoir on the 20 m posts.

    Copernicus DEM knows the level of the years 2011-2015: its producers flattened water, so that level is easy to find.
    Reservoirs move, though, and some were filled later. The shoreline in the 2026 image tells their present level: it is
    the most frequent height of the radar model along that line. On 32 inland lakes of known level and unchanged extent it
    comes out 0.5 m high (10th to 90th percentile 0.2 to 1.2 m), so 0.5 m is taken off. It is used where the radar saw no
    water and where it lies more than 1.5 m above the level the radar saw.

    Returns posts (id per post), level per id, radar level per id (nan if dry then) and a list for the log."""
    corner = lambda a: (lambda p: np.maximum.reduce([p[1:-1:2, 1:-1:2], p[0:-2:2, 1:-1:2], p[1:-1:2, 0:-2:2], p[0:-2:2, 0:-2:2]]))(np.pad(a, 1, mode="edge"))
    lab, n = ndi.label(kind == 2, structure=np.ones((3, 3)))                       # at 10 m: two waters on either side of a dam stay apart
    hh, ww = raw.shape; c = corner(lab); L = np.zeros((hh, ww), "i4"); L[:c.shape[0], :c.shape[1]] = c[:hh, :ww]; L[-1] = L[-2]; L[:, -1] = L[:, -2]
    L[~wet] = 0; flat = ndi.maximum_filter(cop, 3) - ndi.minimum_filter(cop, 3) < 0.05
    # terrain heights on the edges between wet and dry 10 m pixels
    ids, high, bare = [], [], []
    for w, l, dr, dc in ((np.s_[:, :-1], np.s_[:, 1:], 0.5, 1), (np.s_[:, 1:], np.s_[:, :-1], 0.5, 1), (np.s_[:-1], np.s_[1:], 1, 0.5), (np.s_[1:], np.s_[:-1], 1, 0.5)):
        y, x = np.nonzero((lab[w] > 0) & (kind[l] == 0)); ids.append(lab[w][y, x]); at = [(y + dr) / 2, (x + dc) / 2]
        high.append(ndi.map_coordinates(cop, at, order=1, mode="nearest")); bare.append(ndi.map_coordinates(raw, at, order=1, mode="nearest"))
    ids, high, bare = map(np.concatenate, (ids, high, bare)); o = np.argsort(ids, kind="stable"); ids, high, bare = ids[o], high[o], bare[o]; first = np.searchsorted(ids, np.arange(n + 2))
    def usual(v):
        h, e = np.histogram(v, np.arange(np.floor(v.min()) - 2, np.ceil(v.max()) + 3, 0.5)); return float(e[ndi.gaussian_filter1d(h.astype("f4"), 2).argmax()]) + 0.25
    size = np.bincount(L.ravel(), minlength=n + 1); lev, radar, notes = np.zeros(n + 1, "f4"), np.full(n + 1, np.nan, "f4"), []
    for i, sl in enumerate(ndi.find_objects(L, n), 1):
        if sl is None: continue
        m = L[sl] == i; f = flat[sl] & m; v, g = high[first[i]:first[i + 1]], bare[first[i]:first[i + 1]]
        line = usual(v) - 0.5 if len(v) >= 60 else float(np.median(np.minimum(v, g))) if len(v) else float(np.percentile(raw[sl][m], 25))
        if f.sum() >= 2: radar[i] = max(0.15, float(np.median(cop[sl][f])))
        lev[i] = max(0.15, line) if np.isnan(radar[i]) or (len(v) >= 60 and line > radar[i] + 1.5) else radar[i]
        if size[i] > 700: notes.append((round(size[i] * 0.04), None if np.isnan(radar[i]) else round(float(radar[i]), 1), round(line, 1), round(float(lev[i]), 1)))
    # parts of one lake cut by a bridge or a reed bed share the level of the largest part
    grown = ndi.maximum_filter(L, 3); m = (L > 0) & (grown != L); pairs = np.unique(np.stack([L[m], grown[m]], 1), axis=0)
    for a, b in sorted(pairs.tolist(), key=lambda v: -max(size[v[0]], size[v[1]])):
        big, small = (a, b) if size[a] >= size[b] else (b, a)
        if abs(lev[big] - lev[small]) < 1.5: lev[small] = lev[big]
    return L, lev, radar, sorted(notes, key=lambda v: -v[0])


def missing_dams(out, lake, lev, raw, dry, d):
    """Dams finished after the radar flights are absent from both elevation models. Where the valley runs on below the water
    past a mapped dam, an embankment is put back at its mapped place: crest 2 m above the lake, outer side 1 : 2. The
    position is real, the cross-section is the usual one for the earth and rock dams of the region."""
    built = []; hh, ww = out.shape
    for _, t, g in d["lines"] + d["areas"]:
        if t.get("waterway") != "dam": continue
        x0, y0, x1, y1 = g.bounds; r0, r1, c0, c1 = int((I.NORTH - y1) / 20) - 30, int((I.NORTH - y0) / 20) + 31, int((x0 - I.WEST) / 20) - 30, int((x1 - I.WEST) / 20) + 31
        r0, r1, c0, c1 = max(0, r0), min(hh, r1), max(0, c0), min(ww, c1)
        if r1 - r0 < 40 or c1 - c0 < 40: continue
        q = (slice(r0, r1), slice(c0, c1)); L = lake[q]; yy, xx = np.mgrid[q]; dist = shapely.distance(shapely.points(I.WEST + xx * 20.0, I.NORTH - yy * 20.0), g)
        near = np.unique(L[(dist < 80) & (L > 0)])
        if not len(near): continue
        i = near[lev[near].argmax()]; z = float(lev[i]); m = L == i; to = ndi.distance_transform_edt(~m) * 20; here = dist < 300
        if m.sum() < 25: continue
        run = ndi.binary_propagation(m & here, mask=here & (m | (raw[q] < z - 4)), structure=np.ones((3, 3))) & ~m & (to > 80) & (raw[q] < z - 6)
        if run.sum() < 3: continue
        reach = 2 * (z + 2 - float(raw[q][run].min())) + 60; h = np.where((dist < reach) & dry[q], z + 2 - np.maximum(0, to - 25) / 2, -1e4)
        up = h > out[q]; out[q][up] = h[up]; c = g.centroid; lo, la = G.to_ll.transform(c.x, c.y)
        built.append((t.get("name") or "-", round(la, 4), round(lo, 4), round(z, 1), round(z + 2 - float(raw[q][run].min())), int(up.sum())))
    return built


def main():
    d = osm()
    load = lambda b: np.load(I.layer(DAY, b))
    green, nir = load("green").astype("f4"), load("nir").astype("f4")
    valid = (nir > 0) | (green > 0)                                                # calm dark water reflects exactly 0 in the near infrared; that is not a gap
    ndwi = (green - nir) / (green + nir + 1)
    scl = load("scl")
    cloud = ndi.binary_dilation(np.isin(scl, (8, 9, 10)), iterations=3) & (nir > 900)     # the flag also hits calm dark water, clouds are bright
    H, W = nir.shape
    log("inputs", H, W)

    areas = {"reservoir": [], "lake": [], "river": []}
    for _, t, g in d["areas"]:
        k = water_kind(t)
        if k:
            areas[k].append(g)
    ras = lambda gs: rasterize([(g, 1) for g in gs], (H, W), transform=T10, dtype="u1", all_touched=False).astype(bool) if gs else np.zeros((H, W), bool)
    o_res, o_lake, o_river = ras(areas["reservoir"]), ras(areas["lake"]), ras(areas["river"])

    # --- candidate open water, then connected components -------------------------------------------------
    cand = valid & ~cloud & (ndwi > 0.02) & (nir < 1500)
    lab, n = ndi.label(cand)
    size = np.bincount(lab.ravel()); size[0] = 0
    near_osm = ndi.binary_dilation(o_res | o_lake | o_river, iterations=4)
    touches = np.zeros(n + 1, bool); touches[np.unique(lab[near_osm & cand])] = True
    keep = (size > 120) | (touches & (size > 6)); keep[0] = False
    big = int(size.argmax())
    elev = np.load(os.path.join(C.WORK, "dem7_raw.npy"))[1:-1, 1:-1]
    # Everything north of the coast that the DEM marks as sea belongs to the sea, clouds included.
    sea_dem = np.load(os.path.join(C.WORK, "sea7_gedtm.npy"))[1:-1, 1:-1]
    sea10 = np.repeat(np.repeat(sea_dem[:-1, :-1], 2, 0), 2, 1)[:H, :W]
    # Only where the satellite does not clearly show ground: sand spits move and are narrower than the DEM's sea mask.
    sea = (lab == big) | (ndi.binary_erosion(sea10, iterations=6, border_value=1) & ((nir < 900) | cloud | ~valid))
    # The mapped coastline settles what lies offshore: beyond 300 m only bright ground (new harbour fill) can be land.
    aoi = shapely.transform(shapely.segmentize(shapely.box(*C.AOI_LL), 0.02), lambda p: np.stack(G.to_tm.transform(p[:, 0], p[:, 1]), 1)).buffer(-600)
    coast = [g.buffer(12) for _, t, g in d["lines"] + d["areas"] if t.get("natural") == "coastline"]
    lab5, _ = ndi.label(ras([aoi]) & ~ras(coast)); osm_sea = lab5 == np.bincount(lab5[(lab == big) & (lab5 > 0)]).argmax()
    fill = ndi.binary_erosion(osm_sea, iterations=30, border_value=1) & ~sea & ((nir < 900) | cloud); sea |= fill
    log("mapped sea km2 %.0f, filled offshore %.2f km2" % (osm_sea.sum() / 1e4, fill.sum() / 1e4))
    water = keep[lab] | sea
    log("components kept", int(keep.sum()), "sea px", int(sea.sum()))

    # --- sub-pixel edge: half level between local land and local water in the near infrared -------------
    hi = ndi.maximum_filter(ndi.uniform_filter(np.where(water, 0, nir), 3), 7)
    lo = np.where(water, nir, 1e5); lo = np.minimum(ndi.minimum_filter(lo, 7), 700)
    f = np.clip((hi - nir) / np.maximum(hi - lo, 300), 0, 1)
    zone = ndi.binary_dilation(water, iterations=2)
    core = ndi.binary_erosion(water, iterations=2, border_value=1)
    f = np.where(zone, f, 0); f[core] = 1; f[sea & (sea10 | cloud | ~valid)] = 1
    # natural lakes keep their mapped extent: summer reeds and floating plants hide the water from NDWI
    lake_only = o_lake & ~ndi.binary_dilation(o_res, iterations=2)
    # ... but bright bare ground is ground: bars wander over the outline that was once mapped, and margins dry out
    lake_only &= ~((load("red") > 950) & (ndwi < 0.02))
    f = np.maximum(f, ndi.gaussian_filter(lake_only.astype("f4"), 0.7) * (ndwi > -0.45) * lake_only)
    # ships at anchor look like tiny islands: drop land specks inside the sea unless OSM maps a pier or breakwater there
    built = [g.buffer(15) for _, t, g in d["lines"] + d["areas"] if t.get("man_made") in ("pier", "breakwater", "groyne") or t.get("natural") == "coastline"]
    lab4, n4 = ndi.label(f < 0.5); sz4 = np.bincount(lab4.ravel()); sz4[0] = 0
    ring = ndi.binary_dilation(ndi.binary_erosion(sea, iterations=1, border_value=1), iterations=1)
    solid = np.unique(lab4[ras(built) | ~ndi.binary_dilation(ring, iterations=6)]); ship = (sz4 > 0) & (sz4 < 600); ship[solid] = False
    solid_ = np.zeros(n4 + 1, bool); solid_[np.unique(lab4[ras(built)])] = True
    box = ndi.find_objects(lab4); long_ = np.zeros(n4 + 1, bool)                   # sand bars cut off by an outlet are small too, but no ship is 450 m long
    for i in np.nonzero(ship)[0]:
        long_[i] = max(box[i - 1][0].stop - box[i - 1][0].start, box[i - 1][1].stop - box[i - 1][1].start) > 45
    log("bars and islets kept: %d, pixels %s" % (long_.sum(), sz4[long_].tolist())); ship &= ~long_
    dark = np.bincount(lab4.ravel(), nir.ravel()) / np.maximum(sz4, 1) < 520                          # "land" as dark as water, inside the mapped sea
    out_ = np.bincount(lab4[osm_sea].ravel(), minlength=n4 + 1) > 0.95 * np.maximum(sz4, 1); fake = dark & out_ & (sz4 > 0); fake[0] = False; ship |= fake
    log("dark patches removed from the mapped sea: %d, %.2f km2" % (fake.sum(), sz4[fake].sum() / 1e4))
    f[ndi.binary_dilation(ship[lab4], iterations=2)] = 1; sea |= ship[lab4]
    f[((sz4 > 0) & (sz4 <= 4) & ~solid_)[lab4]] = 1                                 # boats and pontoons on lakes
    # rows of floating fish cages and smooth streaks darken or tint the water enough to miss the index, yet no pixel is as bright as ground
    top = ndi.maximum(nir, lab4, np.arange(n4 + 1)); wet = (sz4 > 0) & (top < 1000) & ~solid_; wet[0] = False
    f[ndi.binary_dilation(wet[lab4], iterations=2) & (nir < 1000)] = 1
    log("enclosed patches without any ground signal turned into water: %d, %.2f km2" % (wet.sum(), sz4[wet].sum() / 1e4))
    log("specks removed from the sea (ships):", int(ship.sum()))
    port_shore(f, d)
    np.save(os.path.join(C.WORK, "water10.npy"), (f * 255).astype("u1"))
    w10 = f > 0.5
    frac = lambda a, b: round(float((a & b).sum() / max(1, a.sum())), 3)
    log("OSM lake area seen as water by the satellite %.3f, reservoirs %.3f, rivers %.3f" % (frac(o_lake, water), frac(o_res, water), frac(o_river, water)))

    # --- kinds: 1 sea, 2 standing water, 3 river ----------------------------------------------------------
    lab2, n2 = ndi.label(w10 | o_river)
    sea_id = np.bincount(lab2[sea & w10].ravel()).argmax()
    kind = np.zeros((H, W), "u1"); kind[w10] = 2; kind[w10 & (sea | (lab2 == sea_id))] = 1
    river = ndi.binary_dilation(o_river, iterations=2) & (w10 | o_river)
    kind[river] = 3
    # river mouths: whatever lies seaward of the satellite coast stays sea
    kind[(kind == 3) & ndi.binary_erosion(sea, iterations=8)] = 1
    # Mapped rivers carry the connection to the sea far inland, but not its level. A piece cut off from the open
    # sea that the radar saw standing higher is a lake behind a weir if one is mapped there, else a backwater.
    cop = np.load(os.path.join(C.WORK, "cop7.npy"))[1:-1, 1:-1]
    part, _ = ndi.label(kind == 1, structure=np.ones((3, 3))); size = np.bincount(part.ravel()); size[0] = 0; open_sea = int(size.argmax()); moved = []
    for i, sl in enumerate(ndi.find_objects(part), 1):
        if i == open_sea: continue
        m = part[sl] == i; rr, cc = np.nonzero(m); h = float(np.nanmedian(cop[(rr + sl[0].start) // 2, (cc + sl[1].start) // 2]))
        if h > 0.6:
            kind[sl][m] = 2 if (o_lake | o_res)[sl][m].mean() > 0.5 else 3; moved.append((round(len(rr) / 1e4, 3), round(h, 1), int(kind[sl][m][0])))
    log("inland pieces that are not sea: %d; km2, level, kind of the largest: %s" % (len(moved), sorted(moved, reverse=True)[:5]))
    del part
    np.save(os.path.join(C.WORK, "waterkind10.npy"), kind)
    levels(d, kind)


def levels(d, kind):
    """Put sea, lakes, rivers, quays and missing dams into the terrain (20 m posts): dem7_raw.npy -> dem7.npy."""
    raw = np.load(os.path.join(C.WORK, "dem7_raw.npy")); cop = np.load(os.path.join(C.WORK, "cop7.npy"))[1:-1, 1:-1]
    a = raw[1:-1, 1:-1]
    hh, ww = a.shape
    # posts sit on pixel corners: a post is wet if any of its four 10 m neighbours is
    pad = np.pad(kind, 1, mode="edge")
    corner = np.maximum.reduce([pad[1:-1:2, 1:-1:2], pad[0:-2:2, 1:-1:2], pad[1:-1:2, 0:-2:2], pad[0:-2:2, 0:-2:2]])
    k20 = np.zeros((hh, ww), "u1"); m = corner[:hh, :ww]; k20[:m.shape[0], :m.shape[1]] = m; k20[-1] = k20[-2]; k20[:, -1] = k20[:, -2]
    T20 = from_origin(I.WEST - 10, I.NORTH + 10, 20, 20); post = lambda key: rasterize([(p[key], 1) for p in harbours if not p[key].is_empty], (hh, ww), transform=T20, dtype="u1").astype(bool)
    harbours = ports(d); quay, mound = post("paved"), post("rock"); k20[quay | mound] = 0
    out = np.where(np.isnan(a), 0, a).astype("f4")
    out = np.where(k20 != 1, np.maximum(out, 0.4), out)                            # no dry land below the sea here
    out[k20 == 1] = 0
    out[quay] = np.maximum(out[quay], QUAY); out[mound] = np.maximum(out[mound], MOUND)
    still = k20 == 2; dry = k20 == 0
    bare = np.where(np.isnan(a), 0, a); cop = np.where(np.isnan(cop), bare, cop)
    lake, lev, radar, notes = lake_levels(kind, cop, bare, k20 > 0); still &= lake > 0
    out[still] = lev[lake[still]]
    # The terrain model stands 2-3 m too high on some flat lake shores. Bare ground cannot lie above the surface the radar saw.
    away, (yy, xx) = ndi.distance_transform_edt(~still, return_indices=True); top = np.maximum(cop, out[yy, xx] + 0.25); del yy, xx
    drop = np.where(dry & (away < 10), np.minimum(top - out, 0) * np.clip(1 - (away - 2) / 8, 0, 1), 0).astype("f4"); del away
    drop = np.where(dry, ndi.gaussian_filter(drop, 1.5) / np.maximum(ndi.gaussian_filter(dry.astype("f4"), 1.5), 1e-3), 0); out += drop; del top   # smoothed, or radar noise would roughen the shore
    dams = missing_dams(out, lake, lev, bare, dry, d)
    # banks stand above the water they hold; this also keeps thin dams between two levels
    near = ndi.maximum_filter(np.where(still, out, -1e4), 3); rim = dry & (near > -1e3); low = rim & (out < near + 0.25); out[low] = near[low] + 0.25
    # rivers: smoothed lower envelope, so the surface descends without steps
    rv = k20 == 3
    env = ndi.minimum_filter(np.where(rv, np.minimum(out, np.nan_to_num(cop, nan=1e4)), 1e4), 5)
    wgt = (env < 1e4).astype("f4"); num_ = ndi.gaussian_filter(np.where(env < 1e4, env, 0), 5); den = ndi.gaussian_filter(wgt, 5)
    out[rv] = np.maximum(num_[rv] / np.maximum(den[rv], 1e-4), 0.05)
    # a reservoir that rose since the radar flights also drowned the river that ran into it, but not the one below its dam
    drowned = 0
    for i in np.nonzero((lev > np.nan_to_num(radar, nan=-99) + 1) & (np.bincount(lake.ravel(), minlength=len(lev)) > 100))[0]:
        rr, cc = np.nonzero(lake == i); q = (slice(max(0, rr.min() - 300), rr.max() + 301), slice(max(0, cc.min() - 300), cc.max() + 301)); m = lake[q] == i
        floor = radar[i] if radar[i] == radar[i] else np.percentile(np.nan_to_num(a[q])[m], 5)
        may = rv[q] & (out[q] < lev[i]) & (out[q] > floor - 2); hit = ndi.binary_propagation(ndi.binary_dilation(m, structure=np.ones((3, 3))) & may, mask=may, structure=np.ones((3, 3))); out[q][hit] = lev[i]; drowned += int(hit.sum())
    # calm DEM noise on the plains, where a metre of ripple would show under low sun
    slope = np.hypot(*np.gradient(ndi.gaussian_filter(out, 2), 20))
    flat = np.clip(1 - slope / 0.035, 0, 1) * (k20 == 0)
    out = out + (ndi.gaussian_filter(out, 1.6) - out) * ndi.gaussian_filter(flat, 1)
    out[k20 == 1] = 0
    full = raw.copy(); full[1:-1, 1:-1] = out; full[0], full[-1] = full[1], full[-2]; full[:, 0], full[:, -1] = full[:, 1], full[:, -2]
    np.save(os.path.join(C.WORK, "dem7.npy"), full)
    dd = (out - a)[k20 == 0]
    log("levels: lakes %d, river posts %d, of them drowned by risen reservoirs %d; banks raised %d, lowered towards the radar surface by more than 1 m %d; dry land change mean %.2f m, p99 %.2f m" % (len(np.unique(lake[still])), rv.sum(), drowned, low.sum(), (drop < -1).sum(), dd.mean(), np.percentile(np.abs(dd), 99)))
    log("dams put back (name, position, lake level, height, posts):")
    for v in dams: log("  ", v)
    log("lakes: ha, radar 2011-2015, level from the 2026 outline, used:")
    for v in notes[:24]: log("  ", v)


if __name__ == "__main__":
    levels(osm(), np.load(os.path.join(C.WORK, "waterkind10.npy"))) if sys.argv[1:] == ["levels"] else main()
