"""Merge the tile sections into public/data/t/{level}/{ix}_{iy}.skt and write manifest.json."""
import base64, concurrent.futures as cf, collections, json, os, re, shutil, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, tiles as T

ORDER = ("HGT", "SVF", "COL", "MSK", "CAN", "WAT", "ROD", "CLS")
KIND = dict(height=("HGT",), color=("COL",), detail=("CAN", "WAT", "ROD"))


def main():
    t0 = time.time()
    have = collections.defaultdict(set)
    for n in ORDER:
        d = os.path.join(T.SEC, n)
        for L in os.listdir(d) if os.path.isdir(d) else ():
            for f in os.listdir(os.path.join(d, L)):
                m = re.fullmatch(r"(\d+)_(\d+)\.bin", f)
                have[(int(L), int(m[1]), int(m[2]))].add(n)
    out = os.path.join(C.OUT, "t"); tmp = out + ".new"
    shutil.rmtree(tmp, ignore_errors=True)
    for L in {k[0] for k in have}:
        os.makedirs(os.path.join(tmp, str(L)))

    def one(kv):
        (L, x, y), names = kv
        b = T.container([(n, *T.get(n, L, x, y)) for n in ORDER if n in names])
        with open(os.path.join(tmp, str(L), f"{x}_{y}.skt"), "wb") as f:
            f.write(b)
        return len(b)
    with cf.ThreadPoolExecutor(8) as ex:
        total = sum(ex.map(one, have.items()))
    shutil.rmtree(out, ignore_errors=True); os.replace(tmp, out)
    levels = {}
    for L in sorted({k[0] for k in have}):
        ks = [(x, y) for l, x, y in have if l == L]
        x0, y0 = min(x for x, _ in ks), min(y for _, y in ks); w, h = max(x for x, _ in ks) - x0 + 1, max(y for _, y in ks) - y0 + 1
        e = dict(x0=x0, y0=y0, w=w, h=h, count=len(ks))
        for k, need in KIND.items():
            bits = bytearray((w * h + 7) // 8); any_ = False
            for x, y in ks:
                if have[(L, x, y)] & set(need):
                    i = (y - y0) * w + x - x0; bits[i >> 3] |= 1 << (i & 7); any_ = True
            if any_:
                e[k] = base64.b64encode(bytes(bits)).decode()
        levels[str(L)] = e
    json.dump(dict(version=1, crs=C.CRS, root=dict(e=C.E_MIN, n=C.N_MAX, size=C.ROOT_SIZE), imagery=C.S2_DATES[0], levels=levels, bytes=total), open(os.path.join(C.OUT, "manifest.json"), "w"))
    print(f"{len(have)} tiles, {total / 1e6:.0f} MB in {time.time() - t0:.0f}s", {L: e["count"] for L, e in levels.items()})


if __name__ == "__main__":
    main()
