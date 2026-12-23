"""Preview the detail layers of L7 tiles: layers.py out.jpg ix_iy ..."""
import io, os, sys, zlib
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pipeline"))
import numpy as np, tiles as T
from PIL import Image
PAL = np.array([[90,90,90],[40,120,40],[10,70,50],[120,130,60],[150,190,90],[220,200,120],[200,90,80],[200,180,160],[60,120,220],[70,170,160],[40,90,230],[20,40,120],[250,230,150],[150,140,130],[150,120,40],[0,0,0]], "f4")
rows = []
for t in sys.argv[2:]:
    ix, iy = map(int, t.split("_")); full = {k: np.zeros((2048, 2048), "f4") for k in "CAN WAT ROD CLS".split()}; full["WAT"][:] = 255
    for v in range(4):
        for u in range(4):
            for k in full:
                s = T.get(k, 9, ix * 4 + u, iy * 4 + v)
                if s: full[k][v*512:v*512+512, u*512:u*512+512] = np.asarray(Image.open(io.BytesIO(s[0])).convert("L"))
    c = full["CLS"].astype(int); a = PAL[c & 15]; b = np.repeat((full["CAN"] * 0.2 * 8).clip(0, 255)[..., None], 3, -1)
    b[full["WAT"] > 128] = (40, 90, 220); b[full["ROD"] > 128] = (255, 120, 60)
    rows.append(np.concatenate([a, b], 1))
Image.fromarray(np.concatenate(rows, 0).clip(0, 255).astype("u1")).resize((2000, 1000 * len(rows)), Image.LANCZOS).save(sys.argv[1], quality=90)
