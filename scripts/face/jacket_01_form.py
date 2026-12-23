"""Puffer jacket, step 1: the hidden torso the clothes sit on, and the pattern grids.

Run with a Python that has numpy, scipy and torch (CUDA):
    python jacket_01_form.py <jacket work folder>
Reads  <folder>/body.obj  (cm, Y up, face along +Z)
Writes <folder>/work/form.npz: distance fields (body + torso + swept head), and the
design surfaces of the jacket and the tee as (u, v) grids.

u runs from the wearer's right front edge (-x) round the back to the left one (+x);
v runs from the top of the collar down over the shoulders to the hem.
"""
import sys, os
import numpy as np
import torch
import torch.nn.functional as F
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from scipy.interpolate import PchipInterpolator, CubicSpline

ROOT = sys.argv[1]
os.makedirs(f"{ROOT}/work", exist_ok=True)
dev = "cuda"
VOX = 0.4
LO = np.array([-36.0, -48.0, -24.0])
HI = np.array([36.0, 16.0, 24.0])
N = np.round((HI - LO) / VOX).astype(int) + 1
ax = [LO[k] + VOX * np.arange(N[k]) for k in range(3)]
GX, GY, GZ = np.meshgrid(*ax, indexing="ij")
P = np.stack([GX, GY, GZ], -1)


# ---------------------------------------------------------------- body.obj
def load_obj(path):
    v, f = [], []
    for l in open(path):
        if l.startswith("v "):
            v.append([float(t) for t in l.split()[1:4]])
        elif l.startswith("f "):
            i = [int(t.split("/")[0]) - 1 for t in l.split()[1:]]
            for k in range(1, len(i) - 1):
                f.append([i[0], i[k], i[k + 1]])
    return np.array(v), np.array(f)


V, Fc = load_obj(f"{ROOT}/body.obj")


def samples(V, Fc, step=0.12):
    a, b, c = V[Fc[:, 0]], V[Fc[:, 1]], V[Fc[:, 2]]
    n = np.cross(b - a, c - a)
    area = 0.5 * np.linalg.norm(n, axis=1)
    n /= np.maximum(2 * area, 1e-9)[:, None]
    cnt = np.maximum(1, np.ceil(area / step ** 2)).astype(int)
    idx = np.repeat(np.arange(len(Fc)), cnt)
    rng = np.random.default_rng(1)
    r1, r2 = np.sqrt(rng.random(len(idx))), rng.random(len(idx))
    p = (1 - r1)[:, None] * a[idx] + (r1 * (1 - r2))[:, None] * b[idx] + (r1 * r2)[:, None] * c[idx]
    return p, n[idx]


# keep the outer skin only: eyeballs, mouth bag and the like sit inside and do not matter
sp, sn = samples(V, Fc)
# face winding check: outward normals should point away from the neck axis
o = sp - np.array([0, 0, -1.0]) * 1.0
out = np.sign(np.mean(np.sum((sp - np.stack([0 * sp[:, 0], sp[:, 1], 0 * sp[:, 0] - 1], 1)) * sn, 1)))
sn = sn * out
print("winding sign", out, "samples", len(sp))
tree = cKDTree(sp)
flat = P.reshape(-1, 3)
near = (np.abs(flat[:, 0]) < 17) & (flat[:, 1] > -23)
d, j = tree.query(flat[near], k=6, workers=8)
q = flat[near][:, None] - sp[j]
s = np.sum(q * sn[j], -1).mean(1)
body = np.full(len(flat), 30.0)
body[near] = d[:, 0] * np.where(s >= 0, 1, -1)
body = body.reshape(N)
# below the open rim of the stub the sign means nothing: cut with the plane through that rim
e = np.sort(np.concatenate([Fc[:, [0, 1]], Fc[:, [1, 2]], Fc[:, [2, 0]]]), 1)
e, cnt = np.unique(e, axis=0, return_counts=True)
rim = np.unique(e[cnt == 1]); rim = V[rim][V[rim][:, 1] < -12]
ang = np.arctan2(rim[:, 0], rim[:, 2] + 3)
bins = np.linspace(-np.pi, np.pi, 37); mid_ = 0.5 * (bins[1:] + bins[:-1])
top_ = np.array([rim[(ang >= bins[k]) & (ang < bins[k + 1]), 1].max(initial=-99) for k in range(36)])
ok = top_ > -90
rimy = np.interp(np.arctan2(GX, GZ + 3), mid_[ok], top_[ok], period=2 * np.pi)
low = GY < rimy + 0.4
body[low] = 30.0
body = ndi.gaussian_filter(body, 0.6)


# ---------------------------------------------------------------- torso
def table(ys, vs):
    o = np.argsort(ys)
    return PchipInterpolator(np.array(ys)[o], np.array(vs)[o])


ha = table([-9, -12, -14, -16, -20, -30, -40, -50], [3, 7, 12, 15.5, 17.8, 18.4, 17.6, 17])
fz = table([-9, -12, -16, -20, -25, -30, -36, -50], [2.5, 3.4, 4.6, 6.6, 9.2, 10.6, 10.6, 11])
bz = table([-9, -10, -14, -20, -28, -36, -50], [-7.5, -8.4, -11.2, -13.4, -14.2, -13.4, -12])
A, Bf, Bb = ha(GY), fz(GY), bz(GY)
zc, hz = (Bf + Bb) / 2, (Bf - Bb) / 2
chest = ((np.abs(GX) / A) ** 2.35 + (np.abs(GZ - zc) / hz) ** 2.35) ** (1 / 2.35) < 1
chest &= GY < -9.5


def cone(a, b, ra, rb):
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - (a + t[..., None] * ab), axis=-1) < ra + (rb - ra) * t


occ = chest
for sx in (-1, 1):
    occ = occ | cone((sx * 6, -11.5, -4.6), (sx * 17.5, -17.6, -3.4), 2.4, 4.4)       # trapezius
    occ = occ | cone((sx * 18.4, -19.6, -2.8), (sx * 22.4, -44, -1.0), 5.1, 4.7)       # deltoid, upper arm
    occ = occ | cone((sx * 6.5, -26.5, 5.0), (sx * 12, -24.5, 3.5), 5.2, 4.6)          # pectorals


def soften(occ, sigma, level=0.5):
    ins = ndi.gaussian_filter(occ.astype(np.float32), sigma / VOX) > level
    d = (ndi.distance_transform_edt(~ins) - ndi.distance_transform_edt(ins)) * VOX
    return ndi.gaussian_filter(d, 1.2)


torso = soften(occ, 1.3)                               # what the tee lies on
# a padded lining bridges hollows: same body, much rounder
form = np.minimum(np.minimum(soften(occ | (body < 0), 2.6, 0.42), torso), body)
form = ndi.gaussian_filter(form, 1.2)


# ---------------------------------------------------------------- head sweep (clearance)
def sampler(vol):
    t = torch.tensor(vol, dtype=torch.float32, device=dev)[None, None]

    def f(p):
        g = (p - torch.tensor(LO, device=dev, dtype=torch.float32)) / torch.tensor(HI - LO, device=dev, dtype=torch.float32) * 2 - 1
        return F.grid_sample(t, g.flip(-1).view(1, -1, 1, 1, 3), align_corners=True, padding_mode="border").view(p.shape[:-1])
    return f


headvol = body.copy()
cut = GY < -8.5                                       # rigid part: jaw, chin, skull
headvol = np.where(cut, np.maximum(headvol, (-8.5 - GY)), headvol)
hs = sampler(headvol)
pt = torch.tensor(P, dtype=torch.float32, device=dev)
piv = torch.tensor([0, -7.0, -1.0], device=dev)
sweep = hs(pt)
for yaw in np.radians([-20, -10, 0, 10, 20]):
    for pit in np.radians([-10, 0, 10]):
        cy, sy, cp, sp_ = np.cos(yaw), np.sin(yaw), np.cos(pit), np.sin(pit)
        R = torch.tensor(np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cp, -sp_], [0, sp_, cp]]),
                         dtype=torch.float32, device=dev)
        sweep = torch.minimum(sweep, hs((pt - piv) @ R + piv))      # row vectors: p @ R == R^T p
sweep = sweep.cpu().numpy()
# redistance, the min of moved fields is good enough close to the surface
print("swept head: max |x| at y=-4:", np.abs(GX[(sweep < 0) & (np.abs(GY + 4) < .3)]).max(),
      " lowest chin y:", GY[(sweep < 0) & (GZ > 7)].min())
hard = np.minimum(np.minimum(form, body), sweep)

# ---------------------------------------------------------------- jacket pattern grid
fs = sampler(form)


def grad(f, p, h=0.25):
    e = torch.eye(3, device=dev) * h
    g = torch.stack([f(p + e[k]) - f(p - e[k]) for k in range(3)], -1)
    return g / g.norm(dim=-1, keepdim=True).clamp_min(1e-6)


def project(p, off, it=12):
    for _ in range(it):
        p = p - grad(fs, p) * (fs(p) - off)[..., None] * 0.8
    return p


def cast(c, dirs, off):
    """first hit from outside along rays that leave c"""
    t = torch.linspace(60, 2, 600, device=dev)
    hit = torch.full(dirs.shape[:-1], 2.0, device=dev)
    done = torch.zeros(dirs.shape[:-1], dtype=torch.bool, device=dev)
    for k in range(600):
        v = fs(c + dirs * t[k]) < off
        new = v & ~done
        hit[new] = t[k]
        done |= new
    return c + dirs * hit[..., None]


def loop(pts, n, w=None):
    pts = np.array(pts, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
    c = CubicSpline(s, pts)
    f = np.linspace(0, s[-1], 4000)
    q = c(f)
    ds = np.r_[0, np.linalg.norm(np.diff(q, axis=0), axis=1)]
    if w is not None:
        ds = ds * w(q)
    a = np.cumsum(ds)
    return c(np.interp(np.linspace(0, a[-1], n), a, f))


def weight(q):                                        # half the columns' density behind the shoulders
    return 0.5 + 0.5 / (1 + np.exp(-(q[:, 2] + 5.0) / 1.2))


NU, NC, NB = 257, 33, 129                             # columns, collar rows, body rows (share one row)
OFF = 1.0                                             # lining sits this far off the body

base_pts = [(-3.5, -17.2, 6.6), (-7.6, -14.8, 5.0), (-9.9, -12.0, 1.2), (-9.7, -10.6, -3.4), (-6.6, -10.2, -7.9),
            (0, -10.3, -10.2),
            (6.6, -10.2, -7.9), (9.7, -10.5, -3.4), (10.2, -11.8, 1.2), (9.2, -14.4, 5.0), (7.6, -17.0, 6.6)]
top_pts = [(-5.0, -10.9, 9.9), (-8.7, -9.0, 6.6), (-10.3, -6.4, 2.2), (-10.1, -3.9, -3.0), (-7.8, -2.9, -8.6),
           (0, -2.6, -12.3),
           (8.0, -2.7, -8.7), (10.5, -2.6, -3.4), (11.1, -4.2, 1.9), (10.8, -7.4, 6.8), (8.3, -10.9, 10.3)]
edgeL = PchipInterpolator([-44, -34, -26, -20, -17.2], [-0.9, -1.1, -1.7, -2.6, -3.5])
edgeR = PchipInterpolator([-44, -34, -28, -23, -19.5, -17.0], [1.7, 1.9, 2.6, 3.8, 5.5, 7.6])

base = torch.tensor(loop(base_pts, NU, weight), dtype=torch.float32, device=dev)
base = project(base, OFF)
top = torch.tensor(loop(top_pts, NU, weight), dtype=torch.float32, device=dev)

# hem: a slice at y = -42 seen from the axis, matched to the columns by weighted length
HEM = -42.0
c0 = torch.tensor([0.0, HEM, -2.0], device=dev)
phi = np.linspace(0, 2 * np.pi, 4001)
dirs = torch.tensor(np.stack([-np.sin(phi), 0 * phi, np.cos(phi)], 1), dtype=torch.float32, device=dev)   # from +z towards -x
hem = cast(c0, dirs, OFF).cpu().numpy()
i0 = np.argmin(np.abs(hem[:1500, 0] - edgeL(HEM)))
i1 = 2500 + np.argmin(np.abs(hem[2500:, 0] - edgeR(HEM)))
hem = torch.tensor(loop(hem[i0:i1 + 1:12], NU, weight), dtype=torch.float32, device=dev)

s = torch.linspace(0, 1, NB, device=dev)
C = torch.tensor([0.0, -33.0, -2.5], device=dev)
da, db = base - C, hem - C
da, db = da / da.norm(dim=-1, keepdim=True), db / db.norm(dim=-1, keepdim=True)
om = torch.acos((da * db).sum(-1).clamp(-1, 1))[:, None, None]
D = (torch.sin((1 - s)[None, :, None] * om) * da[:, None] + torch.sin(s[None, :, None] * om) * db[:, None]) / torch.sin(om)
G = cast(C, D / D.norm(dim=-1, keepdim=True), OFF)


def edge_curve(fx, y0, start):
    y = torch.linspace(float(start[1]), HEM, 600)
    p = torch.stack([torch.tensor(fx(y.numpy()), dtype=torch.float32), y, torch.full_like(y, 14.0)], -1).to(dev)
    for _ in range(60):                                # drop onto the form along z
        p[:, 2] -= (fs(p) - OFF).clamp(-.5, .5)
    a = torch.cat([torch.zeros(1, device=dev), (p[1:] - p[:-1]).norm(dim=-1).cumsum(0)]).cpu().numpy()
    q = p.cpu().numpy()
    t = np.linspace(0, a[-1], NB)
    return torch.tensor(np.stack([np.interp(t, a, q[:, k]) for k in range(3)], 1), dtype=torch.float32, device=dev)


G[0], G[-1] = edge_curve(edgeL, -17.2, base[0]), edge_curve(edgeR, -17.0, base[-1])
base[0], base[-1] = G[0, 0], G[-1, 0]
G[:, 0], G[:, -1] = base, hem
G[0, -1], G[-1, -1] = edge_curve(edgeL, 0, base[0])[-1], edge_curve(edgeR, 0, base[-1])[-1]
for it in range(6000):                                # harmonic relaxation on the surface
    m = 0.25 * (G[:-2, 1:-1] + G[2:, 1:-1] + G[1:-1, :-2] + G[1:-1, 2:])
    G[1:-1, 1:-1] = m
    if it % 10 == 9:
        G[1:-1, 1:-1] = project(G[1:-1, 1:-1], OFF, 2)
G[1:-1, 1:-1] = project(G[1:-1, 1:-1], OFF, 8)

# collar: a curved strip from the base loop to the top loop, tangent to neither, slightly S shaped
t = torch.linspace(0, 1, NC, device=dev)[None, :, None]           # 0 top, 1 base
upn = grad(fs, base)
mid = 0.5 * (top + base)[:, None] + 0.0
ctrl = (base + 3.0 * (0.35 * upn + torch.tensor([0, 1.0, 0], device=dev)))[:, None]
col = (1 - t) ** 2 * top[:, None] + 2 * t * (1 - t) * ctrl + t ** 2 * base[:, None]
J = torch.cat([col[:, :-1], G], 1)
print("jacket grid", tuple(J.shape))

# ---------------------------------------------------------------- tee pattern grid
TU, TV = 257, 129
TO = 0.35
fb = sampler(np.minimum(ndi.gaussian_filter(torso, 0.5) + 0.0, body))
fs_old, fs = fs, fb
neck = [(0.6, -16.5, 8), (-1.7, -14.6, 8), (-4.4, -12.4, 6), (-6.6, -11.2, 3.4), (-7.9, -9.9, -0.6), (-6.6, -9.2, -5.2), (0, -9.4, -9),
        (6.6, -9.2, -5.2), (7.9, -9.9, -0.6), (6.8, -11.2, 3.4), (5.2, -12.4, 6), (2.8, -14.6, 8), (0.6, -16.5, 8)]
n1 = loop(neck[:7], TU // 2 + 1, lambda q: 0.25 + 0.75 / (1 + np.exp(-(q[:, 2] - 1.0) / 1.0)))
n2 = loop(neck[6:], TU // 2 + 1, lambda q: 0.25 + 0.75 / (1 + np.exp(-(q[:, 2] - 1.0) / 1.0)))
nk = torch.tensor(np.concatenate([n1, n2[1:]]), dtype=torch.float32, device=dev)
for _ in range(80):                                    # drop the front along z, the rest along the gradient
    dlt = (fs(nk) - TO).clamp(-.4, .4)
    front = (nk[:, 2] > 2.0)
    nk[front, 2] -= dlt[front] * 0.7
    g = grad(fs, nk)
    nk[~front] -= (g * dlt[:, None])[~front] * 0.7
phi2 = np.linspace(0, 2 * np.pi, 4001)
c1 = torch.tensor([0.0, -37.0, -2.0], device=dev)
h2 = cast(c1, dirs, TO).cpu().numpy()
h2 = loop(h2[::12], TU, lambda q: 0.2 + 0.8 * (np.abs(q[:, 0]) < 11) * (q[:, 2] > 0) + 1e-3)
h2 = torch.tensor(h2, dtype=torch.float32, device=dev)
C2 = torch.tensor([0.0, -30.0, -2.5], device=dev)
da, db = nk - C2, h2 - C2
da, db = da / da.norm(dim=-1, keepdim=True), db / db.norm(dim=-1, keepdim=True)
om = torch.acos((da * db).sum(-1).clamp(-1, 1))[:, None, None]
s = torch.linspace(0, 1, TV, device=dev)
D = (torch.sin((1 - s)[None, :, None] * om) * da[:, None] + torch.sin(s[None, :, None] * om) * db[:, None]) / torch.sin(om)
T = cast(C2, D / D.norm(dim=-1, keepdim=True), TO)
T[:, 0], T[:, -1] = nk, h2
T[-1] = T[0]
for it in range(1500):
    W = torch.cat([T[-2:-1], T, T[1:2]], 0)            # periodic in u
    m = 0.25 * (W[:-2, 1:-1] + W[2:, 1:-1] + W[1:-1, :-2] + W[1:-1, 2:])
    k = torch.linspace(0, 1, TV - 2, device=dev)[None, :, None].clamp(0, 1)
    T[:, 1:-1] = T[:, 1:-1] + (m - T[:, 1:-1]) * (0.1 + 0.9 * k)
    T[-1] = T[0]
    if it % 10 == 9:
        T[:, 1:-1] = project(T[:, 1:-1], TO, 2)
T[:, 1:-1] = project(T[:, 1:-1], TO, 8)
print("tee grid", tuple(T.shape))

np.savez(f"{ROOT}/work/form.npz", lo=LO, hi=HI, form=form.astype(np.float32), hard=hard.astype(np.float32),
         body=body.astype(np.float32), torso=torso.astype(np.float32), sweep=sweep.astype(np.float32),
         J=J.cpu().numpy(), NC=NC, T=T.cpu().numpy())
