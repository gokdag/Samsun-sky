"""The files of models: read by src/data/pack.ts."""
import json
import struct
import zlib

import numpy as np


class Pack:
    """Arrays one after another, 16-bit ones with their low and high bytes apart, which deflates better."""

    def __init__(self):
        self.parts, self.table, self.at = [], {}, 0

    def add(self, name, a, kind, width=1):
        a = np.ascontiguousarray(a)
        if kind in ('i16', 'u16'):
            lo, hi = {'i16': (-32768, 32767), 'u16': (0, 65535)}[kind]
            assert a.min(initial=0) >= lo and a.max(initial=0) <= hi, (name, a.min(), a.max())
            x = a.astype({'i16': '<i2', 'u16': '<u2'}[kind]).ravel()
            # the same coordinate of neighbours side by side, as differences
            x = x.reshape(-1, width).T.ravel()
            d = np.r_[x[:1], np.diff(x.astype(np.int32))].astype('<i2' if kind == 'i16' else '<i4').astype('<u2')
            b = d.view(np.uint8).reshape(-1, 2).T.tobytes()
        else:
            x = a.astype({'i8': np.int8, 'u8': np.uint8}[kind]).ravel().reshape(-1, width).T.ravel()
            b = x.tobytes()
        self.table[name] = [kind, width, self.at, int(a.size)]
        b += b'\0' * (-len(b) % 4)
        self.parts.append(b)
        self.at += len(b)

    def write(self, path, meta):
        h = json.dumps(dict(meta, arrays=self.table), ensure_ascii=False, separators=(',', ':')).encode()
        h += b' ' * (-len(h) % 4)
        raw = struct.pack('<I', len(h)) + h + b''.join(self.parts)
        z = zlib.compress(raw, 9)
        path.write_bytes(z)
        return len(raw), len(z)
