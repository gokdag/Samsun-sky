"""Join bridges and tunnels, the airport and the landmarks, and cut them into the tiles the app streams."""
import os, pickle, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as C, mesh, movers


def main():
    t = time.time(); m = mesh.Mesh()
    for n in ("decks", "airport", "landmarks"):
        p = f"{C.WORK}/{n}.pkl"
        if not os.path.exists(p): continue
        r = pickle.load(open(p, "rb"))
        for part in [q[0] for q in r["sites"].values()] if isinstance(r, dict) else [r]: m.join(part)
    T, size = mesh.export(m, os.path.join(C.OUT, "s"))
    print(f"[{time.time() - t:4.0f}s] {m.triangles} triangles, {len(m.boxes)} solids, {len(m.zones)} zones, {sum(len(c) for c in m.covers)} cover triangles, {len(m.lamps)} lights, {len(T)} tiles, {size / 1e6:.1f} MB", flush=True)
    movers.main()


if __name__ == "__main__":
    main()
