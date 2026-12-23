"""Looks for flicker and popping in a rendered shot: python tools/steady.py file.mkv [...]

Every picture is compared with the average of its two neighbours. Smooth motion cancels out almost completely;
a detail level that pops, a flickering cloud or a dropped picture leaves a spike."""
import subprocess, sys
import numpy as np
W, H = 480, 270
for f in sys.argv[1:]:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-vf", f"scale={W}:{H}:flags=area,format=gray", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    v = np.frombuffer(raw, "u1").reshape(-1, H, W).astype("f4")
    d = np.abs(v[1:-1] - (v[:-2] + v[2:]) / 2)
    m = d.mean((1, 2)); local = np.array([d[i].reshape(27, 10, 48, 10).mean((1, 3)).max() for i in range(len(d))])
    typ = np.median(m); spikes = [(i + 1, round(float(m[i] / typ), 1)) for i in np.nonzero(m > max(typ * 1.8, typ + 0.12))[0]]
    print(f"{f}: {len(v)} pictures, residual median {typ:.2f} max {m.max():.2f} of 255, strongest 10x10 block {local.max():.1f} at picture {int(local.argmax()) + 1}, spikes {spikes[:12]}")
