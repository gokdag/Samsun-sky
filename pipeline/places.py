"""Place names, landmarks and the overview map for the interface.

Every name and position comes from OpenStreetMap, every elevation from the terrain model.
Output: public/data/places.json and public/data/map.webp
"""
import io, json, os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import shapely
from PIL import Image
from scipy import ndimage as ndi
from shapely.geometry import LineString, Point
from shapely.ops import linemerge, unary_union
import config as C, grid as G, imagery as I, own, tiles as T

T0 = time.time()
DISTRICTS = ["19 Mayıs", "Alaçam", "Asarcık", "Atakum", "Ayvacık", "Bafra", "Canik", "Çarşamba", "Havza", "İlkadım", "Kavak", "Ladik", "Salıpazarı", "Tekkeköy", "Terme", "Vezirköprü", "Yakakent"]
RANK = dict(city=0, town=1, suburb=3, quarter=4, village=4, neighbourhood=5, hamlet=6, isolated_dwelling=7)
# Spellings used by the Ramsar and UNESCO lists of the delta's lakes where OpenStreetMap differs.
FIX = {"Gernek Gölü": "Cernek Gölü", "Balıklı Göl": "Balık Gölü", "Vezirköprü Şahinkaya Kanyonu": "Şahinkaya Kanyonu", "Çakalli Han": "Çakallı Han", "Kavak Ortaköy Şelalesi": "Ortaköy Şelalesi"}
# Unnamed in OpenStreetMap. Both lists name Karaboğaz as the one large lake west of the river; this is the largest lake there.
UNNAMED = [("Karaboğaz Gölü", 35.784, 41.661)]
SKIP = {"Boats for canyon", "the end of the road", "Sulama Göleti"}
SAT = np.array([[0.8883, 0.3373, -0.2256], [-0.0420, 0.8010, 0.2410], [-0.0055, -0.4084, 1.4138]])


def main():
    d = pickle.load(open(os.path.join(C.WORK, "osm.pkl"), "rb"))
    dem = np.load(os.path.join(C.WORK, "dem_final7.npy"), mmap_mode="r")
    zone = {t["name"]: g for _, t, g in d["areas"] if t.get("boundary") == "administrative" and t.get("admin_level") == "6" and t.get("name") in DISTRICTS}
    assert len(zone) == 17, sorted(set(DISTRICTS) - set(zone))
    prov = unary_union([g.buffer(5) for g in zone.values()]).buffer(-5)
    near = prov.buffer(6000); shapely.prepare(near); shapely.prepare(prov)

    def elev(e, n):
        x, y = (e - (I.WEST - 20)) / 20, (I.NORTH + 20 - n) / 20
        return float(ndi.map_coordinates(dem, [[y], [x]], order=1, mode="nearest")[0])

    def world(e, n):
        return round(e - C.ORIGIN_E), round(C.ORIGIN_N - n)

    out, seen = [], set()

    def add(name, kind, e, n, rank, **k):
        name = FIX.get(name, name)
        if name in SKIP or kind != "landmark" and name in famous:
            return
        key = (name, kind, round(e / 400), round(n / 400))
        if not name or key in seen or not near.contains(Point(e, n)):
            return
        seen.add(key); x, z = world(e, n)
        out.append(dict(n=name, k=kind, x=x, z=z, y=round(elev(e, n), 1), r=rank, **k))

    famous = {q[0] for q in own.NAMED}
    for name, x, z, h, r in own.NAMED:
        add(name, "landmark", x + C.ORIGIN_E, C.ORIGIN_N - z, r, h=h)
    for _, t, (lo, la) in d["points"]:
        e, n = G.to_tm.transform(lo, la)
        p = t.get("place")
        if p in RANK and t.get("name"):
            add(t["name"].replace(" Mah.", ""), "place", e, n, RANK[p])
        elif t.get("natural") in ("peak", "hill") and t.get("name"):
            try:
                h = float(str(t.get("ele", "")).replace(",", ".").replace("m", ""))
            except ValueError:
                h = None
            add(t["name"], "peak", e, n, 2 if (h or 0) > 1200 else 4, **({"ele": round(h, 1)} if h else {}))
        elif t.get("natural") in ("cape", "beach", "cave_entrance", "waterfall", "bay") and t.get("name") or t.get("tourism") == "attraction" and t.get("name"):
            add(t["name"], "sight", e, n, 4)
    for name, g in zone.items():
        c = [p for p in out if p["k"] == "place" and p["n"] == name and p["r"] <= 1]
        if not c:
            q = g.representative_point(); add(name, "place", q.x, q.y, 2)
    lakes = [(t, g) for _, t, g in d["areas"] if t.get("natural") == "water" and t.get("name") and g.area > 3e4 and near.intersects(g)]
    for name, lo, la in UNNAMED:
        q = Point(*G.to_tm.transform(lo, la)); g = min((g for _, t, g in d["areas"] if t.get("natural") == "water" and not t.get("name") and g.area > 1e6), key=lambda g: g.distance(q))
        assert g.distance(q) < 500; lakes.append((dict(name=name), g))
    lakes = [(t, g) for t, g in lakes if not t["name"].endswith((" Deresi", " Çayı", "Irmağı", "ırmak"))]   # wide river reaches: the rivers are listed as lines
    for t, g in sorted(lakes, key=lambda v: -v[1].area):
        q = g.representative_point(); a = g.area / 1e6
        add(t["name"], "water", q.x, q.y, 1 if a > 5 else 3 if a > 0.5 else 5, km2=round(a, 2))
    for _, t, g in d["lines"]:
        if t.get("waterway") == "dam" and t.get("name") and len(t["name"]) > 4:
            q = g.interpolate(0.5, normalized=True); add(t["name"], "dam", q.x, q.y, 3)
    for coll in ("areas", "lines"):
        for _, t, g in d[coll]:
            if t.get("aeroway") == "aerodrome" and t.get("name"):
                q = g.centroid; add(t["name"], "airport", q.x, q.y, 2)
    for _, t, g in d["areas"]:
        if t.get("boundary") == "protected_area" and t.get("name") and g.area > 5e5:
            q = g.representative_point(); add(t["name"], "nature", q.x, q.y, 3, km2=round(g.area / 1e6, 1))

    # named rivers, merged and simplified: used for labels, "nearest river" and the overview map
    by = {}
    for _, t, g in d["lines"]:
        if t.get("waterway") in ("river", "stream") and t.get("name") and near.intersects(g):
            by.setdefault(t["name"].replace("Irmağı", "Irmağı"), []).append(g)
    rivers = []
    for name, gs in by.items():
        u = unary_union(gs); m = linemerge(u) if u.geom_type != "LineString" else u
        parts = [p for p in (m.geoms if hasattr(m, "geoms") else [m]) if p.length > 1500]
        inside = sum(p.intersection(prov).length for p in parts)
        if inside < 9000:
            continue
        for p in parts:
            q = p.simplify(45); xy = np.asarray(q.coords)
            rivers.append(dict(n=name, km=round(inside / 1000, 1), l=[int(v) for e, n in xy for v in world(e, n)]))
    rivers.sort(key=lambda r: -r["km"])

    def ring(g, tol):
        g = g.simplify(tol); ps = g.geoms if hasattr(g, "geoms") else [g]
        return [[int(v) for e, n in p.exterior.coords for v in world(e, n)] for p in ps if p.area > 2e5]

    # overview map, 80 m per pixel: the colour tiles of the world shaded by its own terrain
    b = prov.bounds; m = 16000; res = 80.0
    c0, r0 = int((b[0] - m - C.E_MIN) // res), int((C.N_MAX - b[3] - m) // res); W, H = int((b[2] - b[0] + 2 * m) // res), int((b[3] - b[1] + 2 * m) // res)
    lin, z = np.zeros((H, W, 3), "f4"), np.zeros((H, W), "f4")

    def paste(dst, src, tx, ty, n):
        y, x = ty * n - r0, tx * n - c0; ya, yb, xa, xb = max(0, y), min(H, y + n), max(0, x), min(W, x + n)
        if ya < yb and xa < xb:
            dst[ya:yb, xa:xb] = src[ya - y:yb - y, xa - x:xb - x]
    for ty in range(r0 // 512, (r0 + H) // 512 + 1):
        for tx in range(c0 // 512, (c0 + W) // 512 + 1):
            data, a, _ = T.get("COL", 4, tx, ty); v = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), "f4") / 255
            paste(lin, np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4) * a, tx, ty, 512)
            paste(z, ndi.zoom(T.decode_height(T.get("HGT", 4, tx, ty))[1:258, 1:258], 2, order=1)[:512, :512], tx, ty, 512)
    for ty in range(r0 // 256, (r0 + H) // 256 + 1):
        for tx in range(c0 // 256, (c0 + W) // 256 + 1):
            h5 = T.get("HGT", 5, tx, ty)
            if h5:
                paste(z, T.decode_height(h5)[1:257, 1:257], tx, ty, 256)
    rgb = np.maximum(lin @ SAT.T.astype("f4"), 0.002)
    shade = G.hillshade(ndi.gaussian_filter(z, 0.6), res, az=315, el=42, z=1.5).astype("f4") / 255
    rgb *= (0.4 + 0.6 * shade / np.sin(np.radians(42)))[..., None]
    x = 1.18 * (1 - np.exp(-rgb * 5.2))
    img = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.clip(x, 0, 1) ** (1 / 2.4) - 0.055)
    Image.fromarray((np.clip(img, 0, 1) * 255).astype("u1")).save(os.path.join(C.OUT, "map.webp"), quality=80, method=6)

    b = prov.bounds
    x0, z0 = world(C.E_MIN + c0 * res, C.N_MAX - r0 * res)
    j = dict(map=dict(file="map.webp", x=x0, z=z0, w=W * res, h=H * res), bounds=[*world(b[0], b[3]), *world(b[2], b[1])], province=ring(prov, 60),
             districts=[dict(n=k, r=ring(g, 120)) for k, g in sorted(zone.items())], places=sorted(out, key=lambda p: p["r"]), rivers=rivers)
    p = os.path.join(C.OUT, "places.json")
    json.dump(j, open(p, "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
    from collections import Counter
    print(f"[{time.time() - T0:.0f}s]", Counter(q["k"] for q in out), len(rivers), "river parts", f"{os.path.getsize(p) / 1e3:.0f} kB, map {os.path.getsize(os.path.join(C.OUT, 'map.webp')) / 1e3:.0f} kB")
    print([(r["n"], r["km"]) for r in {r["n"]: r for r in rivers}.values()][:16])
    print([(q["n"], q["y"], q.get("ele")) for q in out if q["k"] == "peak" and q["r"] == 2][:12])


if __name__ == "__main__":
    main()
