"""Skylines computed without any of the app's data or code: Copernicus GLO-30, geodesics on WGS84,
curvature with standard refraction. tools/skyline.mjs renders the same views in the app and compares."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import rasterio
from pyproj import Geod, Proj
from scipy import ndimage as ndi
import config as C, grid as G

VIEWS = [dict(name="samsun_bay", lon=36.43, lat=41.37, alt=60, azimuth=225, fov=32, pitch=3), dict(name="delta_to_nebiyan", lon=36.06, lat=41.60, alt=40, azimuth=200, fov=32, pitch=3),
         dict(name="ladik_to_akdag", lon=36.012, lat=40.914, alt=930, azimuth=205, fov=40, pitch=8), dict(name="vezirkopru_to_kunduz", lon=35.47, lat=41.15, alt=700, azimuth=268, fov=30, pitch=2)]


def main():
    tiles = []
    for p in G.cache("dem", "cop_*.tif"):
        with rasterio.open(p) as s:
            tiles.append((s.bounds, s.transform, s.read(1)))
    geod = Geod(ellps="WGS84"); tm = Proj("EPSG:5256"); out = []
    dist = np.concatenate([np.arange(150, 8000, 20), np.arange(8000, 30000, 30), np.arange(30000, 110000, 60)]).astype("f8")
    for v in VIEWS:
        half = np.degrees(np.arctan(np.tan(np.radians(v["fov"] / 2)) * 16 / 9)) + 2.5; step = 0.05
        az = np.arange(v["azimuth"] - half, v["azimuth"] + half, step); prof = []; far = []
        for a in az:
            lo, la, _ = geod.fwd(np.full(len(dist), v["lon"]), np.full(len(dist), v["lat"]), np.full(len(dist), a), dist); h = np.zeros(len(dist))
            for b, tr, d in tiles:
                m = (lo >= b.left) & (lo < b.right) & (la > b.bottom) & (la <= b.top)
                if m.any():
                    h[m] = ndi.map_coordinates(d, [(la[m] - b.top) / tr.e - 0.5, (lo[m] - b.left) / tr.a - 0.5], order=1, mode="nearest")
            el = np.degrees(np.arctan2(h - v["alt"] - dist ** 2 * (1 - 0.13) / (2 * 6371000), dist)); k = int(el.argmax()); prof.append(round(float(el[k]), 4)); far.append(dist[k])
        conv = tm.get_factors(v["lon"], v["lat"]).meridian_convergence
        out.append(dict(**v, grid=round(v["azimuth"] - conv, 4), start=round(float(az[0]), 4), step=step, profile=prof)); print(v["name"], "convergence %.3f" % conv, "horizon at %.0f..%.0f km" % (min(far) / 1000, max(far) / 1000), "elevation %.2f..%.2f" % (min(prof), max(prof)))
    json.dump(out, open(os.path.join(C.ROOT, "tests", "fixtures", "skyline.json"), "w"))


if __name__ == "__main__":
    main()
