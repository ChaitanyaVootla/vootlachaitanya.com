"""Fit one head shape to every reference photo together; each photo has its own camera, pose and expression.
Usage: python 04_fit.py <work_dir>"""
import sys, os, json, numpy as np, cv2
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot
import scipy.sparse as sp, scipy.sparse.linalg as spl
from raster import draw, tris, normals, persp
W_ = sys.argv[1]; P = lambda *n: os.path.join(W_, *n); d = np.load(P("ict.npz")); N, I, E = [d[k].astype(np.float64) for k in ("neutral", "identity", "expression")]; names = [str(s) for s in d["expression_names"]]; T, q = tris(d["quads"]); mats = d["mats"][q]; nv = 11248; Tf = T[(T < nv).all(1)]
c = np.load(P("corr.npz")); ok = (c["idx"][:, 0] >= 0) & (c["spread"] < .7); L = np.nonzero(ok)[0]; ix, wt = c["idx"][L], c["wt"][L]; at = lambda X: (X[..., ix, :] * wt[:, :, None]).sum(-2)
OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]; BROW = [70,63,105,66,107,55,65,52,53,46,300,293,334,296,336,285,295,282,283,276]
EYE = [33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246,263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466]; LIP = [61,146,91,181,84,17,314,405,321,375,291,185,40,39,37,0,267,269,270,409,78,95,88,178,87,14,317,402,318,324,308,191,80,81,82,13,312,311,310,415]
w = np.ones(478); w[OVAL] = .25; w[BROW] = .7; w[EYE] = 2.4; w[LIP] = 1.8; w[468:] = .6; w /= 1 + c["spread"] * 1.5; w = w[L]
use = [i for i, n in enumerate(names) if n.startswith(("brow", "eyeSquint", "eyeBlink", "eyeWide", "eyeLook", "mouthPress", "mouthShrug", "mouthFrown", "mouthSmile", "jawOpen", "cheekSquint", "mouthRoll", "mouthPucker"))]; ni, ne = len(I), len(use); EU = E[use]
class V: pass
def profile(m):                                                                      # a side view, which the landmark detector cannot read: a few hand-placed points and a traced outline
    o = V(); o.name = m["name"]; o.W, o.H = m["size"]; o.img = None; o.c = np.array([o.W/2, o.H/2]); o.f_known = True; o.f0 = m["f"]; o.s = m["f"]/m["dist"]*14.6/237; o.lm = np.zeros((len(L), 2)); o.w = np.zeros(len(L))
    for k, xy in m["marks"].items(): j = np.nonzero(L == int(k))[0]; o.lm[j] = xy; o.w[j] = m["w"]*2
    o.x = np.concatenate([[0, m["yaw"], 0], [(m["at"][0]-o.c[0])*m["dist"]/m["f"], -(m["at"][1]-o.c[1])*m["dist"]/m["f"], -m["dist"]], [np.log(o.f0)], np.zeros(ne)]); o.e0 = np.zeros(ne); o.out = np.array([[x, y, m["side"]] for x, y in m["outline"]], float); o.sil = None; o.seg = None; o.yaw = m["yaw"]; return o
views = []
for m in json.load(open(P("views.json"))):
    if "marks" in m: views.append(profile(m)); continue
    z = np.load(P("views", m["name"] + ".npz"), allow_pickle=False); o = V(); o.name = m["name"]; o.img = z["img"]; o.lm = z["pts"].astype(np.float64)[L, :2]; o.c = z["center"]; o.seg = z["seg"].astype(np.float32); o.H, o.W = o.img.shape[:2]; bs = json.loads(str(z["bs"])); o.e0 = np.array([bs.get(names[i], 0) for i in use]) * .45
    o.s = np.ptp(z["pts"][:, 0]) / 237; f0 = float(z["f"]); o.f_known = f0 > 0; o.f0 = f0 or m["f_guess"]; o.x = np.concatenate([[0, 0, 0], [0, 0, -o.f0 * 14.6 / np.ptp(z["pts"][:, 0])], [np.log(o.f0)], o.e0]); o.w = w * m.get("w", 1); mid = o.lm.mean(0); o.x[3] = (mid[0] - o.c[0]) * -o.x[5] / o.f0; o.x[4] = -(mid[1] - o.c[1]) * -o.x[5] / o.f0
    ray = np.array([o.x[3], o.x[4], o.x[5]]); o.x[:3] = [-np.arctan2(ray[1], -ray[2]) * 0, 0, 0]
    cat = o.seg.argmax(0); lm_all = z["pts"]; ys = np.linspace(lm_all[2, 1], lm_all[152, 1] - .02 * o.H, 30).astype(int); o.out = []; g = max(3, o.W // 90)
    for y in ys:                                                                     # cheek and jaw outline, only where plain background is behind it
        xs = np.nonzero(np.isin(cat[y], [1, 2, 3]))[0]
        for s_, xe in ((-1, xs.min()), (1, xs.max())):
            k = np.clip(xe + s_ * np.arange(g, 3 * g), 0, o.W - 1)
            if g < xe < o.W - g and (cat[y, k] == 0).all(): o.out.append((xe - s_ * .22 * o.f0 / -o.x[5], y, s_))
    o.out = np.array(o.out, float).reshape(-1, 3); o.sil = None; views.append(o)
def jac(o, P0, B, a):
    x = o.x; R, t, f = Rot.from_rotvec(x[:3]).as_matrix(), x[3:6], np.exp(x[6]); X = P0 + np.tensordot(np.concatenate([a, x[7:]]), B, 1); rx = X @ R.T; p = rx + t; z = -p[:, 2]; n = len(X); u = np.stack([o.c[0] + f*p[:, 0]/z, o.c[1] - f*p[:, 1]/z], 1)
    G = np.zeros((n, 2, 3)); G[:, 0, 0] = f/z; G[:, 0, 2] = f*p[:, 0]/z**2; G[:, 1, 1] = -f/z; G[:, 1, 2] = -f*p[:, 1]/z**2; sk = np.zeros((n, 3, 3)); sk[:, 0, 1], sk[:, 0, 2], sk[:, 1, 0], sk[:, 1, 2], sk[:, 2, 0], sk[:, 2, 1] = rx[:, 2], -rx[:, 1], -rx[:, 2], rx[:, 0], rx[:, 1], -rx[:, 0]
    return u, np.einsum("nij,knj->nik", G @ R, B[:ni]), np.concatenate([G @ sk, G, (u - o.c)[:, :, None], np.einsum("nij,knj->nik", G @ R, B[ni:])], 2)
Bl = np.concatenate([at(I), at(EU)]); Nl = at(N); BU = np.concatenate([I[:, :nv], EU[:, :nv]]); a = np.zeros(ni); nl = 7 + ne; full = lambda a, o: N + np.tensordot(a, I, 1) + np.tensordot(o.x[7:], EU, 1)
def pix(o, v): p = v @ Rot.from_rotvec(o.x[:3]).as_matrix().T + o.x[3:6]; f = np.exp(o.x[6]); return np.stack([o.c[0] + f*p[:, 0]/-p[:, 2], o.c[1] - f*p[:, 1]/-p[:, 2]], 1)
for it in range(6):
    REG = [5, 3, 2.2, 1.9, 1.9, 1.9][it] * len(views) ** .5
    for _ in range(14):
        M = np.zeros((ni + nl * len(views),) * 2); g = np.zeros(len(M)); M[np.arange(ni), np.arange(ni)] += REG**2; g[:ni] += REG**2 * a
        for vi, o in enumerate(views):
            s = slice(ni + vi*nl, ni + (vi+1)*nl); rows = []; u, Ja, Jv = jac(o, Nl, Bl, a); r = (u - o.lm) / o.s * o.w[:, None]; rob = 1 / (1 + (np.abs(r) / 3)**2)**.25; k = (o.w[:, None] * rob / o.s)[..., None]; rows.append(((Ja*k).reshape(-1, ni), (Jv*k).reshape(-1, nl), (r*rob).ravel()))
            if o.sil is not None and len(o.sil[0]): vix, tg, n2 = o.sil; u, Ja, Jv = jac(o, N[vix], BU[:, vix], a); k = .6 / o.s; rows.append((np.einsum("ni,nik->nk", n2, Ja)*k, np.einsum("ni,nik->nk", n2, Jv)*k, ((u - tg) * n2).sum(1)*k))
            for A, B, r in rows: M[:ni, :ni] += A.T@A; M[:ni, s] += A.T@B; M[s, :ni] += B.T@A; M[s, s] += B.T@B; g[:ni] += A.T@r; g[s] += B.T@r
            D = np.concatenate([[1e-3, 1e-3 if o.seg is not None else 300, 1e-3], [1e-3]*3, [60 if o.f_known else 12], np.where(o.x[7:] < 0, 60, 7)])**2; M[s, s] += np.diag(D); g[s] += D * np.concatenate([[0, 0 if o.seg is not None else o.x[1] - o.yaw, 0], np.zeros(3), [o.x[6] - np.log(o.f0)], np.where(o.x[7:] < 0, o.x[7:], o.x[7:] - o.e0)])
        st = np.linalg.solve(M + np.eye(len(M))*1e-4, -g); mx = np.abs(st[:ni]).max(); k = min(1, 2.5/max(mx, 1e-9)); a += k*st[:ni]
        for vi, o in enumerate(views): dv = k*st[ni+vi*nl:ni+(vi+1)*nl]; ang = min(1, .3/max(np.abs(dv[:3]).max(), 1e-9)); o.x[:3] = (Rot.from_rotvec(dv[:3]*ang) * Rot.from_rotvec(o.x[:3])).as_rotvec(); o.x[3:] += dv[3:]*ang
        if np.abs(st).max() < 1e-3: break
    for o in views:
        v = full(a, o)[:nv]; n = normals(v, Tf); R = Rot.from_rotvec(o.x[:3]).as_matrix(); vw = -(v@R.T + o.x[3:6]); vw /= np.linalg.norm(vw, axis=1, keepdims=True); fc = ((n@R.T)*vw).sum(1); u = pix(o, v); ks, tg, nn = [], [], []; cand = np.nonzero((np.abs(fc) < .25) & (v[:, 2] > -1) & (np.abs(v[:, 0]) < 7.6) & (v[:, 1] > -9))[0]
        for xo, yo, s_ in o.out:
            j = cand[(np.abs(u[cand, 1] - yo) < 3*o.s) & ((u[cand, 0] - o.c[0] - (u[cand, 0].mean() - o.c[0])) * s_ > 0)]
            if len(j): j = j[np.argmax(u[j, 0]*s_)]; ks.append(j); tg.append((xo, yo)); m2 = (n[j]@R.T)[:2]*[1, -1]; nn.append(m2/np.linalg.norm(m2))
        o.sil = (np.array(ks, int), np.array(tg).reshape(-1, 2), np.array(nn).reshape(-1, 2))
    if it in (0, 2, 5): print(f"pass {it}: |id| {np.linalg.norm(a):.1f}  " + "  ".join(f"{o.name} {np.linalg.norm(pix(o, at(full(a,o)[None])[0]) - o.lm, axis=1).mean()/o.s:.2f}" for o in views) + "   (px at a 237 px wide face)")
for o in views: print(f"  {o.name:9s} yaw/pitch/roll {Rot.from_rotvec(o.x[:3]).as_euler('YXZ', degrees=True).round(1)} distance {-o.x[5]:.0f} cm, focal {np.exp(o.x[6]):.0f}, outline rows {len(o.out)}")
# Last millimetres: one smooth bend shared by every photo, so side views settle the depth.
ed = np.unique(np.sort(np.concatenate([Tf[:, [0,1]], Tf[:, [1,2]], Tf[:, [2,0]]]), 1), axis=0); A = sp.coo_matrix((np.ones(len(ed)*2), (np.r_[ed[:,0], ed[:,1]], np.r_[ed[:,1], ed[:,0]])), (nv, nv)).tocsr(); Lp = sp.diags(1/np.maximum(np.asarray(A.sum(1)).ravel(), 1)) @ A - sp.eye(nv)
base = N + np.tensordot(a, I, 1); s = (L < 468) & ~np.isin(L, OVAL); si = np.nonzero(s)[0]; C = sp.coo_matrix((wt[s].ravel(), (np.repeat(np.arange(len(si)), 3), ix[s].ravel())), (len(si), nv)).tocsr(); far = sp.diags((((base[:nv, 2] < 1) | (base[:nv, 1] < -9)) * .6 + 2e-4)); n3 = len(si); Hh, gg = np.tile(np.eye(3)*.25, (n3, 1, 1)), np.zeros((n3, 3))
for o in views:                                                                      # each landmark: the 3D shift that best satisfies all photos at once
    X = at(full(a, o)); R = Rot.from_rotvec(o.x[:3]).as_matrix(); f = np.exp(o.x[6]); p = X[s]@R.T + o.x[3:6]; z = -p[:, 2]; r = (o.lm[s] - pix(o, X)[s]) * (z/f)[:, None]
    Gx = np.stack([np.ones_like(z), 0*z, p[:, 0]/z], 1)@R; Gy = np.stack([0*z, -np.ones_like(z), -p[:, 1]/z], 1)@R; ww = o.w[s]**2
    for Gk, rk in ((Gx, r[:, 0]), (Gy, r[:, 1])): Hh += (ww[:, None, None]*Gk[:, :, None]*Gk[:, None, :]); gg += (ww*rk)[:, None]*Gk
shift = np.linalg.solve(Hh, gg[..., None])[..., 0]; wl = np.minimum(w[s], 1.5)**2 * .6
for o in (k for k in views if k.seg is None):                                         # the traced profile pulls the ridge of the nose, lips and chin straight out or in
    vix, tg, n2 = o.sil; R = Rot.from_rotvec(o.x[:3]).as_matrix(); v = full(a, o)[vix]; z = -(v@R.T + o.x[3:6])[:, 2]; e = ((tg - pix(o, v))*n2).sum(1)*z/np.exp(o.x[6]); dirn = np.stack([n2[:, 0], -n2[:, 1], 0*z], 1)@R; vix, first = np.unique(vix, return_index=True)
    C = sp.vstack([C, sp.coo_matrix((np.ones(len(vix)), (np.arange(len(vix)), vix)), (len(vix), nv))]).tocsr(); wl = np.r_[wl, np.full(len(vix), .5)]; shift = np.vstack([shift, (np.clip(e, -.7, .7)[:, None]*dirn)[first]]); print("profile outline off by", np.abs(e).mean().round(3), "cm before the bend")
fac = spl.splu((Lp.T@Lp*70 + far + C.T@sp.diags(wl)@C).tocsc(), permc_spec="MMD_AT_PLUS_A", options=dict(SymmetricMode=True)); bend = np.stack([fac.solve(C.T@(wl*shift[:, k])) for k in range(3)], 1); print("bend cm: mean", np.linalg.norm(bend, axis=1).mean().round(3), "max", np.linalg.norm(bend, axis=1).max().round(3))
dd, jj = cKDTree(base[:nv]).query(base[nv:], k=6); ww = 1/(dd+.05)**2; ww /= ww.sum(1, keepdims=True); B = np.vstack([bend, (bend[jj]*ww[..., None]).sum(1)])
for lo, hi in [(21451, 23021), (23021, 24591), (14062, 21451)]: B[lo:hi] = B[lo:hi].mean(0)                        # eyeballs, and teeth with gums, move as solid pieces
o = next(k for k in views if k.seg is None); m_ = next(m for m in json.load(open(P("views.json"))) if "marks" in m); R = Rot.from_rotvec(o.x[:3]).as_matrix(); box = m_["ear"]       # ears: placed and sized from the side view, and laid closer to the head
side_ = {sx: (N[:nv, 0]*sx > 7.3) & (N[:nv, 1] > -2.05) & (N[:nv, 1] < 3.65) & (np.abs(N[:nv, 2]) < 1.85) for sx in (1, -1)}; fall = {sx: (lambda k: k*k*(3 - 2*k))(np.clip(1 - cKDTree((base + B)[:nv][e]).query((base + B)[:nv])[0]/3.2, 0, 1)) for sx, e in side_.items()}
for _ in range(5):
    v = full(a, o) + B; e = side_[1]; u = pix(o, v[:nv][e]); zc = -(v[:nv][e]@R.T + o.x[3:6])[:, 2].mean(); k = zc/np.exp(o.x[6]); hv, wv = np.ptp(u[:, 1]), np.ptp(u[:, 0]); ky, kz = (box[3]-box[1])/hv, (box[2]-box[0])/wv; dy = -((box[1]+box[3])/2 - (u[:, 1].min()+u[:, 1].max())/2)*k; dz = -((box[0]+box[2])/2 - (u[:, 0].min()+u[:, 0].max())/2)*k; print(f"ear: {hv:.0f}x{wv:.0f} px against {box[3]-box[1]}x{box[2]-box[0]}, shift y {dy:.2f} z {dz:.2f} cm")
    for sx, e in side_.items():
        m = (base + B)[:nv]; c0 = m[e].mean(0); off = np.zeros_like(m); off[:, 1] = (m[:, 1] - c0[1])*(ky - 1) + dy; off[:, 2] = (m[:, 2] - c0[2])*(kz - 1) + dz
        if _ == 0: root = np.percentile(m[e][:, 0]*sx, 8); off[:, 0] = -np.clip(m[:, 0]*sx - root, 0, None)*(1 - m_["ear_out"])*sx
        B[:nv] += off*fall[sx][:, None]
m = (base + B)[:nv]; up = lambda x, lo, hi: (lambda t: t*t*(3 - 2*t))(np.clip((x - lo)/(hi - lo), 0, 1))       # the model's neck is slimmer than his
B[:nv, 0] += m[:, 0]*.17*up(-m[:, 1], 6.8, 9.6)*(1 - up(m[:, 2], 3.5, 7.5))*(1 - up(-m[:, 1], 10.5, 13.5))


def smooth_neck(m, F, keep=.2, trace=.3):
    """The model's neck has the cords of a bodybuilder and a hard edge under the jaw. Replace it, from jaw to chest, by a plain neck of the same girth."""
    from scipy.sparse.linalg import spsolve
    old, n, y = m, len(m), m[:, 1]
    # 1. The radius around the neck's axis as a smooth function of angle and height.
    axis = -1.5
    ang, far = np.arctan2(m[:, 0], m[:, 2] - axis), np.hypot(m[:, 0], m[:, 2] - axis)
    ring = (y < -9.6) & (y > -19)
    shape = lambda a, y: np.stack([np.cos(j*a)*((y + 14)/5)**e for j in range(6) for e in range(5)], 1)
    X, w = shape(ang[ring], y[ring]), np.ones(ring.sum())
    stiff = np.diag([2e-5*(j**4 + e**4)*ring.sum() for j in range(6) for e in range(5)])
    for _ in range(3):
        c = np.linalg.solve((X*w[:, None]).T@X + stiff, (X*w[:, None]).T@far[ring])
        w = 1/(1 + ((far[ring] - X@c)/.4)**2)
    d = (shape(ang, y)@c - far)*up(-y, 8.8, 10.8)*(1 - up(-y, 17, 19))
    m = m + np.stack([d*np.sin(ang), 0*d, d*np.cos(ang)], 1)
    # 2. A thin plate that bends least, held at the jaw and at the chest. It starts higher up behind the jaw.
    pair, times = np.unique(np.sort(np.concatenate([F[:, k] for k in ([0, 1], [1, 2], [2, 0])]), 1), axis=0, return_counts=True)
    rim = np.unique(pair[times == 1])
    for _ in range(2):
        side = [m[F[:, (k + 2) % 3]] - m[F[:, (k + 1) % 3]] for k in range(3)]
        size = np.linalg.norm(np.cross(side[0], side[1]), axis=1)
        W = sum(sp.coo_matrix((np.clip(-(side[(k + 1) % 3]*side[(k + 2) % 3]).sum(1)/np.maximum(size, 1e-6), .05, 4)/2, (F[:, (k + 1) % 3], F[:, (k + 2) % 3])), (n, n)) for k in range(3)).tocsr()
        W = W + W.T
        area = np.bincount(F.ravel(), np.repeat(size/6, 3), n).clip(1e-3)
        L = sp.diags(np.asarray(W.sum(1)).ravel()) - W
        start = 8.8 - 2.6*up(-m[:, 2], -1.5, 2.5)
        free = up(-m[:, 1], start, start + 2.2)*(1 - up(-m[:, 1], 16.5, 19))
        hold = keep + 400*(1 - free)**4
        hold[rim] = 400
        A = (L.T@sp.diags(1/area)@L + sp.diags(hold*area)).tocsc()
        m = m + (np.stack([spsolve(A, hold*area*m[:, k]) for k in range(3)], 1) - m)*(free > 0)[:, None]
    return m + (old - m)*trace


m = (base + B)[:nv]; B[:nv] += smooth_neck(m, T[(T < nv).all(1)]) - m


def under_chin(m, full=.92):
    """Make the line from chin to neck a soft curve, not a corner. No crease, and nothing above the jaw moves."""
    x, y, z = m.T
    away = np.hypot((y + 10.3)*.92, z - 6.55)
    k = np.exp(-(np.abs(x)/4.6)**2.6 - (away/1.95)**2.2)*up(-y, 8.5, 9.5)
    return m + full*k[:, None]*np.stack([.16*np.tanh(x/3), np.full(len(m), -.80), np.full(len(m), .58)], 1)


m = (base + B)[:nv]; B[:nv] += under_chin(m) - m
fit_ = [k for k in views if k.seg is not None]; rest = np.average([k.x[7:] for k in fit_], 0, [m.get("w", 1) if m["name"] != "x" else 0 for m in json.load(open(P("views.json"))) if "marks" not in m]); np.savez(P("fit.npz"), base=(base + B).astype(np.float32), bend=B.astype(np.float32), a=a, use=np.array(use), rest=rest, names=[k.name for k in views], x=np.stack([k.x for k in views]))
print("after bend  " + "  ".join(f"{o.name} {np.linalg.norm(pix(o, at(full(a,o)+B))[s] - o.lm[s], axis=1).mean()/o.s:.2f}" for o in views)); print("resting face", {names[i]: round(float(r), 2) for i, r in zip(use, rest) if r > .06}); row = []
for o in views:
    if o.img is None: o.img = cv2.cvtColor(cv2.imread(m_["file"]), cv2.COLOR_BGR2RGB)
    v = full(a, o) + B; R = Rot.from_rotvec(o.x[:3]).as_matrix(); k = 460/o.H; Hh, Ww = 460, int(o.W*k); clip, _ = persp(v, R, o.x[3:6], np.exp(o.x[6])*k, Ww, Hh, o.c[0]*k, o.c[1]*k); vis = T[np.isin(mats, [0,1,4,5,6,7])]; cr = vis.reshape(-1); im, m = draw(clip[cr], (normals(v, T)@R.T)[cr].astype(np.float32), (Ww, Hh)); im /= np.linalg.norm(im, axis=-1, keepdims=True) + 1e-6; g = np.repeat(((np.clip(im@(np.array([.5,.6,.7])/1.05), 0, 1)*.8 + .2)*235)[..., None], 3, -1); ph = cv2.resize(o.img[..., ::-1], (Ww, Hh), interpolation=cv2.INTER_AREA).astype(float); row.append(np.vstack([np.where(m[..., None], ph*.55 + g*.45, ph), np.where(m[..., None], g, ph)]))
cv2.imwrite(P("fit.png"), np.hstack(row).astype(np.uint8))
