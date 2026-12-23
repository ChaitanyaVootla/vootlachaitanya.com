"""Per-vertex shadowing (AO), average open direction and thickness for the skin, by ray casting; plus the tiling pore height map.
Usage: python 08_bake.py <work_dir>"""
import sys, os, numpy as np, trimesh, cv2
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter as G
from raster import tris, normals
P = lambda n: os.path.join(sys.argv[1], n); d = np.load(P("ict.npz")); v = np.load(P("fit.npz"))["base"].astype(np.float64); q = d["quads"]; hi = np.where(q < 0, 0, q); body = (hi < 11248).all(1) | ((hi >= 21451) & (hi < 24591)).all(1); T, _ = tris(q[body]); sk, _ = tris(q[(hi < 14062).all(1)]); n = normals(v, tris(q)[0])
sc = trimesh.Trimesh(v, T, process=False).ray; rng = np.random.default_rng(1); N = 14062; K = 128; i = np.arange(K) + .5; ph = np.pi * (1 + 5 ** .5) * i; z = np.sqrt(1 - i / K); r = np.sqrt(1 - z * z); H = np.stack([r * np.cos(ph), r * np.sin(ph), z], 1)
a = np.cross(n[:N], np.where(np.abs(n[:N, 1:2]) < .9, [[0, 1, 0]], [[1, 0, 0]])); a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-9; b = np.cross(n[:N], a); D = np.einsum("kj,nij->nki", H, np.stack([a, b, n[:N]], 2)); O = np.repeat(v[:N] + n[:N] * .04, K, 0); DD = D.reshape(-1, 3)
hit = np.concatenate([sc.intersects_any(O[s:s+400000], DD[s:s+400000]) for s in range(0, len(O), 400000)]).reshape(N, K); ao = 1 - hit.mean(1); bent = ((~hit)[..., None] * D).sum(1); bent /= np.linalg.norm(bent, axis=1, keepdims=True) + 1e-9
Hi = H[::8]; Di = -np.einsum("kj,nij->nki", Hi, np.stack([a, b, n[:N]], 2)); Oi = np.repeat(v[:N] - n[:N] * .03, len(Hi), 0); loc, ray, _ = sc.intersects_location(Oi, Di.reshape(-1, 3), multiple_hits=False); th = np.full(len(Oi), 6.); th[ray] = np.minimum(np.linalg.norm(loc - Oi[ray], axis=1), 6); th = th.reshape(N, -1).mean(1)
ed = trimesh.Trimesh(v[:N], sk, process=False); nb = ed.vertex_neighbors
for _ in range(2): ao = np.array([ao[k] * .5 + ao[nb[k]].mean() * .5 if len(nb[k]) else ao[k] for k in range(N)]); th = np.array([th[k] * .5 + th[nb[k]].mean() * .5 if len(nb[k]) else th[k] for k in range(N)])
np.savez(P("bake.npz"), ao=ao.astype(np.float32), bent=bent.astype(np.float32), thick=th.astype(np.float32)); print("ao", np.percentile(ao, [1, 25, 50, 99]).round(2), "thickness", np.percentile(th, [1, 25, 50, 99]).round(2))
S = 1024; C = 3400; p = rng.random((C, 2))                                          # skin cells: plates split by fine creases, pores where creases meet
for _ in range(4):
    g = np.stack(np.meshgrid(np.arange(256), np.arange(256)), -1).reshape(-1, 2) / 256; o = cKDTree(p, boxsize=1).query(g)[1]; an = np.exp(2j * np.pi * g); p = np.stack([(np.angle(np.bincount(o, an[:, k].real, C) + 1j * np.bincount(o, an[:, k].imag, C)) / (2 * np.pi)) % 1 for k in (0, 1)], 1); p = (p + rng.normal(0, .0016, p.shape)) % 1
g = np.stack(np.meshgrid(np.arange(S), np.arange(S)), -1).reshape(-1, 2) / S; w = np.stack([G(rng.normal(size=(S, S)), 14, mode="wrap") for _ in range(2)], -1).reshape(-1, 2); g2 = (g + w / w.std() * .0022) % 1; D3 = cKDTree(p, boxsize=1).query(g2, k=3)[0].reshape(S, S, 3); cell = 1 / C ** .5
crease = 1 - np.exp(-((D3[..., 1] - D3[..., 0]) / (cell * .16)) ** 2 * 1.); junction = np.exp(-(((D3[..., 2] - D3[..., 0]) / (cell * .22)) ** 2)); big = rng.random((C // 3, 2)); bp = np.exp(-(cKDTree(big, boxsize=1).query(g2)[0].reshape(S, S) / (cell * .3)) ** 2); fine = G(rng.normal(size=(S, S)), .9, mode="wrap"); h = crease * .45 - junction * .5 - bp * .75 + fine / fine.std() * .05; h = G(h, .8, mode="wrap"); h = (h - h.min()) / (h.max() - h.min())
cv2.imwrite(P("pores.png"), (h * 255).astype(np.uint8))
