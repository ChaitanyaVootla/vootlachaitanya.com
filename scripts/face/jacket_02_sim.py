"""Puffer jacket, step 2: cloth simulation on the GPU (small-step XPBD).

    python jacket_02_sim.py <jacket work folder> [max level 0..2]
Two sheets of cloth, shell (layer 0) and lining (layer 1), are cut larger than the space
they fill, sewn together along the quilting lines, and blown apart by a filling that stops
pushing at its loft. The lining rests on the torso, gravity acts on everything, and the collar
is free cloth that leans on the shoulders and stays out of the space the turning head needs.
The surplus cloth has nowhere to go but into puckers along the stitches.
Runs coarse to fine: 257x161, 513x321, 1025x641 vertices per sheet.
"""
import sys, time
import numpy as np, torch
from jacket_common import *

ROOT = sys.argv[1]
MAXL = int(sys.argv[2]) if len(sys.argv) > 2 else 2
D = np.load(f"{ROOT}/work/form.npz")
hard = Field(D["hard"], D["lo"], D["hi"])
sweep = Field(D["sweep"], D["lo"], D["hi"])
J0 = torch.tensor(D["J"], device=dev); NC0 = int(D["NC"])
torch.manual_seed(3)
# the fronts run in one curve from the hem to the corner of the collar: no knick at the collar seam
_au = torch.zeros(J0.shape[:2], device=dev); _au[1:] = (J0[1:] - J0[:-1]).norm(dim=-1).cumsum(0)
_w = torch.exp(-(torch.minimum(_au, _au[-1:] - _au) / 4.5) ** 2)[..., None]
_s = J0.clone()
for _ in range(140):
    _s[:, 1:-1] = 0.25 * _s[:, :-2] + 0.5 * _s[:, 1:-1] + 0.25 * _s[:, 2:]
J0 = J0 + (_s - J0) * _w


def lerp_table(x, xs, ys):
    xs = torch.tensor(xs, dtype=torch.float32, device=dev); ys = torch.tensor(ys, dtype=torch.float32, device=dev)
    k = torch.searchsorted(xs, x.contiguous()).clamp(1, len(xs) - 1)
    t = ((x - xs[k - 1]) / (xs[k] - xs[k - 1])).clamp(0, 1)
    return ys[k - 1] + t * (ys[k] - ys[k - 1])


def arclen(J):
    du = torch.zeros(J.shape[:2], device=dev); dv = torch.zeros(J.shape[:2], device=dev)
    du[1:] = (J[1:] - J[:-1]).norm(dim=-1).cumsum(0)
    dv[:, 1:] = (J[:, 1:] - J[:, :-1]).norm(dim=-1).cumsum(1)
    return du, dv


def seam_distance(f, J):
    """turn an implicit function on the grid into a distance in cm along the cloth"""
    gu = torch.zeros_like(f); gv = torch.zeros_like(f)
    lu = (J[2:] - J[:-2]).norm(dim=-1).clamp_min(1e-4); lv = (J[:, 2:] - J[:, :-2]).norm(dim=-1).clamp_min(1e-4)
    gu[1:-1] = (f[2:] - f[:-2]) / lu; gv[:, 1:-1] = (f[:, 2:] - f[:, :-2]) / lv
    gu[0], gu[-1] = gu[1], gu[-2]; gv[:, 0], gv[:, -1] = gv[:, 1], gv[:, -2]
    return f.abs() / (gu ** 2 + gv ** 2).sqrt().clamp_min(0.25)


FLAP = 1.35      # wind flap past the zip on the wearer's right front
def pattern(J, NC):
    """distances to the stitch lines: across (h), along (v), plus the zip lines"""
    x, y, z = J[..., 0], J[..., 1], J[..., 2]
    ax = x.abs()
    wob = 0.16 * noise3(J, 5.0, 11)
    big = torch.full_like(x, 99.0)
    body = torch.zeros_like(x, dtype=torch.bool); body[:, NC - 1:] = True
    front = z > -3.6
    arm = lerp_table(-y, [10, 14.5, 18, 22, 28, 36, 43], [21.2, 20.9, 19.4, 18.4, 18.1, 18.8, 19.8])
    farm = ax - arm + wob
    dv = torch.where(body, seam_distance(farm, J), big)
    inner = farm < 0
    v1 = lerp_table(-y, [10, 14, 20, 30, 43], [13.2, 13.9, 14.7, 14.0, 13.0]) + torch.where(x > 0, 0.9, -0.3)
    d1 = seam_distance(ax - v1 + wob, J)
    dv = torch.where(body & inner, torch.minimum(dv, d1), dv)
    L = lambda xs, ys: lerp_table(ax, xs, ys)
    left = x < 0
    fr = [torch.where(left, L([3, 7.2, 13, 20.4], [-13.0, -14.0, -16.2, -18.6]), L([7, 9.8, 17, 21], [-14.4, -15.4, -18.3, -20.0])),
          torch.where(left, L([2, 8, 14, 20], [-19.4, -20.2, -21.6, -24.4]), L([3, 9, 15, 21], [-20.9, -21.6, -23.3, -25.8])),
          torch.where(left, L([1, 9, 20], [-26.2, -27.0, -30.6]), L([2, 9, 21], [-27.4, -28.2, -31.8])),
          torch.where(left, L([1, 9, 20], [-33.0, -33.6, -36.6]), L([2, 9, 21], [-33.9, -34.6, -37.4]))]
    ba = [-16.0 - 0.10 * ax, -22.6 - 0.10 * ax, -29.4 - 0.08 * ax, -36.0 - 0.06 * ax]
    sl = [-22.6, -29.2, -35.8]
    dh = big.clone(); over = torch.zeros_like(x)
    for h in fr:
        HH = y - h + wob; d = seam_distance(HH, J)
        m = body & inner & front & (d < dh); dh = torch.where(m, d, dh); over = torch.where(m, torch.sign(HH), over)
    for h in ba:
        HH = y - h + wob; d = seam_distance(HH, J)
        m = body & inner & ~front & (d < dh); dh = torch.where(m, d, dh); over = torch.where(m, torch.sign(HH), over)
    for h in sl:
        HH = y + 0.28 * (ax - 21) - h + wob; d = seam_distance(HH, J)
        m = body & ~inner & (d < dh); dh = torch.where(m, d, dh); over = torch.where(m, torch.sign(HH), over)
    au, av = arclen(J)
    # collar: base seam, one quilting line half way
    dc = (av - av[:, NC - 1:NC]).abs()
    m = dc < dh; dh = torch.where(m, dc, dh); over = torch.where(m, torch.ones_like(over), over)
    mid = (NC - 1) * 0.50
    row = torch.arange(J.shape[1], device=dev, dtype=torch.float32)[None]
    pitch = (av[:, NC - 1:NC] / (NC - 1))
    dm = (row - mid).abs() * pitch
    dm = torch.where(row <= NC, dm + 0 * x, big)
    # zip lines run parallel to the fronts
    dz0 = (au - FLAP).abs(); dz1 = (au[-1:] - au - 0.30).abs()
    dz = torch.minimum(dz0, dz1)
    side = torch.minimum(au, au[-1:] - au)
    strip = (au < FLAP) | (au[-1:] - au < 0.30)          # nothing is quilted across the flap and the zip tape
    dh = torch.where(strip, big, dh); dm = torch.where(strip, big, dm); dv = torch.where(strip, big, dv)
    return dict(dh=dh, dv=dv, dm=dm, dz=dz, over=over, zl=dz0, zr=dz1, au=au, av=av, side=side, rside=au[-1:] - au)


class Level:
    def __init__(s, lev):
        k = 2 ** lev
        s.lev = lev; s.nu, s.nv = 256 * k + 1, 160 * k + 1; s.NC = 32 * k + 1
        J = up(J0, (s.nu, s.nv)); s.J = J
        P = pattern(J, s.NC); s.P = P
        NC = s.NC
        h = 0.5 * ((J[1:] - J[:-1]).norm(dim=-1).mean() + (J[:, 1:] - J[:, :-1]).norm(dim=-1).mean()).item()
        s.h = h
        w = max(0.10, 0.55 * h)
        lu = (J[1:] - J[:-1]).norm(dim=-1); lv = (J[:, 1:] - J[:, :-1]).norm(dim=-1)
        # half width of the "sewn" band follows the local spacing, one vertex wide at least
        cu = torch.zeros(s.nu, s.nv, device=dev); cu[:-1] = lu; cu[-1] = lu[-1]
        cv = torch.zeros(s.nu, s.nv, device=dev); cv[:, :-1] = lv; cv[:, -1] = lv[:, -1]
        sew = (P["dh"] < (0.55 * cv).clamp_min(0.07)) | (P["dv"] < (0.55 * cu).clamp_min(0.07)) | \
              (P["dm"] < 0.55 * cv) | (P["dz"] < (0.55 * cu).clamp_min(0.07))
        sew[0] = True; sew[-1] = True; sew[:, -1] = True
        s.sew = sew
        # ------- how much cloth is cut: rest lengths
        n1 = noise3(J, 6.0, 21); n2 = noise3(J, 3.0, 22)
        dh, dv = P["dh"], P["dv"]
        gath = torch.exp(-dh / torch.where(P['over'] > 0, 1.6, 3.4))          # long gathers hang under a seam, short ones stand over it
        body = torch.zeros_like(dh); body[:, NC:] = 1
        n3 = noise3(J, 1.6, 23)
        eu = body * ((0.052 + 0.035 * n1).clamp_min(0) + 0.15 * gath * (0.85 - 0.37 * P['over']) * (1 + 0.7 * n1 + 1.0 * n3).clamp(0.0, 3.0))
        n4 = noise3(J, 0.9, 24)
        eu = eu + (1 - body) * (0.10 + 0.05 * n1 + 0.05 * n4 + 0.09 * torch.exp(-(P['av'] - P['av'][:, NC - 1:NC]).abs() / 2.0) + 0.05 * n3).clamp_min(0)
        ev = body * (0.028 + 0.05 * torch.exp(-dv / 1.5) + 0.015 * n2) + (1 - body) * (0.12 + 0.05 * n3 + 0.05 * n4).clamp_min(0)
        zipk = 1 - torch.exp(-(P['side'] / 1.6) ** 2)          # no surplus along the zip tape
        ev = ev * zipk
        # collar strip: as long as its base plus a little, and taller than the space it stands in
        ru = lu.clone(); rv = lv.clone()
        frac = torch.linspace(0, 1, NC, device=dev)[None]              # 0 top, 1 base
        bl = lu[:, NC - 1:NC]
        frontc = torch.sigmoid((0.5 * (J[1:, NC - 1:NC, 2] + J[:-1, NC - 1:NC, 2]) - 0.5) / 1.2)
        ru[:, :NC] = bl * (1.0 + (0.08 + 0.13 * frontc) * (1 - frac))
        zmid = J[:, NC - 1, 2]
        height = lerp_table(zmid, [-10, -4, 4, 7], [8.6, 8.9, 9.0, 8.2])
        rv[:, :NC - 1] = (height / (NC - 1))[:, None]
        mid = lambda t, d: 0.5 * (t[1:] + t[:-1]) if d == 0 else 0.5 * (t[:, 1:] + t[:, :-1])
        ruO, rvO = ru * (1 + mid(eu, 0)), rv * (1 + mid(ev, 1))
        colI_u = (0.07 + 0.05 * n1 + 0.04 * n3).clamp_min(0) * (1 - body); colI_v = 0.10 * (1 - body)
        ruI, rvI = ru * (1.012 + mid(colI_u, 0)), rv * (1.0 + mid((0.012 + colI_v) * zipk, 1))
        s.ru = torch.stack([ruO, ruI])[..., None]; s.rv = torch.stack([rvO, rvI])[..., None]
        s.cu, s.cv = torch.cat([s.ru, s.ru[:, -1:]], 1), torch.cat([s.rv, s.rv[:, :, -1:]], 2)
        # loft of the filling
        loft = body * (0.90 + 0.22 * n1) + (1 - body) * 1.20
        edge = P["side"]
        loft = loft * (1 - 0.55 * torch.exp(-(P['rside'] / 1.5) ** 2) - 0.35 * torch.exp(-((P['au'] - FLAP).clamp_min(0) / 1.3) ** 2))
        flapmask = (P["au"] < FLAP)
        loft = torch.where(flapmask, torch.full_like(loft, 0.35), loft)
        topd = P["av"]
        loft = loft * (1 - 0.6 * torch.exp(-topd / 1.1) * (1 - body))
        s.loft = loft[..., None]
        s.body = body[..., None]

    def shear_rest(s):
        # diagonals of the cut cloth, from the side lengths
        a = 0.5 * (s.ru[:, :, 1:] + s.ru[:, :, :-1]); b = 0.5 * (s.rv[:, 1:] + s.rv[:, :-1])
        return (a ** 2 + b ** 2).sqrt()


def dist(X, sa, sb, rest, k, mode=0):
    a, b = X[sa], X[sb]
    d = b - a
    l = d.norm(dim=-1, keepdim=True).clamp_min(1e-7)
    c = l - rest
    if mode == 1: c = c.clamp_min(0)
    if mode == -1: c = c.clamp_max(0)
    m = d * (0.5 * k * c / l)
    X[sa] = a + m; X[sb] = b - m


S = slice
def stretch(X, L, k):
    for c in (0, 1):
        dist(X, (S(None), S(c, -1, 2)), (S(None), S(c + 1, None, 2)), L.ru[:, c::2], k)
    for c in (0, 1):
        dist(X, (S(None), S(None), S(c, -1, 2)), (S(None), S(None), S(c + 1, None, 2)), L.rv[:, :, c::2], k)


def shear(X, L, k, R):
    for c in (0, 1):
        dist(X, (S(None), S(c, -1, 2), S(None, -1)), (S(None), S(c + 1, None, 2), S(1, None)), R[:, c::2], k)
        dist(X, (S(None), S(c, -1, 2), S(1, None)), (S(None), S(c + 1, None, 2), S(None, -1)), R[:, c::2], k)


def tether(X, L, n):
    """long range attachments: cloth may fold but never stretch over n edges"""
    cu = torch.cat([torch.zeros_like(L.ru[:, :1]), L.ru.cumsum(1)], 1); cv = torch.cat([torch.zeros_like(L.rv[:, :, :1]), L.rv.cumsum(2)], 2)
    ou = int(torch.randint(0, n, (1,))); ov = int(torch.randint(0, n, (1,)))
    for off in (0, n):
        a = torch.arange(ou + off, L.nu - n, 2 * n)
        if len(a):
            for j in (0,):
                sa = (S(None), S(ou + off, L.nu - n, 2 * n)); sb = (S(None), S(ou + off + n, None, 2 * n))
                ra = cu[sb] - cu[sa]
                dist(X, sa, sb, ra, 0.8, 1)
        if ov + off < L.nv - n:
            sa = (S(None), S(None), S(ov + off, L.nv - n, 2 * n)); sb = (S(None), S(None), S(ov + off + n, None, 2 * n))
            dist(X, sa, sb, cv[sb] - cv[sa], 0.8, 1)


def bend(X, k, st=1):
    for ax in (1, 2):
        n = X.shape[ax]
        for c in range(3):
            pass
        # Jacobi, damped: pull every vertex to the mean of its neighbours and push them back by half
        Y = X.transpose(1, ax)
        C = Y[:, st:-st] - 0.5 * (Y[:, 2 * st:] + Y[:, :-2 * st])
        G = torch.zeros_like(Y)
        G[:, st:-st] -= C; G[:, 2 * st:] += 0.5 * C; G[:, :-2 * st] += 0.5 * C
        X += (G * 0.5).transpose(1, ax) * k


def lowpass(E, ker, rad, times=3):
    """smooth along v: 1-(1-G)^times has a flat pass band, so long curves keep their shape; ends are mirrored through the end point"""
    nv = E.shape[2]; R0 = E.permute(0, 1, 3, 2).reshape(-1, 1, nv); Y = 0
    for _ in range(times):
        a = 2 * R0[..., :1] - R0[..., 1:rad + 1].flip(-1); b = 2 * R0[..., -1:] - R0[..., -rad - 1:-1].flip(-1)
        Q = F.conv1d(torch.cat([a, R0, b], -1), ker); Y = Y + Q; R0 = R0 - Q
    return Y.reshape(E.shape[0], E.shape[1], 3, nv).permute(0, 1, 3, 2)


def bendv(X, k, st):
    C = X[:, :, st:-st] - 0.5 * (X[:, :, 2 * st:] + X[:, :, :-2 * st])
    G = torch.zeros_like(X)
    G[:, :, st:-st] -= C; G[:, :, 2 * st:] += 0.5 * C; G[:, :, :-2 * st] += 0.5 * C
    X += G * (k * 0.5)


def run(L, X, steps, dt, puff, grav, kb, damp, t0, hold=1.0, log=""):
    NC = L.NC
    R = L.shear_rest()
    V = torch.zeros_like(X)
    sew = L.sew[..., None]
    loft = L.loft
    J = L.J
    nJ = normals(J)
    # springs that hold the lining to the body shape, and the collar to its pose
    au, rs, av = L.P["side"], L.P["rside"], L.P["av"]
    kbody = 170.0 * L.body
    corner = torch.exp(-(au / 3.2) ** 2 - (av / 3.0) ** 2)[..., None]
    soft = (0.55 + 0.45 * noise3(J, 5.0, 31, 1)).clamp(0.12, 1)[..., None]
    kcol = (1 - L.body) * (130.0 * soft + 700.0 * corner)
    kbase = torch.exp(-(L.P["av"] - L.P["av"][:, NC - 1:NC]).abs() / 0.8)[..., None] * 500 * (1 - torch.exp(-(au / 2.5) ** 2))[..., None]
    # fronts below the collar keep their line
    below = (L.P['av'] - L.P['av'][:, NC - 1:NC]).clamp_min(0)
    kfront = (700 + 200 * (1 - torch.exp(-(below / 3.0) ** 2)))[..., None] * torch.exp(-(au / 1.6) ** 2)[..., None]
    kbody = kbody * (1 - torch.exp(-(au / 2.5) ** 2 - (below / 2.5) ** 2))[..., None]
    kI = (kbody + kcol + kbase + kfront) * hold
    from scipy.spatial import cKDTree
    step = max(1, 2 ** L.lev)
    pair = None
    rad = 9 * step; tt = torch.arange(-rad, rad + 1, device=dev).float()
    ker = torch.exp(-0.5 * (tt / (3.0 * step)) ** 2); ker = (ker / ker.sum())[None, None]
    zipcols = []
    kf = int((L.P["au"].mean(1) < FLAP).sum()); rad2 = 27 * step
    tt = torch.arange(-rad2, rad2 + 1, device=dev).float(); ker2 = torch.exp(-0.5 * (tt / (9.0 * step)) ** 2); ker2 = (ker2 / ker2.sum())[None, None]
    flapdir = lowpass((J[0] - J[kf])[None, None], ker2, rad2, 1)[0, 0]; flapdir = 1.2 * flapdir / flapdir.norm(dim=-1, keepdim=True)
    for dd_, lim in ((L.P["side"], 0),):
        wl = (0.6 * torch.sigmoid((FLAP + 0.35 - L.P["au"]) / 0.12))[None, :, :, None]
        wr = (0.6 * torch.sigmoid((0.75 - L.P["rside"]) / 0.12))[None, :, :, None]
        kl = int((wl.amax((0, 2, 3)) > 0.01).sum()); kr = int((wr.amax((0, 2, 3)) > 0.01).sum())
        zipcols = [(wl[:, :kl], S(None, kl)), (wr[:, -kr:], S(-kr, None))]
    rows = S(NC + 2 * step, NC + 60 * step)
    kb = (kb * torch.exp(1.1 * noise3(J, 4.0, 41)) * (1 + 1.5 * (L.P['over'] > 0))).clamp(0, 0.6)[None, ..., None]
    for it in range(steps):
        ramp = min(1.0, (it + 1) / max(1, 0.35 * steps)) if L.lev == 0 else 1.0
        n = normals(X)
        n = smooth_grid(n, 1)
        nm = n[0] + n[1]; nm = nm / nm.norm(dim=-1, keepdim=True).clamp_min(1e-6)
        gap = ((X[0] - X[1]) * nm).sum(-1, keepdim=True)
        p = puff * ramp * (0.85 + 0.15 * L.body) * (1 - gap / loft).clamp(-0.6, 1.0)
        A = torch.zeros_like(X)
        A[0] += n[0] * p; A[1] -= n[1] * p * 0.8
        A[..., 1] -= grav * (0.35 + 0.65 * L.body[..., 0])
        A[1] += kI * (J - X[1])
        A[0] += (0.25 * kcol * hold) * (J + 0.4 * nJ - X[0])
        V = (V + A * dt) * damp
        vm = V.norm(dim=-1, keepdim=True)
        V = V * (0.25 * L.h / dt / vm.clamp_min(1e-6)).clamp_max(1.0)
        X0 = X.clone()
        X = X + V * dt
        if it % 4 == 0:
            tether(X, L, 4)
        if it % 4 == 2:
            tether(X, L, 16)
        shear(X, L, 0.35, R)
        bend(X, kb, 1)
        if L.lev > 0: bend(X, kb * 0.6, 2)
        stretch(X, L, 1.0)
        # the zip is stiff: it only takes long curves, and drags the edge of the cloth with it
        for w_, sl in zipcols:
            E = X[:, sl]
            Y = lowpass(E, ker, rad)
            X[:, sl] = E + (Y - E) * w_
        # the wind flap is a stiff strip: straight across, turning slowly along the zip
        Fm = 0.5 * (X[0, :kf] + X[1, :kf]); hinge = 0.5 * (X[0, kf] + X[1, kf]); reach = L.P["au"][kf] - L.P["au"][:kf]
        dr = ((Fm - hinge) * reach[..., None]).sum(0); dr = lowpass(dr[None, None], ker2, rad2, 1)[0, 0]; dr = dr / dr.norm(dim=-1, keepdim=True).clamp_min(1e-6)
        dr = dr + flapdir; dr = dr / dr.norm(dim=-1, keepdim=True).clamp_min(1e-6)          # it wants to lie flat behind the zip, not to fold back
        X[:, :kf] += 0.35 * (hinge + dr * reach[..., None] - Fm)
        # stitches
        m = 0.5 * (X[0] + X[1])
        X = torch.where(sew[None], m[None].expand_as(X), X)
        # shell stays outside the lining
        g = ((X[0] - X[1]) * nm).sum(-1, keepdim=True)
        c = (0.05 - g).clamp_min(0) * (~sew)
        X[0] += 0.5 * c * nm; X[1] -= 0.5 * c * nm
        # top of the collar is a fold: the two sheets stay a finger's breadth of cloth apart
        d = X[0, :, 0] - X[1, :, 0]; l = d.norm(dim=-1, keepdim=True).clamp_min(1e-6)
        q = 0.5 * (l - 0.22) * d / l
        X[0, :, 0] -= q; X[1, :, 0] += q
        # body, tee and the space of the turning head
        for lay, off in ((1, 0.55), (0, 0.70)):
            d, g = hard(X[lay])
            pen = (off - d).clamp_min(0).clamp_max(0.4)[..., None]
            X[lay] += pen * g
            fr = (pen > 0).float() * 0.4
            X[lay] -= fr * ((X[lay] - X0[lay]) - ((X[lay] - X0[lay]) * g).sum(-1, keepdim=True) * g)
        # collar against the shoulders
        if it % 25 == 0:
            q = X[0][::1, rows].reshape(-1, 3); nq = n[0][:, rows].reshape(-1, 3)
            tree = cKDTree(q[::2].cpu().numpy())
            cp = X[:, :, :NC - 3 * step].reshape(-1, 3)
            dd, jj = tree.query(cp.cpu().numpy(), workers=8, distance_upper_bound=2.0)
            ok = np.isfinite(dd)
            ii = torch.tensor(np.nonzero(ok)[0], device=dev); jj = torch.tensor(jj[ok] * 2, device=dev)
            pair = (ii, jj)
        if pair is not None and len(pair[0]):
            ii, jj = pair
            cp = X[:, :, :NC - 3 * step].reshape(-1, 3); q = X[0][:, rows].reshape(-1, 3); nq = n[0][:, rows].reshape(-1, 3)
            dlt = cp[ii] - q[jj]; sd = (dlt * nq[jj]).sum(-1)
            pen = ((0.18 - sd).clamp_min(0) * (sd > -1.6)).clamp_max(0.1)[:, None] * nq[jj]
            cp = cp.index_add(0, ii, pen * 0.7)
            X[:, :, :NC - 3 * step] = cp.reshape(2, L.nu, -1, 3)
        V = (X - X0) / dt
        if it % 100 == 99 or it == steps - 1:
            su = ((X[:, 1:] - X[:, :-1]).norm(dim=-1, keepdim=True) / L.ru)
            print(f"{log} L{L.lev} step {it+1}/{steps} v={V.norm(dim=-1).mean().item():.2f} stretch p99={torch.quantile(su.flatten()[::7], .99).item():.3f} "
                  f"gap max={gap.max().item():.2f} mean={gap.mean().item():.2f} t={time.time()-t0:.1f}s", flush=True)
    return X


def save(L, X, name):
    np.savez(f"{ROOT}/work/{name}.npz", X=X.cpu().numpy().astype(np.float32), NC=L.NC, J=L.J.cpu().numpy(),
             sew=L.sew.cpu().numpy(), **{k: v.cpu().numpy().astype(np.float32) for k, v in L.P.items()})


if __name__ == "__main__":
    t0 = time.time()
    L = Level(0)
    n = normals(L.J)
    X = torch.stack([L.J + 0.35 * n, L.J])
    X = X + 0.04 * torch.randn_like(X)
    X = run(L, X, 900, 1 / 500, 600.0, 200.0, 0.05, 0.985, t0)
    save(L, X, "sim0")
    if MAXL >= 1:
        L = Level(1)
        X = up(X, (L.nu, L.nv)); X = X + 0.012 * torch.randn_like(X)
        X = run(L, X, 700, 1 / 900, 700.0, 220.0, 0.06, 0.985, t0)
        save(L, X, "sim1")
    if MAXL >= 2:
        L = Level(2)
        X = up(X, (L.nu, L.nv)); X = X + 0.004 * torch.randn_like(X)
        X = run(L, X, 600, 1 / 1500, 900.0, 250.0, 0.10, 0.985, t0)
        X = run(L, X, 150, 1 / 1500, 900.0, 250.0, 0.12, 0.90, t0, log="settle")
        save(L, X, "sim2")
    print("total", time.time() - t0)
