"""What the hand-made models stand on: map outlines by way number, and the anonymous buildings they replace.

osm.py copies the outlines of WAYS from the map extract; buildings.py leaves out every building whose middle lies within
one of the circles of REPLACED (x, z, radius in app metres).
"""
import functools, math, os, pickle, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import config as C

WAYS = (
    # airport
    127071925, 127071926, 1553601283, 1553601284, 1553601285, 1553601286, 1553601287, 1553601288, 1553601295, 1545173587, 1084272168, 965370823, 127071927, 958634639, 958634640,
    # ship, mosque, bird sanctuary
    554505019, 497859600, 499909049, 497859601, 557745295, 181495935, 244702425, 274044961, 274044962, 274044963, 578271415, 1157135325, 381695197, 381695198,
    # monuments, cable car, sports, towers
    1125572682, 1231395597, 1231395598, 1125567707, 1125567708, 187248968, 547297662, 1125267484, 677616947, 280420044, 420080183, 1104482230, 177539184, 487307898,
    # stadium (wall, roof opening, podium, pitch), hill restaurant, delta boardwalk, historic bridges
    528756919, 624665449, 1255645662, 1255635625, 558363387, 547297664, 499458271, 888351777, 66069150, 169835252, 424292744,
)
# Names for the map of what is modelled: place (app metres), height, rank as in places.py.
NAMED = [("Dev Türk Bayrağı", 6256.0, 17936.5, 116, 3), ("Bandırma Vapuru", 28391, -5475, 20, 4), ("Tütün İskelesi", 28503, -5478, 4, 5), ("Büyük Cami", 27862, -5645, 34, 4), ("Samsun Saat Kulesi", 27813, -5684, 27, 5), ("Onur Anıtı", 28185.6, -5052.8, 10, 4),
         ("Amazon Heykeli", 27250, -8904, 14, 4), ("Amisos Teleferiği", 27045, -8525, 48, 5), ("Samsun 19 Mayıs Stadyumu", 38405, 1735, 35, 4), ("Göğceli Camii", 62343, 4838, 8, 5), ("Tarihi Çarşamba Köprüsü", 60780, 4810, 8, 5), ("Çetinkaya Köprüsü", -9915, -35878, 14, 4),
         ("Vezirköprü Saat Kulesi", -45573.6, 11011.6, 21, 5), ("Kuş Cenneti Ziyaretçi Merkezi", 2958, -47279, 14, 4), ("Bafra Burnu Feneri", -4448, -54005, 25, 5), ("Civa Burnu Feneri", 55590.5, -15154, 23, 5)]
REPLACED = [
    # airport: terminal, tower and its building, flying school, fire station, coast guard hangars
    (46521, -1650, 40), (46679, -1571, 14), (46668, -1557, 12), (46716, -1597, 14), (46778, -1536, 14), (45940, -1849, 16), (45920, -1866, 12), (45898, -1852, 12),
    # Büyük Cami, Onur Anıtı, the two lions, stadium with its podium, sports hall, Sheraton, Göğceli Camii
    (27862.8, -5640.3, 22), (28185.6, -5052.8, 8), (27191.3, -8915.6, 14), (27309.8, -8893.3, 14), (38405, 1735, 90), (37996, 1853, 30), (28256, -7753, 18), (62343.4, 4838.2, 12),
    # cable car stations, bird sanctuary: cafe, toilets, both towers
    (27089.4, -8679.3, 12), (26996.9, -8370.9, 10), (2958.6, -47265.8, 10), (2965.2, -47293.7, 8), (2958.4, -47279.1, 8), (5582.4, -45643.9, 12),
]

# Ground known better than the terrain model has it: x, z, metres it rises per metre, towards which bearing, full weight within, none beyond.
# Park round the Statue of Honour: nineteen photographers stood on its paving, 8 to 47 m away on all sides. Their eye levels, solved from what the pictures show of the monument,
# lie on a plane that rises by 1.6 % to the south-south-west (spread 0.26 m); the terrain model rises by 6 %. The level in the middle stays the model's own.
LEVELLED = [(28184.936, -5053.282, .016, 203, 36, 80)]
# Atatürk Parkı (map relation 6342482) as far as 64 m from the statue, and the basin of its fountain: metres east and south of it
HONOUR_PARK = [(-56.6, -16.5), (-33.2, 8.6), (22.1, 55.7), (61.7, 16.6), (63.7, 6.3), (63.7, -5.9), (38.6, -37.1), (22.4, -59.9), (18.6, -61.2), (6.3, -63.7), (-6.3, -63.7), (-18.6, -61.2), (-30.2, -56.4), (-40.6, -49.5), (-49.5, -40.6),
               (-53.2, -35.6), (-56.4, -30.2), (-60.5, -20.7)]
HONOUR_BASIN = (25.6, 26.6, 3.9)
# Its evergreen trees are magnolias (photographs of 2004 to 2023), which the map of leaf types takes for conifers; round the statue itself no tree stands (metres)
HONOUR_OPEN = 17.5


def lay(a, m):
    """Work these planes into the 20 m posts `a` of mosaic m. Changes `a` and returns the largest change."""
    out = 0.0
    for x, z, rise, to, r0, r1 in LEVELLED:
        j, i = (x + C.ORIGIN_E - m.west) / m.res, (m.north - C.ORIGIN_N + z) / m.res; k = int(r1 / m.res) + 2; q = np.s_[int(i) - k:int(i) + k + 2, int(j) - k:int(j) + k + 2]
        I, J = np.mgrid[q]; e, n = (J - j) * m.res, (i - I) * m.res; d = np.hypot(e, n); w = a[q]; t = np.clip((d - r0) / (r1 - r0), 0, 1); on = d < 30
        up = rise * (e * math.sin(math.radians(to)) + n * math.cos(math.radians(to))); y = w[on].mean() - up[on].mean() + up; new = w + (y - w) * (1 - t * t * (3 - 2 * t)); out = max(out, float(np.abs(new - w).max())); a[q] = new
    return out


# Bridges that landmarks.py builds itself, and spans of others where they are known (metres).
WALKS = (1157135325, 888351777)                                  # boardwalks in the bird sanctuary
BUILT = {66069150, 424292744, *WALKS}
SPANS = {169835252: 17.5}


@functools.lru_cache(None)
def _map():
    return pickle.load(open(f"{C.WORK}/osm.pkl", "rb"))


@functools.lru_cache(None)
def _osm():
    O = _map(); out = dict(O["ways"])
    for i, t, g in O["lines"] + O["areas"]:
        if i in out: continue
        g = max(getattr(g, "geoms", [g]), key=lambda q: q.length); out[i] = np.asarray((g.exterior if g.geom_type == "Polygon" else g).coords)
    return out


def outline(way):
    """The points of a map way as (n, 2) app metres."""
    p = _osm()[way]; return np.stack([p[:, 0] - C.ORIGIN_E, C.ORIGIN_N - p[:, 1]], 1)


def replaced(x, z):
    """Which of these places are taken by a model of our own?"""
    r = np.asarray(REPLACED, "f8"); return (np.hypot(np.asarray(x)[:, None] - r[:, 0], np.asarray(z)[:, None] - r[:, 1]) < r[:, 2]).any(1)
