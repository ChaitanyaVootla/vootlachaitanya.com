"""Open the shirt's collar until it rests just off the neck. The shirt was cut for the model's own neck, which is slimmer than his.
Usage: python jacket_07_collar.py <work_dir> <jacket_in.glb> <public/head/jacket.glb>   Run after 04_fit.py and before 10_pack.py."""
import json
import os
import struct
import sys

import numpy as np
import scipy.sparse as sp
import trimesh
from scipy.sparse.linalg import spsolve

from raster import tris

work, source, target = sys.argv[1:4]
GAP = .16                                                                    # cm between skin and cloth
d, NV = np.load(os.path.join(work, "ict.npz")), 11248
v, q = np.load(os.path.join(work, "fit.npz"))["base"][:NV].astype(np.float64), d["quads"]
T, _ = tris(q[(np.where(q < 0, 0, q) < NV).all(1)])
neck = trimesh.Trimesh(v, T, process=False)

data = bytearray(open(source, "rb").read())
size = struct.unpack("<I", data[12:16])[0]
doc = json.loads(data[20:20 + size])
body = 20 + size + 8
node = next(n for n in doc["nodes"] if n["name"] == "tee")
part = doc["meshes"][node["mesh"]]["primitives"][0]


def array(index, kind, width):
    a = doc["accessors"][index]
    b = doc["bufferViews"][a["bufferView"]]
    return np.frombuffer(data, kind, a["count"] * width, body + b.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, width)


move = np.array(node.get("translation", [0, 0, 0]))
place, normal = array(part["attributes"]["POSITION"], "<f4", 3), array(part["attributes"]["NORMAL"], "<f4", 3)
faces = array(part["indices"], {5123: "<u2", 5125: "<u4"}[doc["accessors"][part["indices"]]["componentType"]], 1).reshape(-1, 3)
p, back = np.unique(np.round(place + move, 5), axis=0, return_inverse=True)      # seams hold the same point twice
back = back.ravel()
f = back[faces]
f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
e = np.concatenate([f[:, k] for k in ([0, 1], [1, 2], [2, 0])])
near = sp.coo_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (len(p),) * 2).tocsr()
near.data[:] = 1
near = sp.diags(1 / np.maximum(np.asarray(near.sum(1)).ravel(), 1)) @ near
L = sp.identity(len(p)) - near
high = np.nonzero((p[:, 1] > -20) & (np.abs(p[:, 0]) < 13))[0]
total = np.zeros_like(p)
for _ in range(3):
    at, _, tri = trimesh.proximity.closest_point(neck, p[high] + total[high])
    way = neck.face_normals[tri]
    h = ((p[high] + total[high] - at) * way).sum(1)
    push = np.clip(GAP - h, -.35 * np.clip((p[high, 1] + 15) / 2, 0, 1), 3) * np.clip((p[high, 1] + 20) / 3, 0, 1) * np.clip((13 - np.abs(p[high, 0])) / 3, 0, 1)
    aim, hold = np.zeros_like(p), np.full(len(p), .0005)
    aim[high] = way * [1, .25, 1] * push[:, None]
    hold[high[push > .01]] = 1
    hold[high[push < -.01]] = .05
    hold[p[:, 1] < -22] = 20
    A = (L.T @ L @ L.T @ L * 3 + L.T @ L * .05 + sp.diags(hold)).tocsc()
    total += np.stack([spsolve(A, hold * aim[:, k]) for k in range(3)], 1)
new = p + total
n = np.array(trimesh.Trimesh(new, f, process=False).vertex_normals)
n *= np.where((n[back] * normal).sum() < 0, -1, 1)
count = place.nbytes
del place, normal, faces                                                   # they look into the bytes that change now
b = doc["bufferViews"][doc["accessors"][part["attributes"]["POSITION"]]["bufferView"]].get("byteOffset", 0) + body
data[b:b + count] = (new[back] - move).astype("<f4").tobytes()
b = doc["bufferViews"][doc["accessors"][part["attributes"]["NORMAL"]]["bufferView"]].get("byteOffset", 0) + body
data[b:b + count] = n[back].astype("<f4").tobytes()
open(target, "wb").write(data)

shell = [g for g in trimesh.load(target, process=False).dump() if g.bounds[1][1] > -6][0]
at, dist, tri = trimesh.proximity.closest_point(shell, new[high])
print("collar opened by up to %.2f cm; closest to the jacket %.2f cm (was %.2f)" % (np.linalg.norm(total, axis=1).max(), dist.min(), trimesh.proximity.closest_point(shell, p[high])[1].min()))
