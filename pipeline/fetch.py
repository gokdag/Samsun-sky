"""Download raw open data into data-cache/ (idempotent, resumable).

usage: python -I pipeline/fetch.py {osm|dem|chm|s2|landcover|sea|buildings|heights|validation|people} [...]
"""
import concurrent.futures as cf, json, math, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C
import numpy as np
import rasterio
from rasterio.windows import from_bounds, Window
from rasterio.warp import transform_bounds

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES",
                  GDAL_HTTP_MAX_RETRY="6", GDAL_HTTP_RETRY_DELAY="2", VSI_CACHE="TRUE", GDAL_CACHEMAX="512")
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.0f}s]", *a, flush=True)


def curl(url, path, data=None):
    """Download to path; a .part file keeps partial results out of the cache."""
    if os.path.exists(path):
        return "cached"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    cmd = ["curl", "-sL", "--fail", "--retry", "6", "--retry-delay", "3", "-C", "-", "-A", C.UA, "-o", path + ".part", url]
    if data:
        cmd = cmd[:-1] + ["-H", "Content-Type: application/json", "-d", data, url]
        cmd.remove("-C"); cmd.remove("-")
    r = subprocess.run(cmd)
    if r.returncode == 22:
        return "missing"
    if r.returncode:
        raise RuntimeError(f"curl {r.returncode} {url}")
    os.replace(path + ".part", path)
    return f"{os.path.getsize(path) / 1e6:.1f} MB"


def pool(fn, jobs, n):
    with cf.ThreadPoolExecutor(n) as ex:
        futs = {ex.submit(fn, *j): j for j in jobs}
        for f in cf.as_completed(futs):
            log(*futs[f][:1], f.result())


def window_to_tif(url, bounds, path, bounds_crs=None, decimate=1, bands=None):
    """Copy a (lon/lat or native) window of a remote COG into a local GeoTIFF."""
    if os.path.exists(path):
        return "cached"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with rasterio.open("/vsicurl/" + url) as s:
        b = transform_bounds(bounds_crs, s.crs, *bounds, densify_pts=41) if bounds_crs else bounds
        w = from_bounds(*b, transform=s.transform).round_offsets().round_lengths()
        try:
            w = w.intersection(Window(0, 0, s.width, s.height))
        except rasterio.errors.WindowError:
            return "outside"
        h, wd = max(1, int(w.height // decimate)), max(1, int(w.width // decimate))
        idx = bands or list(range(1, s.count + 1))
        a = s.read(idx, window=w, out_shape=(len(idx), h, wd))
        t = s.window_transform(w) * rasterio.Affine.scale(w.width / wd, w.height / h)
        prof = dict(driver="GTiff", width=wd, height=h, count=len(idx), dtype=a.dtype, crs=s.crs, transform=t,
                    nodata=s.nodata, tiled=True, compress="deflate", predictor=3 if a.dtype.kind == "f" else 2, BIGTIFF="IF_SAFER")
    with rasterio.open(path + ".part", "w", **prof) as d:
        d.write(a)
    os.replace(path + ".part", path)
    return f"{a.shape} {os.path.getsize(path) / 1e6:.1f} MB"


def quadkey(x, y, z):
    return "".join(str(((x >> i) & 1) + 2 * ((y >> i) & 1)) for i in range(z - 1, -1, -1))


def dem():
    d = os.path.join(C.CACHE, "dem")
    jobs = [(f"cop N{la} E{lo}", C.URL["cop"].format(lat=la, lon=lo), f"{d}/cop_N{la}_E{lo:03d}.tif") for la in (40, 41) for lo in range(34, 38)]
    ge = C.URL["gedtm"]
    wins = [("gedtm core W", ge, (34.0, 40.3, 36.0, 42.2), f"{d}/gedtm_core_w.tif"), ("gedtm core E", ge, (36.0, 40.3, 38.1, 42.2), f"{d}/gedtm_core_e.tif")]
    with cf.ThreadPoolExecutor(6) as ex:
        fs = [ex.submit(lambda j: (j[0], curl(j[1], j[2])), j) for j in jobs]
        fs += [ex.submit(lambda j: (j[0], window_to_tif(j[1], j[2], j[3])), j) for j in wins]
        fs += [ex.submit(lambda: ("gedtm region 240 m", window_to_tif(ge, (31.6, 37.9, 40.4, 44.4), f"{d}/gedtm_region.tif", decimate=8)))]
        for f in cf.as_completed(fs):
            log(*f.result())


def chm():
    z, n = 10, 1024
    def t(lon, lat):
        return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    (x0, y0), (x1, y1) = t(C.AOI_LL[0], C.AOI_LL[3]), t(C.AOI_LL[2], C.AOI_LL[1])
    jobs = [(quadkey(x, y, z), C.URL["chm"].format(q=quadkey(x, y, z)), os.path.join(C.CACHE, "chm", quadkey(x, y, z) + ".tif"))
            for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    pool(lambda q, u, p: curl(u, p), jobs, 5)


def s2(*dates):
    d = os.path.join(C.CACHE, "s2")
    os.makedirs(d, exist_ok=True)
    jobs = []
    for day in dates or C.S2_DATES[:1]:
        sj = f"{d}/stac_{day}.json"
        q = json.dumps(dict(collections=["sentinel-2-l2a"], bbox=[34.6, 40.6, 37.5, 41.95], datetime=f"{day}T00:00:00Z/{day}T23:59:59Z", limit=60))
        curl(C.URL["stac"], sj, data=q)
        best = {}
        for f in json.load(open(sj))["features"]:          # keep the fullest granule per MGRS tile
            p = f["properties"]; g = p["grid:code"][5:]
            if g in C.S2_TILES and (g not in best or p["s2:nodata_pixel_percentage"] < best[g]["properties"]["s2:nodata_pixel_percentage"]):
                best[g] = f
        for g, f in best.items():
            for b in ("red", "green", "blue", "nir", "scl"):
                jobs.append((f"{day} {g} {b}", f["assets"][b]["href"], C.AOI_LL, f"{d}/{day}_{g}_{b}.tif", "EPSG:4326"))
    pool(lambda n, u, bb, p, c: window_to_tif(u, bb, p, c), jobs, 8)


def landcover():
    d = os.path.join(C.CACHE, "landcover")
    jobs = [(f"worldcover E{lo}", C.URL["worldcover"].format(lat=la, lon=lo), (max(lo, 34.0), 40.3, min(lo + 3, 38.1), 42.0), f"{d}/worldcover_N{la}E{lo:03d}.tif")
            for la, lo in ((39, 33), (39, 36))]
    pool(lambda n, u, b, p: window_to_tif(u, b, p), jobs, 4)
    # Regional Sentinel-2 composite for the far horizon (about 80 m).
    jobs = [(f"wc-s2 N{la} E{lo}", C.URL["wc_s2"].format(lat=la, lon=lo), (lo, la, lo + 1, la + 1), f"{d}/wcs2_N{la}E{lo:03d}.tif") for la in range(38, 45) for lo in range(32, 40)]
    def one(n, u, b, p):
        try:
            return window_to_tif(u, b, p, decimate=8)
        except rasterio.errors.RasterioIOError:
            return "no tile (open sea)"
    pool(one, jobs, 10)
    # Copernicus HRL dominant leaf type: broadleaved / coniferous, exported directly in EPSG:5256 at 10 m.
    from pyproj import Transformer
    w, s, e, n = transform_bounds("EPSG:4326", C.CRS, *C.AOI_LL, densify_pts=41)
    w, s, e, n = (math.floor(w / 5120) * 5120, math.floor(s / 5120) * 5120, math.ceil(e / 5120) * 5120, math.ceil(n / 5120) * 5120)
    jobs = []
    for i, x in enumerate(np.arange(w, e, 40960)):
        for j, y in enumerate(np.arange(s, n, 40960)):
            u = f"{C.URL['dlt']}?bbox={x},{y},{x + 40960},{y + 40960}&bboxSR=5256&imageSR=5256&size=4096,4096&format=tiff&pixelType=U8&interpolation=RSP_NearestNeighbor&f=image"
            jobs.append((f"leaf type {i},{j}", u, f"{d}/dlt_{int(x)}_{int(y)}.tif"))
    pool(lambda n_, u, p: curl(u, p), jobs, 4)


def sea():
    d = os.path.join(C.CACHE, "sea")
    u = f"{C.URL['emodnet']}?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=emodnet__mean_2022&format=image/tiff&subset=Lat(40.8,43.0)&subset=Long(34.0,38.5)"
    log("emodnet bathymetry", curl(u, f"{d}/emodnet.tif"))


def heights():
    """World Settlement Footprint 3D (DLR): mean building height at 90 m, read as a window of the global COG."""
    log("WSF 3D building height", window_to_tif(C.URL["wsf3d"], C.AOI_LL, os.path.join(C.CACHE, "buildings", "wsf3d_height.tif"), bounds_crs="EPSG:4326"))


def osm():
    log("OpenStreetMap extract", curl(C.URL["osm"], os.path.join(C.CACHE, "osm", "turkey-latest.osm.pbf")))


def validation():
    """Independent references that are never used to build the world."""
    d = os.path.join(C.CACHE, "validation")
    log("JRC surface water", curl(C.URL["gsw"], f"{d}/gsw_occurrence.tif"))
    z, n = 11, 2048
    f = lambda lon, lat: (int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))
    (x0, y0), (x1, y1) = f(34.8, 41.8), f(37.2, 40.76)
    pool(lambda k, u, p: curl(u, p), [(f"srtm {x},{y}", C.URL["terrarium"].format(z=z, x=x, y=y), f"{d}/terrarium/{z}_{x}_{y}.png") for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)], 8)


def buildings():
    """Overture building footprints (OpenStreetMap + Microsoft ML), via the release's spatial index."""
    import duckdb, urllib.request
    from urllib.parse import urljoin
    out = os.path.join(C.CACHE, "buildings", "overture_buildings.parquet")
    if os.path.exists(out):
        return log("buildings cached")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    base = f"https://stac.overturemaps.org/{C.OVERTURE}/buildings/building/collection.json"
    get = lambda u: json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": C.UA}), timeout=60))
    b = C.AOI_LL
    with cf.ThreadPoolExecutor(24) as ex:
        items = list(ex.map(lambda l: get(urljoin(base, l["href"])), [l for l in get(base)["links"] if l["rel"] == "item"]))
    files = [i["assets"]["aws"]["href"] for i in items if i["bbox"][0] < b[2] and i["bbox"][2] > b[0] and i["bbox"][1] < b[3] and i["bbox"][3] > b[1]]
    log("parquet parts covering Samsun:", len(files))
    c = duckdb.connect()
    c.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET threads=8;")
    c.execute(f"""COPY (SELECT id, ST_AsWKB(geometry) AS wkb, height, num_floors, roof_shape, class, subtype, names.primary AS name, sources[1].dataset AS source
                  FROM read_parquet({files!r}) WHERE bbox.xmin < {b[2]} AND bbox.xmax > {b[0]} AND bbox.ymin < {b[3]} AND bbox.ymax > {b[1]})
                  TO '{out}.part' (FORMAT parquet, COMPRESSION zstd)""")
    os.replace(out + ".part", out)
    log("buildings", c.execute(f"SELECT source, count(*), count(height), count(num_floors) FROM '{out}' GROUP BY 1").fetchall())


def people():
    """Bodies for the match in the stadium: base mesh, targets and rigs that come with MPFB, and MakeHuman's asset pack. All of it is CC0."""
    import hashlib, zipfile
    d = os.path.join(C.CACHE, "makehuman")
    commit, inside = C.MPFB, "src/mpfb/data/"
    tree = f"{d}/tree-{commit[:8]}.json"
    curl(f"https://api.github.com/repos/makehumancommunity/mpfb2/git/trees/{commit}?recursive=1", tree)
    want = re.compile(r"(3dobjs/base\.obj|mesh_metadata/basemesh_vertex_groups\.json|rigs/standard/[\w.-]+|targets/"
                      r"(cheek|chin|ears|expression|eyebrows|eyes|forehead|hands|head|macrodetails|mouth|neck|nose|torso)(/[\w-]+)*/[\w.-]+)")
    with open(tree) as t:
        files = {f["path"][len(inside):]: f["sha"] for f in json.load(t)["tree"] if f["type"] == "blob" and want.fullmatch(f["path"][len(inside):] if f["path"].startswith(inside) else "")}

    def one(name, sha):
        path = f"{d}/data/{name}"
        curl(f"https://raw.githubusercontent.com/makehumancommunity/mpfb2/{commit}/{inside}{name}", path)
        with open(path, "rb") as f:
            body = f.read()
        if hashlib.sha1(b"blob %d\0" % len(body) + body).hexdigest() != sha:
            os.remove(path)
            raise RuntimeError(f"{name} is not the file of commit {commit}")
        return "ok"
    with cf.ThreadPoolExecutor(12) as ex:
        log("MPFB data files", len(list(ex.map(one, files, files.values()))))
    pack = f"{d}/makehuman_system_assets_cc0.zip"
    log("MakeHuman system assets", curl(C.URL["makehuman"], pack))
    n = 0
    with zipfile.ZipFile(pack) as z:
        for m in z.infolist():
            if re.fullmatch(r"(hair|eyebrows|eyelashes|eyes|teeth|skins)(/[\w-]+)*/[\w.-]+", m.filename):
                z.extract(m, f"{d}/assets")
                n += 1
    log("files of the pack", n)


if __name__ == "__main__":
    globals()[sys.argv[1]](*sys.argv[2:])
    log("done", sys.argv[1:])
