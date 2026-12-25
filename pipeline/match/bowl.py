"""Plan of the stands for the match: where rows, blocks and the band between the tiers run, in the frame of the pitch.

Writes public/data/match/bowl.json, read by src/cevgan/bowl.ts. The numbers are those of the stadium's model (Bowl in ../sites.py).
"""
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import numpy as np  # noqa: E402
import sites  # noqa: E402

# middle of the grass and its turn, as in src/cevgan/pitch.ts (corners of OpenStreetMap way 558363387)
CENTRE, TURN = np.array([38376.7289, 1686.0326]), 0.012325


def main():
    b = sites.Bowl()
    c, s = math.cos(TURN), math.sin(TURN)

    def at(r):
        w = b.C0 + np.stack([r * np.sin(b.b), -r * np.cos(b.b)], -1) - CENTRE
        return np.round(np.stack([w[:, 0] * c + w[:, 1] * s, -w[:, 0] * s + w[:, 1] * c], -1), 3).ravel().tolist()

    out = dict(rows=b.ROWS, rise=b.RISE, base=[round(b.LOW - b.PY, 3), round(b.HIGH - b.PY, 3)], ribbon=round(b.RIBBON - b.PY, 3),
               # first and last line of each tier, edge of the roof: x and z of 28 blocks with six lines each, and the first again
               low=[at(b.front + .3), at(b.mid)], high=[at(b.mid - 2.2), at(b.back - 1.6)], roof=at(b.J(b.b)), wall=at(b.back))
    p = HERE.parents[1] / 'public/data/match/bowl.json'
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print(f'bowl: {len(b.b)} lines, {p.stat().st_size / 1e3:.1f} kB')


if __name__ == '__main__':
    main()
