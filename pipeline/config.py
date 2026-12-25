"""Shared configuration of the SAMSUN SKY geodata pipeline.

World grid
----------
Everything is resampled once into EPSG:5256 (TUREF / TM36), the Turkish national
transverse-Mercator zone whose central meridian (36 deg E) runs through the province.
Scale error stays below 0.02 % inside Samsun, so one world unit is one real metre.

Tiles form a quadtree over a 655.36 km square.  `ix` grows east, `iy` grows south.
Level L tiles measure ROOT_SIZE / 2**L metres.
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data-cache")
WORK = os.path.join(CACHE, "work")
OUT = os.path.join(ROOT, "public", "data")

CRS = "EPSG:5256"
ROOT_SIZE = 655360.0
E_MIN, N_MAX = 172320.0, 4895360.0            # north-west corner of the root tile
E_MAX, N_MIN = E_MIN + ROOT_SIZE, N_MAX - ROOT_SIZE
ORIGIN_E, ORIGIN_N = 500000.0, 4567680.0      # world origin: x = E - ORIGIN_E, z = ORIGIN_N - N

HEIGHT_CELLS = 256                            # samples per tile edge, plus one shared edge
IMAGE_PX = 512
LEVEL_HEIGHT = 7                              # 5.12 km tiles, 20 m elevation posts
LEVEL_COLOR = 7                               # 10 m/px, native Sentinel-2
LEVEL_DETAIL = 9                              # 1.28 km tiles, 2.5 m/px canopy / water / roads

# Region that receives full detail (lon/lat); refined later with the real province polygon.
AOI_LL = (34.80, 40.76, 37.20, 41.80)
PROVINCE_BUFFER_M = 4000.0

S2_DATES = ["2026-07-28", "2026-09-06", "2026-07-01", "2026-06-06"]
S2_TILES = ["36TXL", "36TYL", "36TXM", "36TYM", "37TCF", "37TCG"]

URL = {
    "osm": "https://download.geofabrik.de/europe/turkey-latest.osm.pbf",
    "cop": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM/Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif",
    "gedtm": "https://s3.opengeohub.org/global/dtm/v1.2/gedtm_rf_m_30m_s_20060101_20151231_go_epsg.4326.3855_v1.2.tif",
    "chm": "https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/{q}.tif",
    "worldcover": "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N{lat:02d}E{lon:03d}_Map.tif",
    "wc_s2": "https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/N{lat:02d}/ESA_WorldCover_10m_2021_v200_N{lat:02d}E{lon:03d}_S2RGBNIR.tif",
    "stac": "https://earth-search.aws.element84.com/v1/search",
    "dlt": "https://image.discomap.eea.europa.eu/arcgis/rest/services/GioLandPublic/HRL_DominantLeafType2018/ImageServer/exportImage",
    "emodnet": "https://ows.emodnet-bathymetry.eu/wcs",
    "wsf3d": "https://download.geoservice.dlr.de/WSF3D/files/global/WSF3D_V02_BuildingHeight.tif",
    "gsw": "https://storage.googleapis.com/global-surface-water/downloads2021/occurrence/occurrence_30E_50Nv1_4_2021.tif",
    "terrarium": "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
    "makehuman": "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip",
}
OVERTURE = "2026-12-16.0"
MPFB = "30c159e4632ce72a6c0c6ec9650987cf432608cc"  # commit of github.com/makehumancommunity/mpfb2
UA = "samsun-sky-pipeline/1.0"


def tile_size(level):
    return ROOT_SIZE / (1 << level)


def tile_bounds(level, ix, iy):
    """(west, south, east, north) in EPSG:5256."""
    s = tile_size(level)
    w, n = E_MIN + ix * s, N_MAX - iy * s
    return w, n - s, w + s, n


def tiles_in(level, west, south, east, north):
    s = tile_size(level)
    x0, x1 = int((west - E_MIN) // s), int((east - E_MIN - 1e-6) // s)
    y0, y1 = int((N_MAX - north) // s), int((N_MAX - south - 1e-6) // s)
    m = (1 << level) - 1
    for iy in range(max(0, y0), min(m, y1) + 1):
        for ix in range(max(0, x0), min(m, x1) + 1):
            yield ix, iy
