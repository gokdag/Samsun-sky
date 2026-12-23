"""Raster helpers on the EPSG:5256 world grid."""
import glob, os
import config as C
import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from pyproj import Transformer

to_tm = Transformer.from_crs(4326, C.CRS, always_xy=True)
to_ll = Transformer.from_crs(C.CRS, 4326, always_xy=True)


def warp(paths, west, north, res, width, height, how=Resampling.bilinear, dtype="f4", fill=np.nan, band=1, src_nodata=None, threads=8, posts=False):
    """Mosaic sources into a north-up window. posts=True puts sample centres on the lattice (elevation posts)."""
    if posts:
        west, north = west - res / 2, north + res / 2
    out = np.full((height, width), fill, dtype)
    t = from_origin(west, north, res, res)
    for p in (paths if isinstance(paths, (list, tuple)) else [paths]):
        with rasterio.open(p) as s:
            tmp = np.full((height, width), fill, dtype)
            nod = s.nodata if src_nodata is None else src_nodata
            reproject(rasterio.band(s, band), tmp, dst_transform=t, dst_crs=C.CRS, src_nodata=nod, dst_nodata=fill, resampling=how, num_threads=threads, warp_mem_limit=512)
            m = np.isnan(out) if (isinstance(fill, float) and np.isnan(fill)) else out == fill
            out[m] = tmp[m]
    return out


def cache(*p):
    return sorted(glob.glob(os.path.join(C.CACHE, *p)))


def hillshade(a, res, az=315, el=40, z=1.0):
    gy, gx = np.gradient(a.astype("f8") * z, res)
    A, E = np.radians(az), np.radians(el)
    d = (-gx * np.sin(A) * np.cos(E) + gy * np.cos(A) * np.cos(E) + np.sin(E)) / np.sqrt(gx * gx + gy * gy + 1)
    return (np.clip(d, 0, 1) * 255).astype("u1")
