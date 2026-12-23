"""Puffer jacket, step 6: read jacket.glb back and measure it.
    python jacket_06_check.py <jacket work folder>"""
import sys, json, struct
import numpy as np
from scipy.ndimage import map_coordinates
from PIL import Image, ImageDraw
ROOT = sys.argv[1]
b = open(f"{ROOT}/out/jacket.glb", "rb").read()
n = struct.unpack("<I", b[12:16])[0]; g = json.loads(b[20:20 + n]); bin_ = b[20 + n + 8:]
T = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}; C = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)
def acc(i):
    a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    r = np.frombuffer(bin_, T[a["componentType"]], a["count"] * C[a["type"]], o); return r.reshape(a["count"], -1) if C[a["type"]] > 1 else r
D = np.load(f"{ROOT}/work/form.npz"); lo, hi = D["lo"], D["hi"]
def field(name, p):
    f = D[name]; q = (p - lo) / (hi - lo) * (np.array(f.shape) - 1); return map_coordinates(f, q.T, order=1, mode="nearest")
tot = 0
for nd in g["nodes"]:
    tr = {k: nd[k] for k in ("translation", "rotation", "scale", "matrix") if k in nd}
    m = g["meshes"][nd["mesh"]]; pr = m["primitives"]
    for p in pr:
        A = {k: acc(i) for k, i in p["attributes"].items()}; f = acc(p["indices"]).reshape(-1, 3); v = A["POSITION"]; tot += len(f)
        print(f"\n{nd['name']} (mesh {m['name']}, {len(pr)} primitive): {len(f)} tris, {len(v)} verts, attributes {list(A)}, node transform {tr or 'none'}")
        print("  bounds", v.min(0).round(2), v.max(0).round(2))
        N = A["NORMAL"]; fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); ar = np.linalg.norm(fn, axis=1) / 2
        ok = ar > 1e-7; agree = (np.einsum("ij,ij->i", fn[ok], N[f[ok]].mean(1)) > 0).mean()
        print(f"  unit normals {np.allclose(np.linalg.norm(N, axis=1), 1, atol=1e-3)}, face/normal agreement {agree:.4f}, slivers {np.sum(~ok)}")
        uv = A["TEXCOORD_0"]; print("  uv", uv.min(0).round(4), uv.max(0).round(4), end="")
        S = 4096; cnt = np.zeros((S, S), np.int32)                 # texel centres covered more than once
        for t in f:
            q = uv[t] * S - 0.5; x0, y0 = np.floor(q.min(0)).astype(int); x1, y1 = np.ceil(q.max(0)).astype(int) + 1
            x, y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1)); a, b_, c = q
            d = (b_[0] - a[0]) * (c[1] - a[1]) - (b_[1] - a[1]) * (c[0] - a[0])
            if abs(d) < 1e-12: continue
            w1 = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / d; w2 = ((b_[0] - a[0]) * (y - a[1]) - (b_[1] - a[1]) * (x - a[0])) / d
            e = 1e-6; inside = (w1 > e) & (w2 > e) & (w1 + w2 < 1 - e); np.add.at(cnt, (y[inside] % S, x[inside] % S), 1)
        print(f", covered {(cnt > 0).mean():.3f}, texels covered twice {(cnt > 1).sum()}")
        e1, e2 = v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]; d1, d2 = uv[f[:, 1]] - uv[f[:, 0]], uv[f[:, 2]] - uv[f[:, 0]]
        det = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]; k = np.abs(det) > 1e-12; ro = 1 / det[k]
        Pu = (e1[k] * d2[k, 1:2] - e2[k] * d1[k, 1:2]) * ro[:, None]; Pv = (e2[k] * d1[k, 0:1] - e1[k] * d2[k, 0:1]) * ro[:, None]
        tg = A["TANGENT"][f[k, 0]]; Bt = np.cross(N[f[k, 0]], tg[:, :3]) * tg[:, 3:]
        print(f"  tangent along +u {(np.einsum('ij,ij->i', tg[:, :3], Pu) > 0).mean():.4f}, bitangent up the image {(np.einsum('ij,ij->i', Bt, -Pv) > 0).mean():.4f}, w {np.unique(tg[:, 3])}")
        pts = np.concatenate([v, v[f].mean(1), v[f[:, [0, 1]]].mean(1), v[f[:, [1, 2]]].mean(1), v[f[:, [2, 0]]].mean(1)])
        sw = field("sweep", pts); bd = field("body", pts); k = sw.argmin()
        print(f"  clearance to the turning head (yaw +-20, pitch +-10): min {sw.min():.2f} cm at {pts[k].round(1)}; to the body at rest: min {bd.min():.2f} cm")
        front = v[v[:, 2] > np.percentile(v[:, 2], 98)]; print("  most forward points at y", front[:, 1].min().round(1), "..", front[:, 1].max().round(1), " mean normal z", N[v[:, 2] > 5][:, 2].mean().round(2))
print("\ntotal triangles", tot, " glb", len(b) // 1024, "KB")
for f in ("shell_normal", "shell_ao", "tee_normal", "tee_ao", "nylon_normal", "preview_front", "preview_side"):
    im = Image.open(f"{ROOT}/out/{f}.png"); a = np.asarray(im.convert("RGB"), float) / 255
    ex = ""
    if "normal" in f: q = a * 2 - 1; ex = f" mean {a.mean((0, 1)).round(3)} length {np.linalg.norm(q, axis=-1).mean():.3f}"
    if f == "nylon_normal": ex += f" seam step x {np.abs(a[:, 0] - a[:, -1]).mean():.3f} (inside {np.abs(a[:, 1] - a[:, 0]).mean():.3f})"
    print(f, im.size, im.mode, ex)
