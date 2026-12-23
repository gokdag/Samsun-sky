"""SKT1 tile sections. Every stage writes its sections into work/sec; pack.py merges them into tiles."""
import io, os, struct, sys, zlib
import config as C
import numpy as np
from PIL import Image

MAGIC = 0x31544B53
SEC = os.path.join(C.WORK, "sec")


def height_section(a, scale=0.05, offset=1500.0):
    """259x259 metres -> planar-predicted int16, deflated."""
    q = np.clip(np.rint((a - offset) / scale), -32768, 32767).astype("i4")
    d = q.copy()
    d[:, 1:] -= q[:, :-1]
    d[1:, :] -= q[:-1, :]
    d[1:, 1:] += q[:-1, :-1]
    assert np.abs(d).max() < 32768, "height residual overflow"
    return zlib.compress(d.astype("<i2").tobytes(), 9), scale, offset


def zbytes(a, p=0.0, q=0.0):
    return zlib.compress(a.astype("u1").tobytes(), 9), p, q


def webp(a, quality, p=1.0, q=0.0, method=5, exact=False):
    b = io.BytesIO()
    Image.fromarray(a if a.ndim == 3 else np.repeat(a[..., None], 3, -1)).save(b, "WEBP", quality=quality, method=method, lossless=exact)
    return b.getvalue(), p, q


def put(name, level, ix, iy, sec):
    data, a, b = sec
    d = os.path.join(SEC, name, str(level))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f"{ix}_{iy}.bin"), "wb") as f:
        f.write(struct.pack("<ff", a, b)); f.write(data)


def get(name, level, ix, iy):
    p = os.path.join(SEC, name, str(level), f"{ix}_{iy}.bin")
    if not os.path.exists(p):
        return None
    raw = open(p, "rb").read()
    return (raw[8:], *struct.unpack("<ff", raw[:8]))


def container(sections):
    """sections: list of (fourcc, data, a, b)"""
    head = struct.pack("<II", MAGIC, len(sections))
    off = 8 + 20 * len(sections)
    body = b""
    for name, data, a, b in sections:
        pad = -(off + len(body)) % 4
        body += b"\0" * pad
        head += struct.pack("<4sIIff", name.ljust(4).encode(), off + len(body), len(data), a, b)
        body += data
    return head + body


def read(path):
    raw = open(path, "rb").read()
    m, n = struct.unpack_from("<II", raw)
    assert m == MAGIC
    out = {}
    for i in range(n):
        name, o, l, a, b = struct.unpack_from("<4sIIff", raw, 8 + 20 * i)
        out[name.decode().strip()] = (raw[o:o + l], a, b)
    return out


def decode_height(sec):
    d = np.frombuffer(zlib.decompress(sec[0]), "<i2").reshape(259, 259).astype("i4")
    return np.cumsum(np.cumsum(d, 0), 1) * sec[1] + sec[2]
