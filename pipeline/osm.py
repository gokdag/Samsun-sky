"""Extract the OpenStreetMap features of the Samsun region into data-cache/work/osm.pkl.

DuckDB scans the national PBF in parallel; geometry is assembled with shapely in EPSG:5256.
"""
import os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, own
import duckdb, numpy as np, shapely
from pyproj import Transformer
from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.ops import polygonize, unary_union

T0 = time.time()
log = lambda *a: print(f"[{time.time() - T0:5.0f}s]", *a, flush=True)
KEYS = ["natural", "waterway", "water", "wetland", "landuse", "highway", "railway", "aeroway", "man_made", "power", "place", "boundary",
        "leisure", "tourism", "historic", "bridge", "name", "name:tr", "name:en", "ele", "width", "lanes", "surface", "admin_level", "type",
        "population", "intermittent", "tunnel", "ref", "wikidata", "leaf_type", "amenity", "crop", "area", "embankment", "layer", "generator:source"]
SEA = ["seamark:type", "seamark:name"] + ["seamark:light:" + k for k in ("character", "colour", "group", "height", "period", "range")]


def main():
    pbf = os.path.join(C.CACHE, "osm", "turkey-latest.osm.pbf")
    os.makedirs(C.WORK, exist_ok=True)
    w, s, e, n = C.AOI_LL
    db = os.path.join(C.WORK, "osm.duckdb")
    if os.path.exists(db):
        os.remove(db)
    c = duckdb.connect(db)
    c.execute("INSTALL spatial; LOAD spatial; SET threads=10; SET memory_limit='9GB'; SET preserve_insertion_order=false;")
    c.execute(f"CREATE TABLE raw AS SELECT kind::VARCHAR AS kind, id, tags, refs, lat, lon, ref_roles, ref_types::VARCHAR[] AS ref_types FROM ST_ReadOSM('{pbf}') WHERE kind <> 'node' OR (lon BETWEEN {w} AND {e} AND lat BETWEEN {s} AND {n})")
    log("scan", c.execute("SELECT kind, count(*) FROM raw GROUP BY 1").fetchall())
    c.execute("CREATE TABLE nd AS SELECT id, lon, lat, tags FROM raw WHERE kind='node'")
    c.execute("CREATE TABLE wr AS SELECT id, unnest(refs) AS nid, generate_subscripts(refs,1) AS i FROM raw WHERE kind='way'")
    c.execute("CREATE TABLE win AS SELECT DISTINCT wr.id FROM wr JOIN nd ON nd.id=wr.nid")
    log("ways touching the region", c.execute("SELECT count(*) FROM win").fetchone())
    # Members of relevant relations are needed whole, even where they leave the region.
    c.execute("""CREATE TABLE rel AS SELECT id, tags, refs, ref_roles, ref_types FROM raw WHERE kind='relation' AND cardinality(tags) > 0
                 AND (tags['type'] IN ('multipolygon','boundary','waterway'))
                 AND EXISTS (SELECT 1 FROM (SELECT unnest(refs) r) q JOIN win ON win.id=q.r)""")
    ways = c.execute("""SELECT w.id, w.tags, w.refs FROM raw w JOIN win USING(id) WHERE w.kind='way'""").fetchall()
    nid, lon, lat = [np.array(v) for v in c.execute("SELECT id, lon, lat FROM nd ORDER BY id").fetchnumpy().values()]
    x, y = Transformer.from_crs(4326, C.CRS, always_xy=True).transform(lon, lat)
    P = np.stack([x, y], 1)
    log("nodes", len(nid), "ways", len(ways))

    def coords(refs):
        r = np.asarray(refs); k = np.searchsorted(nid, r); k[k == len(nid)] = 0
        ok = nid[k] == r
        return P[k[ok]], bool(ok.all())

    def tagd(t):
        return {k: t[k] for k in KEYS if k in t} if t else {}

    wg, lines, areas, points = {}, [], [], []
    for i, t, refs in ways:
        xy, whole = coords(refs)
        if len(xy) < 2:
            continue
        wg[i] = xy; t = tagd(t)
        if not t or not (set(t) - {"name", "layer"}):
            continue
        closed = refs[0] == refs[-1] and len(xy) >= 4 and whole
        is_area = closed and (any(k in t for k in ("natural", "landuse", "leisure", "wetland", "amenity", "tourism", "historic")) and t.get("natural") not in ("coastline", "cliff", "ridge", "tree_row")
                              or t.get("waterway") == "riverbank" or t.get("area") == "yes" or t.get("aeroway") in ("aerodrome", "apron", "terminal") or t.get("man_made") in ("pier", "breakwater"))
        (areas if is_area else lines).append((i, t, Polygon(xy) if is_area else LineString(xy)))
    for i, t, refs, roles, types in c.execute("SELECT id, tags, refs, ref_roles, ref_types FROM rel").fetchall():
        t = tagd(t)
        if t.get("type") == "waterway" or not any(k in t for k in ("natural", "landuse", "boundary", "waterway", "leisure", "wetland")):
            continue
        if "boundary" in t and t.get("admin_level") not in ("4", "6") and t["boundary"] not in ("protected_area", "national_park"):
            continue
        out = [LineString(wg[r]) for r, ro, ty in zip(refs, roles, types) if ty == "way" and r in wg and ro != "inner"]
        inn = [LineString(wg[r]) for r, ro, ty in zip(refs, roles, types) if ty == "way" and r in wg and ro == "inner"]
        if not out:
            continue
        g = unary_union(list(polygonize(unary_union(out))))
        if inn:
            g = g.difference(unary_union(list(polygonize(unary_union(inn)))))
        if not g.is_empty:
            areas.append((-i, t, g))
        elif "boundary" in t:
            lines.append((-i, dict(t, partial="1"), unary_union(out)))
    for i, lo, la, t in c.execute("SELECT id, lon, lat, tags FROM nd WHERE cardinality(tags) > 0").fetchall():
        sea = {k: t[k] for k in SEA if k in t} if str(t.get("seamark:type", "")).startswith("light") else {}; t = {**tagd(t), **sea}
        if sea or any(k in t for k in ("natural", "place", "man_made", "power", "historic", "tourism", "aeroway")):
            points.append((i, t, (lo, la)))
    areas = [(i, t, g if g.is_valid else shapely.make_valid(g)) for i, t, g in areas]
    for q in (lines, areas, points): q.sort(key=lambda r: r[0])                                    # the database answers in any order; places thrown by lot depend on it
    pickle.dump(dict(lines=lines, areas=areas, points=points, ways={i: wg[i] for i in own.WAYS if i in wg}), open(os.path.join(C.WORK, "osm.pkl"), "wb"), protocol=4)
    log("lines", len(lines), "areas", len(areas), "points", len(points))
    c.close(); os.remove(db)
    prov = [(t.get("name"), t.get("admin_level"), round(g.area / 1e6)) for _, t, g in areas if t.get("boundary") == "administrative"]
    log("administrative areas:", prov)


if __name__ == "__main__":
    main()
