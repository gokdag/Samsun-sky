"""Contact sheet: sheet.py out.jpg cols width img..."""
import sys
from PIL import Image
out, cols, width = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
ims = [Image.open(p).convert("RGB") for p in sys.argv[4:]]
ims = [i.resize((width, round(i.height * width / i.width)), Image.LANCZOS) for i in ims]
h = max(i.height for i in ims); rows = -(-len(ims) // cols)
s = Image.new("RGB", (cols * width, rows * h))
for k, i in enumerate(ims):
    s.paste(i, (k % cols * width, k // cols * h))
s.save(out, quality=92)
