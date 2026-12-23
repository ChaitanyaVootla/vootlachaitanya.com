"""Puffer jacket, step 4: from simulated sheets to meshes with UVs, and detail maps.
    python jacket_04_mesh.py <jacket work folder> [sim name]
Writes work/meshes.npz (hi shell, hi tee, zip with uv) and object-space normal maps
work/shell_obj.npy, work/tee_obj.npy that carry the simulated surface plus the sewing:
stitch grooves, thread, rib, seams."""
import sys
import numpy as np, torch
import torch.nn.functional as F
from scipy.ndimage import gaussian_filter1d
from jacket_common import *
ROOT = sys.argv[1]; SIM = sys.argv[2] if len(sys.argv) > 2 else "sim2"
D = np.load(f"{ROOT}/work/{SIM}.npz")
X = torch.tensor(D["X"], device=dev); NC = int(D["NC"])
nu, nv = X.shape[1:3]
FLAP = 1.35
out = {}

# ------------------------------------------------------------------ UV rectangles (u0, v0, u1, v1), v up
A = 0.004
RO = (A, 0.262, 0.93, 1 - A)                           # shell, outside: collar top at v1
RI = (A, A, 0.93, 0.250)                               # inside of the collar
RL = (0.940, 0.505, 0.996, 1 - A)                      # inside of the fronts, below the collar
RR = (0.940, A, 0.996, 0.495)
NI = NC + int(0.16 * NC)                               # rows of lining that can be seen
KS = 0
while D["au"][KS, nv // 2] < 2.6: KS += 1              # columns of facing kept along the fronts


def rect(n, m, R):
    u = np.linspace(R[0], R[2], n)[:, None].repeat(m, 1); v = np.linspace(R[3], R[1], m)[None].repeat(n, 0)
    return np.stack([u, v], -1)


def flipq(q): return q[:, ::-1]


# smooth the sheets a touch: grid-scale chatter is not cloth
Xs = torch.stack([smooth_grid(X[0][None], 1)[0], smooth_grid(X[1][None], 1)[0]])
Xs[:, 0] = X[:, 0]; Xs[:, -1] = X[:, -1]
# close the fold at the top: both sheets meet on a common line
topm = 0.5 * (Xs[0, :, 0] + Xs[1, :, 0])
upv = Xs[:, :, 0] - Xs[:, :, 2]; upv = (upv[0] + upv[1]); upv = upv / upv.norm(dim=-1, keepdim=True)
topm = topm + 0.06 * upv
O = torch.cat([topm[:, None], Xs[0]], 1)               # one more row
I = torch.cat([topm[:, None], Xs[1][:, :NI]], 1)
IL = Xs[1][:KS + 1, NI - 1:]; IR = Xs[1][-(KS + 1):, NI - 1:]
charts = [(O, RO, True), (I, RI, False), (IL, RL, False), (IR, RR, False)]
# winding: outward normal of the outside is cross(du, dv); quads() goes i,j -> i,j+1 -> i+1,j+1
V, U, Q = [], [], []
base = 0
for G, Rr, outside in charts:
    n, m = G.shape[:2]
    q = quads(n, m, base); q = flipq(q) if outside else q
    V.append(G.reshape(-1, 3).cpu().numpy()); U.append(rect(n, m, Rr).reshape(-1, 2)); Q.append(q); base += n * m
out["shell_v"], out["shell_uv"], out["shell_f"] = map(np.concatenate, (V, U, Q))
wt = []
for k, (G, Rr, o) in enumerate(charts):
    z = G[..., 2].cpu().numpy(); y = G[..., 1].cpu().numpy()
    w = 0.15 + 0.5 / (1 + np.exp(-(z + 4) / 2))
    row = np.arange(G.shape[1])[None].repeat(G.shape[0], 0)
    if k < 2: w = np.where(row < NC, 0.7 + 0.5 / (1 + np.exp(-(z + 2) / 2)), w)
    w = w * np.where(y < -34, 0.45, 1)
    if k > 1: w = w * 0.3
    wt.append(w.ravel())
out["shell_w"] = np.concatenate(wt).astype(np.float32)
# one closed skin: the charts share their common edges (uv stays per corner)
offs = np.cumsum([0] + [g.shape[0] * g.shape[1] for g, _, _ in charts])
idx = [np.arange(g.shape[0] * g.shape[1]).reshape(g.shape[0], g.shape[1]) + offs[k] for k, (g, _, _) in enumerate(charts)]
remap = np.arange(offs[-1])
remap[idx[2][:, 0]] = idx[1][:KS + 1, -1]; remap[idx[3][:, 0]] = idx[1][-(KS + 1):, -1]
remap[idx[2][0, 1:]] = idx[0][0, NI + 1:nv + 1]; remap[idx[3][-1, 1:]] = idx[0][-1, NI + 1:nv + 1]
remap[idx[1][:, 0]] = idx[0][:, 0]; remap[idx[1][0]] = idx[0][0, :NI + 1]; remap[idx[1][-1]] = idx[0][-1, :NI + 1]
remap = remap[remap]
gapmax = np.linalg.norm(out["shell_v"] - out["shell_v"][remap], axis=1).max()
print("largest gap closed by the weld: %.4f cm" % gapmax)
out["shell_remap"] = remap
out["shell_charts"] = np.array([[offs[k], g.shape[0], g.shape[1], *r] for k, (g, r, _) in enumerate(charts)], float)
print("hi shell", len(out["shell_v"]), "verts,", len(out["shell_f"]) * 2, "tris")


# ------------------------------------------------------------------ low meshes: greedy insertion
from scipy.spatial import Delaunay


def simplify_line(P, n, w=None):
    """indices of n points that follow a polyline best"""
    P = np.asarray(P, float); m = len(P); w = np.ones(m) if w is None else w
    keep = [0, m - 1]
    while len(keep) < n:
        best = (0, None)
        for a, b in zip(keep[:-1], keep[1:]):
            if b - a < 2: continue
            t = np.linspace(0, 1, b - a + 1)[:, None]
            e = np.linalg.norm(P[a:b + 1] - (P[a] * (1 - t) + P[b] * t), axis=1) * w[a:b + 1] + 0.002 * (b - a) * w[a:b + 1] * np.minimum(t, 1 - t)[:, 0] * np.linalg.norm(P[b] - P[a])
            k = e.argmax()
            if e[k] > best[0]: best = (e[k], a + k)
        if best[1] is None: break
        keep = sorted(keep + [best[1]])
    return np.array(keep)


def greedy(G, W, edge, tris, name):
    """triangulate a sheet: keep adding the grid point that is furthest from the mesh. edge: [(i, j)] fixed rim points"""
    n, m = G.shape[:2]; G = G.reshape(n, m, 3)
    su = np.linalg.norm(np.diff(G, axis=0), axis=-1).mean(); sv = np.linalg.norm(np.diff(G, axis=1), axis=-1).mean()
    pts = np.unique(np.array(edge), axis=0)
    gi = np.stack(np.meshgrid(np.linspace(0, n - 1, 14).astype(int)[1:-1], np.linspace(0, m - 1, 6).astype(int)[1:-1], indexing="ij"), -1).reshape(-1, 2)
    pts = np.unique(np.concatenate([pts, gi]), axis=0)
    st = 2 if n * m > 200000 else 1                     # error is looked at on every other grid point
    ii, jj = np.meshgrid(np.arange(0, n, st), np.arange(0, m, st), indexing="ij"); q = np.stack([ii.ravel(), jj.ravel()], -1)
    Gq = G[q[:, 0], q[:, 1]]; Wq = W[q[:, 0], q[:, 1]]; sc = np.array([su, sv])
    while True:
        D_ = Delaunay(pts * sc, qhull_options="Qbb Qc Qz Q12 QJ" if False else "Qbb Qc Q12")
        if len(D_.simplices) >= tris: break
        t = D_.find_simplex(q * sc, tol=1e-9); t = np.maximum(t, 0)
        Tm = D_.transform[t]; b = np.einsum("nij,nj->ni", Tm[:, :2], q * sc - Tm[:, 2]); b = np.c_[b, 1 - b.sum(1)]
        P3 = G[pts[:, 0], pts[:, 1]][D_.simplices[t]]
        e = np.linalg.norm((P3 * b[..., None]).sum(1) - Gq, axis=1) * Wq
        o = np.lexsort((-e, t)); first = np.r_[True, t[o][1:] != t[o][:-1]]; c = o[first]; c = c[np.argsort(-e[c])]
        room = (tris - len(D_.simplices)) // 2 + 1
        c = c[:max(8, min(room, len(c) // 3))]
        new = np.unique(np.concatenate([pts, q[c]]), axis=0)
        if len(new) == len(pts): break
        pts = new
    f = D_.simplices.copy(); p = pts[f]
    d = (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 1, 1] - p[:, 0, 1]) * (p[:, 2, 0] - p[:, 0, 0])
    f = f[d != 0]; d = d[d != 0]; f[d < 0] = f[d < 0][:, ::-1]                      # turn like cross(du, dv)
    print(f"low {name}: {len(pts)} verts {len(f)} tris, weighted error p99 {np.percentile(e, 99):.3f} max {e.max():.3f} cm")
    return pts, f


def rim(sel):
    return [(int(i), int(j)) for i, j in sel]


def low_shell(tris):
    g = [c[0].cpu().numpy() for c in charts]; w = np.split(out["shell_w"], offs[1:-1])
    w = [w[k].reshape(g[k].shape[:2]) for k in range(4)]
    nO, mO = g[0].shape[:2]
    top = simplify_line(g[0][:, 0], 120, w[0][:, 0]); bot = simplify_line(g[0][:, -1], 60)
    interface = NI                                      # row of the outside chart where the two linings meet
    fr = {}
    for s_, col in (("L", 0), ("R", nO - 1)):
        a = simplify_line(g[0][col, :NI + 1], 26); b = simplify_line(g[0][col, NI:], 46) + NI
        fr[s_] = np.unique(np.r_[a, b])
    ks = np.unique(np.linspace(0, KS, 6).astype(int)); ins = np.unique(np.r_[ks, nO - 1 - ks, np.linspace(KS, nO - 1 - KS, 60).astype(int)])
    e0 = [(i, 0) for i in top] + [(i, mO - 1) for i in bot] + [(0, j) for j in fr["L"]] + [(nO - 1, j) for j in fr["R"]]
    e1 = [(i, 0) for i in top] + [(i, NI) for i in ins] + [(0, j) for j in fr["L"] if j <= NI] + [(nO - 1, j) for j in fr["R"] if j <= NI]
    m2 = g[2].shape[1]; jj = np.unique(np.linspace(0, m2 - 1, 24).astype(int))
    e2 = [(i, 0) for i in ks] + [(i, m2 - 1) for i in ks] + [(0, j - NI) for j in fr["L"] if j >= NI] + [(KS, j) for j in jj]
    e3 = [(KS - i, 0) for i in ks] + [(KS - i, m2 - 1) for i in ks] + [(KS, j - NI) for j in fr["R"] if j >= NI] + [(0, j) for j in jj]
    V_, U_, F_ = [], [], []; b = 0
    for k, (e, t) in enumerate(((e0, int(tris * .76)), (e1, int(tris * .19)), (e2, int(tris * .025)), (e3, int(tris * .025)))):
        p, f = greedy(g[k], w[k], e, t, f"shell chart {k}")
        if k: f = f[:, ::-1]
        uv = rect(g[k].shape[0], g[k].shape[1], charts[k][1])
        V_.append(g[k][p[:, 0], p[:, 1]]); U_.append(uv[p[:, 0], p[:, 1]]); F_.append(f + b); b += len(p)
    return map(np.concatenate, (V_, U_, F_))


# ------------------------------------------------------------------ object space normal maps
def normal_map(G, Rr, size, height=None, img=None):
    """bicubic position map over the chart, plus a height, to normals"""
    x0, x1 = Rr[0] * size - 0.5, Rr[2] * size - 0.5; y0, y1 = (1 - Rr[3]) * size - 0.5, (1 - Rr[1]) * size - 0.5
    px0, px1 = int(np.floor(x0)) - 6, int(np.ceil(x1)) + 6; py0, py1 = int(np.floor(y0)) - 6, int(np.ceil(y1)) + 6
    n, m = G.shape[:2]
    SS = 2
    xs = (torch.arange((px1 - px0) * SS, device=dev) + 0.5) / SS + px0 - 0.5; ys = (torch.arange((py1 - py0) * SS, device=dev) + 0.5) / SS + py0 - 0.5
    gu = ((xs - x0) / (x1 - x0)).clamp(0, 1) * 2 - 1; gv = ((ys - y0) / (y1 - y0)).clamp(0, 1) * 2 - 1
    grid = torch.stack(torch.meshgrid(gu, gv, indexing="ij"), -1)[None].flip(-1)      # (u, v) sampling of (nu, nv)
    samp = lambda t, mode: F.grid_sample(t.permute(2, 0, 1)[None], grid, mode=mode, align_corners=True, padding_mode="border")[0].permute(1, 2, 0)
    P = samp(G, "bicubic")
    if height is not None:
        N0 = normals(P)
        P = P + N0 * height(samp, xs, ys)[..., None]
    N = normals(P)
    N = N.permute(2, 0, 1)[None]
    N = F.avg_pool2d(N, SS)[0].permute(1, 2, 0)
    N = N / N.norm(dim=-1, keepdim=True)
    ix = slice(max(px0, 0), min(px1, size)); iy = slice(max(py0, 0), min(py1, size))
    img[iy, ix] = N[ix.start - px0: ix.stop - px0, iy.start - py0: iy.stop - py0].permute(1, 0, 2)
    return img


def stitch(d, s, pitch=0.22, w=0.045, deep=0.055):
    """groove with a thread running in it: d distance to the line, s position along it (cm)"""
    g = -deep * torch.exp(-(d / 0.085) ** 2)
    on = torch.sigmoid(((torch.sin(2 * np.pi * s / pitch)) + 0.35) * 6)
    hole = -0.018 * (1 - on) * torch.exp(-(d / 0.05) ** 2)
    return g + 0.017 * on * torch.exp(-(d / (w * 0.8)) ** 2) + hole


au, av = (torch.tensor(D[k], device=dev) for k in ("au", "av"))
JJ = torch.tensor(D["J"], device=dev)
F0 = torch.stack([torch.tensor(D[k], device=dev).clamp(0, 5) for k in ("dh", "dv", "dm", "zl", "zr")] + [au, av, JJ[..., 1]], -1)
pad = lambda t: torch.cat([t[:, :1], t], 1)


def shell_height(samp, xs, ys):
    f = samp(pad(F0), "bilinear")
    dh, dv, dm, zl, zr, a, b, y = f.unbind(-1)
    h = stitch(dh, a) + stitch(dv, b)
    h = h + 0.6 * stitch(dm, a)
    # top stitching next to the zip, on the padded side
    h = h + 0.8 * stitch((zl - 0.0).abs(), b, 0.26) + 0.8 * stitch(zr.abs(), b, 0.26)
    flapedge = 0.6 * stitch((a - 0.28).abs(), b, 0.26)
    return h + flapedge


def inner_height(samp, xs, ys):
    f = samp(pad(F0)[:, :NI + 1], "bilinear")
    dh, dv, dm, zl, zr, a, b, y = f.unbind(-1)
    return 0.8 * stitch(dm, a) + 0.8 * stitch(zl, b, 0.26) + 0.8 * stitch(zr, b, 0.26)


def line_dark(fields, Rr, size, keys):
    """1 off the seams, darker in the needle line"""
    n, m = fields.shape[:2]
    c = (torch.arange(size, device=dev) + 0.5) / size
    gu = (c - Rr[0]) / (Rr[2] - Rr[0]) * 2 - 1; gv = ((1 - c) - Rr[3]) / (Rr[1] - Rr[3]) * 2 - 1
    grid = torch.stack([gv[:, None].expand(size, size), gu[None].expand(size, size)], -1)[None]
    f = F.grid_sample(fields.permute(2, 0, 1)[None], grid, mode="bilinear", align_corners=True, padding_mode="border")[0]
    d = torch.stack([f[k] for k in keys]).amin(0); s_ = f[5] + f[6]
    on = 0.5 + 0.5 * torch.sin(2 * np.pi * s_ / 0.22)
    r = 1 - (0.45 + 0.2 * on) * torch.exp(-(d / 0.055) ** 2) - 0.12 * torch.exp(-(d / 0.18) ** 2)
    inside = (gu.abs() <= 1)[None] & (gv.abs() <= 1)[:, None]
    return torch.where(inside, r, torch.ones_like(r))


dark = line_dark(pad(F0), RO, 2048, (0, 1, 2, 3, 4)) * line_dark(pad(F0)[:, :NI + 1], RI, 2048, (2, 3, 4))
np.save(f"{ROOT}/work/shell_line.npy", dark.cpu().numpy().astype(np.float32))
img = torch.zeros(2048, 2048, 3, device=dev)
normal_map(O, RO, 2048, shell_height, img)
normal_map(I, RI, 2048, inner_height, img)
normal_map(IL, RL, 2048, None, img); normal_map(IR, RR, 2048, None, img)
# the lining shows its other side
xs = torch.arange(2048, device=dev) + 0.5
uu = xs / 2048; vv = 1 - xs / 2048
inner = (vv[:, None] < 0.256) & (uu[None] < 0.935) | (uu[None] > 0.935)
img = torch.where(inner[..., None], -img, img)
img[(img == 0).all(-1)] = torch.tensor([0, 0, 1.0], device=dev)
np.save(f"{ROOT}/work/shell_obj.npy", img.cpu().numpy().astype(np.float32))

# ------------------------------------------------------------------ tee
Td = np.load(f"{ROOT}/work/tee.npz")
Tx = smooth_grid(torch.tensor(Td["X"], device=dev)[None], 1)[0]; Tav = torch.tensor(Td["av"], device=dev)
Tx[-1] = Tx[0] = 0.5 * (Tx[0] + Tx[-1])
# the neckline is a sewn edge: even it out along its length, keeping the point of the V
_e = Tx.cpu().numpy(); _w = np.exp(-(Td["av"] / 1.2) ** 2)[..., None]
_l = np.linalg.norm(np.diff(_e[:, 0], axis=0), axis=1); _t = np.r_[0, np.cumsum(_l)]; _g = np.linspace(0, _t[-1], 2400)
def _even(c, t):
    q = np.stack([np.interp(_g, t, c[:, k]) for k in range(3)], 1); r = np.r_[2 * q[:1] - q[1:241][::-1], q, 2 * q[-1:] - q[-241:-1][::-1]]
    r = gaussian_filter1d(r, 0.55 / (_t[-1] / 2400), axis=0)[240:-240]; return np.stack([np.interp(t, _g, r[:, k]) for k in range(3)], 1)
for j in range(int((_w[:, :, 0].max(0) > 0.02).sum())):
    c = _e[:, j]; t_ = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]; t_ *= _t[-1] / t_[-1]
    c2_ = _even(c, t_); c2_[0] = c[0]; c2_[-1] = c[-1]; _e[:, j] = c + (c2_ - c) * _w[:, j]
Tx = torch.tensor(_e, device=dev, dtype=torch.float32)
N = normals(Tx)
N[0] = N[-1] = (N[1] + N[-2]) / (N[1] + N[-2]).norm(dim=-1, keepdim=True)
Tx = Tx + N * (0.055 * torch.sigmoid((1.9 - Tav) / 0.05))[..., None]      # the band is folded cloth, twice as thick
E0, NE = Tx[:, 0], N[:, 2]
NE = torch.tensor(gaussian_filter1d(NE.cpu().numpy(), 6, axis=0), device=dev); NE = NE / NE.norm(dim=-1, keepdim=True)
NE = NE.clone(); NE[0] = NE[-1] = (NE[0] + NE[-1]) / 2; Dn = E0 - Tx[:, 6]; Dn[0] = Dn[-1] = (Dn[0] + Dn[-1]) / 2; Dn = Dn - (Dn * NE).sum(-1, keepdim=True) * NE; Dn = Dn / Dn.norm(dim=-1, keepdim=True)
r = 0.085
roll = []
for a in np.radians([180, 140, 100, 60, 25]):
    roll.append(E0 + Dn * r * np.sin(a) + NE * r * (np.cos(a) - 1))
_tip = torch.exp(-(torch.minimum(torch.arange(len(E0), device=dev), torch.arange(len(E0), device=dev).flip(0)) / 12.0) ** 2)[:, None]
roll = [roll[0] - Dn * (0.35 - 0.25 * _tip) - 0.02 * NE] + roll
Tg = torch.cat([torch.stack(roll, 1), Tx], 1); nr = len(roll)
RT = (A, A, 1 - A, 1 - A)
n, m = Tg.shape[:2]
out["tee_charts"] = np.array([[0, n, m, *RT]], float)
out["tee_v"] = Tg.reshape(-1, 3).cpu().numpy(); out["tee_uv"] = rect(n, m, RT).reshape(-1, 2); out["tee_f"] = flipq(quads(n, m))
z = Tg[..., 2].cpu().numpy(); x = Tg[..., 0].cpu().numpy(); y = Tg[..., 1].cpu().numpy()
# only what the open jacket can show, and a margin under it
keep = ((z > -4) & (np.abs(x) < 13) & (y > -38)) | (np.arange(m)[None] < 190)
fk = keep.ravel()[out["tee_f"]].all(1); out["tee_f"] = out["tee_f"][fk]
out["tee_w"] = np.where((z > 0) & (np.abs(x) < 11) & (y > -34), 0.9, 0.15).ravel().astype(np.float32)
Tj = torch.tensor(Td["J"], device=dev)
nkl = torch.zeros(Tx.shape[0], device=dev); nkl[1:] = (Tj[1:, 0] - Tj[:-1, 0]).norm(dim=-1).cumsum(0)
Tf = torch.stack([torch.cat([-torch.ones_like(Tav[:, :nr]) * 0.1, Tav], 1), nkl[:, None].expand(-1, m), torch.minimum(nkl, nkl[-1] - nkl)[:, None].expand(-1, m)], -1)
# distance to the mitre: along the ring of the row, not of the neckline
ring = (Tg[1:] - Tg[:-1]).norm(dim=-1); cum = torch.zeros(n, m, device=dev); cum[1:] = ring.cumsum(0)
Tf[..., 2] = torch.minimum(cum, cum[-1:] - cum)


def tee_height(samp, xs, ys):
    f = samp(Tf, "bilinear"); v, s, mitre = f.unbind(-1)
    band = torch.sigmoid((1.86 - v) / 0.03)
    rib = 0.0055 * torch.sin(2 * np.pi * s / 0.21) * band * torch.sigmoid((v - 0.0) / 0.1)
    h = rib - 0.045 * torch.exp(-((v - 1.90) / 0.06) ** 2) - 0.05 * torch.exp(-(mitre / 0.05) ** 2) * band
    h = h + 0.012 * stitch((v - 2.25).abs(), s, 0.28) / 0.05                                # cover stitch under the band
    return h


timg = torch.zeros(1024, 1024, 3, device=dev)
normal_map(Tg, RT, 1024, tee_height, timg)
timg[(timg == 0).all(-1)] = torch.tensor([0, 0, 1.0], device=dev)
np.save(f"{ROOT}/work/tee_obj.npy", timg.cpu().numpy().astype(np.float32))
print("hi tee", len(out["tee_v"]))


# ------------------------------------------------------------------ zip
Xn = normals(Xs)[0].cpu().numpy(); Xo = Xs[0].cpu().numpy(); auN = D["au"]; rs = D["rside"]
def line(dist, target, src):
    """position on the sheet where dist == target, for every row"""
    r = np.zeros((nv, 3))
    for j in range(nv):
        d = dist[:, j]
        if d[0] > d[-1]: i = np.interp(target, d[::-1], np.arange(nu)[::-1])
        else: i = np.interp(target, d, np.arange(nu))
        k = min(int(i), nu - 2); t = i - k
        r[j] = src[k, j] * (1 - t) + src[k + 1, j] * t
    return r


sm = lambda a, s=5: gaussian_filter1d(a, s, axis=0, mode="nearest")
unit = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
zv, zf, zuv, zc = [], [], [], []
METAL = (0.50, 0.46, 0.42); TAPE = (0.115, 0.022, 0.010); PULL = (0.42, 0.40, 0.38)


def add(v, f, uv, c):
    b = sum(len(a) for a in zv)
    zv.append(np.asarray(v, float)); zf.extend([[i + b for i in q] for q in f]); zuv.append(np.asarray(uv, float)); zc.append(np.tile(c, (len(v), 1)))


cell = [0]
NCELL = 22
def box(c, B, T, Nn, b0, b1, t0, t1, n0, n1, col, faces=(0, 1, 2, 3, 4, 5)):
    """tapered block: b along the tooth, (t0,n0) half sizes at b0, (t1,n1) at b1; hard edges, own UV cell"""
    P = []
    for b, t, n in ((b0, t0, n0), (b1, t1, n1)):
        for st, sn in ((-1, -1), (1, -1), (1, 1), (-1, 1)): P.append(c + B * b + T * st * t + Nn * sn * n)
    P = np.array(P)
    fs = [(4, 5, 6, 7), (3, 2, 6, 7)[::1], (0, 1, 5, 4), (1, 2, 6, 5), (0, 3, 7, 4), (0, 1, 2, 3)]
    cx, cy = cell[0] % NCELL, cell[0] // NCELL; cell[0] += 1
    cs = 0.74 / NCELL
    vs, ff, uu = [], [], []
    mid = P.mean(0)
    for k, i in enumerate(faces):
        q = P[list(fs[i])]
        nrm = np.cross(q[1] - q[0], q[2] - q[0])
        if nrm @ (q.mean(0) - mid) < 0: q = q[::-1]
        a, bb = k % 3, k // 3
        x0, y0 = 0.255 + (cx + 0.04 + a * 0.32) * cs, 0.004 + (cy + 0.04 + bb * 0.48) * (0.99 / NCELL)
        w, h = 0.27 * cs, 0.42 * 0.99 / NCELL
        ff.append([len(vs) + t for t in range(4)]); vs += list(q); uu += [(x0, y0), (x0 + w, y0), (x0 + w, y0 + h), (x0, y0 + h)]
    add(vs, ff, uu, col)


info = {}
for side in ("L", "R"):
    if side == "L":
        P0 = sm(line(auN, FLAP, Xo)); Pin = sm(line(auN, FLAP - 0.75, Xo)); Nn = sm(line(auN, FLAP - 0.45, Xn), 9)
    else:
        P0 = sm(line(rs, 0.30, Xo)); Pin = sm(line(rs, 0.0, Xo)); Nn = sm(line(rs, 0.12, Xn), 9)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P0, axis=0), axis=1))]
    def at(t, a): return np.stack([np.interp(t, s, a[:, k]) for k in range(3)], -1)
    def frame(t):
        p = at(t, P0); T_ = unit(at(np.minimum(t + 0.15, s[-1]), P0) - at(np.maximum(t - 0.15, 0), P0)); B_ = at(t, Pin) - p
        B_ = unit(B_ - (B_ * T_).sum(-1, keepdims=True) * T_); N_ = np.cross(T_, B_); n_ = at(t, Nn)
        N_ = N_ * np.sign((N_ * n_).sum(-1, keepdims=True)); return p, T_, B_, N_
    # tape: a flat ribbon with a little thickness
    L = s[-1] - 0.35; n = int(L / 0.42); t = np.linspace(0.12, L, n)
    p, T_, B_, N_ = frame(t)
    b0, b1 = (0.02, 0.50) if side == "L" else (0.10, 0.62)
    lift = 0.10 if side == "L" else 0.03
    prof = [(b0, lift - 0.06), (b0 + 0.05, lift + 0.03), (b1 - 0.03, lift + 0.03), (b1, lift), (b1 - 0.03, lift - 0.04)]
    m = len(prof); v = np.stack([p + B_ * a + N_ * c for a, c in prof], 1).reshape(-1, 3)
    u0 = 0.01 if side == "L" else 0.13
    uvs = np.stack([np.tile(u0 + np.array([0, .02, .08, .09, .1]), n), np.repeat(np.linspace(0.995, 0.005, n), m)], -1)
    f = [[i * m + k, i * m + k + 1, (i + 1) * m + k + 1, (i + 1) * m + k] for i in range(n - 1) for k in range(m - 1)]
    a, b, c = v[f[2 * (m - 1) + 1][0]], v[f[2 * (m - 1) + 1][1]], v[f[2 * (m - 1) + 1][2]]
    if np.cross(b - a, c - a) @ N_[2] < 0: f = [q[::-1] for q in f]
    add(v, f, uvs, TAPE)
    pitch = 0.205
    tt = np.arange(0.35, L - 0.1, pitch)
    tt = tt[at(tt, P0)[:, 1] > -37.5]
    p, T_, B_, N_ = frame(tt)
    for i in range(len(tt)):
        c = p[i] + B_[i] * (b1 - 0.02) + N_[i] * (lift + 0.045)
        box(c, B_[i], T_[i], N_[i], -0.13, 0.13, 0.062, 0.045, 0.062, 0.047, METAL, (0, 1, 3, 4) if side == "L" else (0, 1, 2, 3, 4))
    info[side] = frame(np.array([0.55, 0.95, 1.6])); info[side + "b"] = (b1, lift)
# slider and pull, left hanging at the collar on the wearer's left front (+x)
p, T_, B_, N_ = info["R"]; b1, lift = info["Rb"]
c = p[0] + B_[0] * (b1 - 0.05) + N_[0] * (lift + 0.09)
def prism(c, A_, B_, N_, stations, col):
    """rounded bar: stations (a, half width, half thickness) along A_, chamfered section"""
    k = len(stations); P = []
    for a, w, h in stations:
        r = 0.45 * min(w, h)
        for b_, n_ in ((-w, -h + r), (-w + r, -h), (w - r, -h), (w, -h + r), (w, h - r), (w - r, h), (-w + r, h), (-w, h - r)): P.append(c + A_ * a + B_ * b_ + N_ * n_)
    P = np.array(P); f = [[i * 8 + q, i * 8 + (q + 1) % 8, (i + 1) * 8 + (q + 1) % 8, (i + 1) * 8 + q] for i in range(k - 1) for q in range(8)]
    f += [[0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7]] + [[(k - 1) * 8 + q for q in t] for t in ([0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7])]
    vs, ff, uu = [], [], []; mid = P.mean(0)
    cy = cell[0] // NCELL + 1; cell[0] = (cy + 1) * NCELL; y0, dy = 0.004 + cy * 0.99 / NCELL, 0.9 * 0.99 / NCELL; dx = 0.74 / len(f)
    for t, i in enumerate(f):
        q = P[i]; nrm = np.cross(q[1] - q[0], q[2] - q[0]); ref = q.mean(0) - (mid if t >= (k - 1) * 8 else P[(t // 8) * 8:(t // 8) * 8 + 16].mean(0))
        if nrm @ ref < 0: q = q[::-1]
        ff.append([len(vs) + e_ for e_ in range(4)]); vs += list(q); x0 = 0.255 + t * dx; uu += [(x0, y0), (x0 + 0.85 * dx, y0), (x0 + 0.85 * dx, y0 + dy), (x0, y0 + dy)]
    add(vs, ff, uu, col)


prism(c, T_[0], B_[0], N_[0], [(-0.36, 0.17, 0.09), (-0.28, 0.24, 0.13), (0.10, 0.25, 0.14), (0.34, 0.17, 0.12), (0.40, 0.12, 0.08)], PULL)
prism(c + N_[0] * 0.15, T_[0], B_[0], N_[0], [(-0.20, 0.05, 0.03), (-0.12, 0.05, 0.10), (0.12, 0.05, 0.10), (0.20, 0.05, 0.03)], PULL)
sg = 1.0 if T_[0][1] < 0 else -1.0                                    # hang down the zip, falling away from it a little
down = unit(T_[0] * sg + 0.20 * N_[0] + 0.30 * B_[0]); wd = unit(np.cross(down, N_[0])); nn = np.cross(wd, down)
c2 = c + N_[0] * 0.22 + B_[0] * 0.05
prism(c2, down, wd, nn, [(0.0, 0.09, 0.03), (0.06, 0.12, 0.035), (0.40, 0.10, 0.03), (0.50, 0.15, 0.045), (1.15, 0.17, 0.045), (1.30, 0.14, 0.04), (1.36, 0.08, 0.03)], PULL)
out["zip_v"], out["zip_uv"], out["zip_c"] = map(np.concatenate, (zv, zuv, zc)); out["zip_f"] = np.array(zf)
print("zip", len(out["zip_v"]), "verts", 2 * len(zf), "tris; teeth cells", cell[0], "of", NCELL ** 2)
lv, luv, lf = low_shell(31500)
np.savez(f"{ROOT}/work/low_shell.npz", v=lv, uv=luv, f=lf)
n, m = Tg.shape[:2]; g = Tg.cpu().numpy()
wT = out["tee_w"].reshape(n, m)
rl = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g[:, nr], axis=0), axis=1) * np.where(g[1:, nr, 2] > 1, 1, 0.35))]
nk_ = np.unique(np.searchsorted(rl, np.linspace(0, rl[-1], 96)).clip(0, n - 1))
# rolled edge: plain strips on the same columns; everything below it: greedy
c_ = len(nk_); strip = np.array([(i, j) for i in nk_ for j in range(nr + 1)]); q_ = quads(c_, nr + 1)[:, ::-1]
fs_ = np.concatenate([q_[:, [0, 1, 2]], q_[:, [0, 2, 3]]])
e = [(i, 0) for i in nk_] + [(i, m - 1 - nr) for i in np.linspace(0, n - 1, 40).astype(int)] + [(a, j) for j in np.unique(np.linspace(0, m - 1 - nr, 30).astype(int)) for a in (0, n - 1)]
p, f = greedy(g[:, nr:], wT[:, nr:], e, 9000, "tee"); p = p + [0, nr]
key = {tuple(t): k for k, t in enumerate(strip)}                         # share the row where the two meet
ren = np.array([key.get(tuple(t), -1) for t in p]); fresh = ren < 0; ren[fresh] = len(strip) + np.arange(fresh.sum())
p = np.concatenate([strip, p[fresh]]); f = np.concatenate([fs_, ren[f]])
f = f[keep.ravel()[(p[:, 0] * m + p[:, 1])[f]].all(1)]
u_ = np.unique(f); new = np.full(len(p), -1); new[u_] = np.arange(len(u_)); p = p[u_]; f = new[f]
print("tee kept", len(f), "tris")
np.savez(f"{ROOT}/work/low_tee.npz", v=g[p[:, 0], p[:, 1]], uv=rect(n, m, RT)[p[:, 0], p[:, 1]], f=f)
np.savez(f"{ROOT}/work/meshes.npz", **out)

# ------------------------------------------------------------------ tiling nylon: plain weave, 64 x 64 threads
n, th = 512, 64
SS = 4; g = (np.arange(n * SS) + 0.5) / (n * SS)
Xg, Yg = np.meshgrid(g, g)
rng = np.random.default_rng(4)
jit = lambda k: rng.normal(0, 1, k)
wa, wb = 1 + 0.10 * jit(th), 1 + 0.10 * jit(th)
i, j = (Xg * th).astype(int) % th, (Yg * th).astype(int) % th
fx, fy = Xg * th % 1, Yg * th % 1
cx, cy = np.sin(np.pi * fx) ** 0.7, np.sin(np.pi * fy) ** 0.7            # round thread profiles
sgn = np.where((i + j) % 2 == 0, 1, -1)
over = np.sin(np.pi * fx) * np.sin(np.pi * fy)
warp = cx * wa[i] + 0.55 * sgn * over; weft = cy * wb[j] - 0.55 * sgn * over
h = np.maximum(warp, weft)
f1 = 2 * np.pi
soft = sum(a * np.sin(f1 * (p * Xg + q * Yg) + ph) for a, p, q, ph in [(.5, 1, 2, .3), (.4, 3, -1, 1.7), (.3, 2, 5, 4.), (.25, -5, 3, 2.2)])
h = h * 0.10 / th + soft * 0.0006
dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 / (n * SS)); dy = -(np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 / (n * SS))
Nm = np.stack([-dx, -dy, np.ones_like(h)], -1)
Nm = Nm.reshape(n, SS, n, SS, 3).mean((1, 3)); Nm /= np.linalg.norm(Nm, axis=-1, keepdims=True)
from PIL import Image
import os
os.makedirs(f"{ROOT}/out", exist_ok=True)
Image.fromarray(np.round((Nm * 0.5 + 0.5) * 255).astype(np.uint8)).save(f"{ROOT}/out/nylon_normal.png")
print("nylon tilt p95 deg", np.degrees(np.arccos(np.percentile(Nm[..., 2], 5))))
