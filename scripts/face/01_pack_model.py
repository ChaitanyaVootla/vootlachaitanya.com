"""Pack the ICT-FaceKit OBJ files (MIT) into one npz: neutral, identity and expression offsets, faces, UVs.
Usage: python -I 01_pack_model.py <ICT-FaceKit/FaceXModel> <out.npz>"""
import sys, os, glob
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
import numpy as np

def verts(path):
    with open(path, "rb") as f:
        rows = [l[2:] for l in f if l.startswith(b"v ")]
    return np.array(b" ".join(rows).split(), dtype=np.float32).reshape(len(rows), -1)[:, :3]

def topology(path):
    vt, quads, quads_t, mats, cur = [], [], [], [], ""
    names = []
    with open(path, "rb") as f:
        for l in f:
            if l.startswith(b"vt "): vt.append(l.split()[1:3])
            elif l.startswith(b"usemtl"):
                cur = l.split()[1].decode()
                if cur not in names: names.append(cur)
            elif l.startswith(b"f "):
                c = [p.split(b"/") for p in l.split()[1:]]
                v = [int(p[0]) - 1 for p in c]; t = [int(p[1]) - 1 for p in c]
                if len(v) == 3: v.append(-1); t.append(-1)
                assert len(v) == 4, len(v)
                quads.append(v); quads_t.append(t); mats.append(names.index(cur) if cur else -1)
    return np.array(vt, np.float32), np.array(quads, np.int32), np.array(quads_t, np.int32), np.array(mats, np.int16), names

if __name__ == "__main__":
    src, out = sys.argv[1:3]
    base = os.path.join(src, "generic_neutral_mesh.obj")
    ids = sorted(glob.glob(os.path.join(src, "identity*.obj")))
    exs = sorted(p for p in glob.glob(os.path.join(src, "*.obj")) if p not in ids and p != base)
    with ProcessPoolExecutor(4) as ex:
        topo = ex.submit(topology, base)
        all_v = list(ex.map(verts, [base] + ids + exs, chunksize=8))
        vt, quads, quads_t, mats, names = topo.result()
    n = all_v[0]
    np.savez(out, neutral=n, identity=np.stack([v - n for v in all_v[1:1+len(ids)]]),
             expression=np.stack([v - n for v in all_v[1+len(ids):]]),
             expression_names=np.array([os.path.basename(p)[:-4] for p in exs]),
             uv=vt, quads=quads, quads_uv=quads_t, mats=mats, mat_names=np.array(names))
    print("verts", n.shape, "ids", len(ids), "expr", len(exs), "quads", quads.shape, "uv", vt.shape, "mats", names)
    print("bounds", n.min(0), n.max(0))
