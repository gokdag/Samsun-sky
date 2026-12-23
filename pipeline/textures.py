"""CC0 ground materials (Poly Haven) -> mean-normalised detail maps in public/data/tex."""
import concurrent.futures as cf, json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C
import numpy as np
from PIL import Image

# layer order is shared with src/world/ground.ts; metres = physical tile size published by Poly Haven
LAYERS = [("leafy_grass", 1.8), ("aerial_grass_rock", 15), ("dry_mud_field_001", 3), ("forrest_ground_01", 2), ("rock_face_03", 2.7),
          ("aerial_beach_01", 30), ("asphalt_02", 3), ("gravel_ground_01", 3), ("brown_mud_leaves_01", 1.3), ("aerial_rocks_02", 50)]
N = 1024


def one(i):
    name, size = LAYERS[i]
    d = os.path.join(C.CACHE, "textures", name); os.makedirs(d, exist_ok=True)
    meta = os.path.join(d, "files.json")
    get = lambda u, p: os.path.exists(p) or subprocess.run(["curl", "-sL", "--fail", "--retry", "4", "-A", C.UA, "-o", p, u], check=True)
    get(f"https://api.polyhaven.com/files/{name}", meta)
    f = json.load(open(meta)); pick = {}
    for k, v in f.items():
        kl = k.lower()
        if kl in ("diffuse", "diff", "col", "color") or kl.startswith("col_1") or kl == "coll1": pick.setdefault("c", v)
        if kl == "nor_gl": pick["n"] = v
        if kl in ("displacement", "disp", "height"): pick["h"] = v
        if kl in ("ao",): pick["a"] = v
    im = {}
    for k, v in pick.items():
        u = v["1k"]["jpg"]["url"] if "jpg" in v["1k"] else v["1k"]["png"]["url"]
        p = os.path.join(d, os.path.basename(u)); get(u, p); im[k] = np.asarray(Image.open(p).convert("RGB").resize((N, N), Image.LANCZOS), "f4") / 255
    c = np.where(im["c"] <= 0.04045, im["c"] / 12.92, ((im["c"] + 0.055) / 1.055) ** 2.4)
    mean = c.reshape(-1, 3).mean(0)
    r = np.clip(c / mean / 4, 0, 1) ** 0.5                       # ratio to the mean, 0..4, square-root coded
    os.makedirs(os.path.join(C.OUT, "tex"), exist_ok=True)
    Image.fromarray((r * 255 + 0.5).astype("u1")).save(os.path.join(C.OUT, "tex", f"{i}_c.webp"), quality=88, method=5)
    h = im["h"][..., 0] if "h" in im else im["c"].mean(-1)
    h = (h - np.percentile(h, 1)) / max(1e-3, np.percentile(h, 99) - np.percentile(h, 1))
    n = np.stack([im["n"][..., 0], im["n"][..., 1], np.clip(h, 0, 1)], -1)
    Image.fromarray((n * 255 + 0.5).astype("u1")).save(os.path.join(C.OUT, "tex", f"{i}_n.webp"), quality=92, method=5)
    return i, name, size, sorted(pick), [round(float(m), 3) for m in mean]


if __name__ == "__main__":
    with cf.ThreadPoolExecutor(5) as ex:
        for r in ex.map(one, range(len(LAYERS))):
            print(*r)
