"""Groom the hair. Scalp: guide curls that the GPU multiplies into a full head of hair.
Sideburns, beard, brows and lashes: one short curve per hair, tied to a skin triangle so it follows the face.
Usage: python 09_strands.py <work_dir>"""
import os
import sys

import numpy as np
from scipy.spatial import cKDTree

from raster import draw, normals, tris

P = lambda n: os.path.join(sys.argv[1], n)
rng, comb = np.random.default_rng(11), np.random.default_rng(5)
d, NV = np.load(P("ict.npz")), 11248
v, q = np.load(P("fit.npz"))["base"].astype(np.float64), d["quads"]
T, _ = tris(q[(np.where(q < 0, 0, q) < NV).all(1)])
n = normals(v[:NV], T)
smooth = lambda x, lo, hi: (lambda t: t * t * (3 - 2 * t))(np.clip((x - lo) / (hi - lo), 0, 1))
unit = lambda x: x / (np.linalg.norm(x, axis=-1, keepdims=True) + 1e-9)
flat = lambda w, m: unit(w - (w * m).sum(-1, keepdims=True) * m)
jitter = lambda k, a: rng.normal(0, a, (k, 3))
A, B, C = v[T[:, 0]], v[T[:, 1]], v[T[:, 2]]
area, middle = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2, (A + B + C) / 3

# ---------------------------------------------------------------- scalp
waves, phases = rng.normal(size=(12, 3)) * .5, rng.random(12) * 6.28
slow = lambda p, k, f=1.: np.sin(p @ (waves[k] * f) + phases[k])          # slow noise, so nothing is perfectly even
around = lambda p: np.degrees(np.arctan2(np.abs(p[:, 0]), p[:, 2] - 1.5))    # 0 = front, 180 = back
# Height of the hairline (cm) by direction, traced on the photos: forehead, temple, above the ear, nape.
WAY = [0, 12, 24, 31, 40, 50, 57, 63, 67, 88, 95, 102, 110, 122, 135, 150, 180]
LINE = [9.5, 9.45, 9.2, 8.95, 8.35, 7.1, 5.6, 4.0, 2.5, 2.0, 2.7, 3.5, 4.1, 3.6, -.8, -3.2, -4.3]
above = lambda p: p[:, 1] - np.interp(around(p), WAY, LINE) + .42 * smooth(p[:, 0], 2, 4.5) * smooth(around(p), 24, 36) * (1 - smooth(around(p), 47, 57)) + .26 * slow(p, 6, 5) + .20 * slow(p, 7, 11)
scalp = lambda p: smooth(above(p), -.45, 2.5)
CROWN = np.array([-2.6, 12.6, -5.4])
# He parts it on his own right: every photograph shows the hair running from there across the forehead to his left.
# (Two of them are mirrored selfies and show it the other way round.) Distance to the parting, + towards his left:
beyond = lambda p: p[:, 0] - np.interp(p[:, 2], [-5.4, -2, 1, 4, 6.5, 8.5], [-2.8, -5.2, -5.6, -4.7, -3.7, -3.6]) + .22 * slow(p, 4, 2) + .12 * slow(p, 2, 5)
# how much a point belongs to the parting: a line that runs from the crown over the front, not a spot
parting = lambda p, w=1.9: np.exp(-(beyond(p) / w) ** 2) * smooth(p[:, 2], 1.5, 5) * smooth(p[:, 1], 7.4, 9.2) * smooth(above(p), .2, 1.9)


def zones(p):
    x, y, z = p.T
    return smooth(y, 8.2, 11.6), smooth(z, 4.0, 7.6) * smooth(y, 7.6, 9.2), smooth(-z, 1.5, 6)


def field(p, m, over=0.):
    """Which way hair lies: outward from the crown with a slight turn; off the parting, down to his right or across and forward to his left.
    over: how far (cm) short of the parting a lock may start and still be combed across it."""
    far = smooth(beyond(p) + over, -.3, .3)[:, None]
    top, front, back = (k[:, None] for k in zones(p))
    out = p - CROWN
    out = flat(out, m)
    whorl = unit(out + np.cross(m, out) * .38)
    free = smooth(above(p), .7, 3.6)[:, None]                                  # at the hairline it runs along the forehead; further back it is free to fall
    right, left = np.array([[-.86, -.52, -.20]]) + np.array([[.52, -.80, -.06]]) * smooth(-p[:, :1], 3.8, 6.8), np.array([[.95, .10, -.38]]) + np.array([[-.55, -.75, -.40]]) * smooth(p[:, :1], 2.8, 5.4)
    left = left + np.array([[.05, -1.25, .62]]) * free * (.62 + .58 * smooth(p[:, :1], -1.5, 5.5))
    across = right * (1 - far) + left * far
    down = np.array([[0, -1, -.30]]) + np.array([[0, .1, -.75]]) * smooth(p[:, 2], 3.2, 6)[:, None]        # combed back at the temples
    side = 1 - np.maximum(top, front)
    whorl = whorl + np.stack([slow(p, 3, 3), slow(p, 5, 3), slow(p, 9, 3)], 1) * .55 * np.exp(-(np.linalg.norm(p - CROWN, axis=1, keepdims=True) / 4.) ** 2)
    f = whorl * (1 - np.maximum(front * .9, top * .55 * smooth(p[:, 2:], -2, 4.5))) + across * np.maximum(front, top * .7 * smooth(p[:, 2:], -2, 4.5)) * 1.35 + down * side * .9
    line = parting(p)[:, None]                                                # beside the parting nothing stands or falls straight: it lies to one side or the other
    apart = np.array([[-.90, -.42, -.14]]) * (1 - far) + np.array([[.93, -.26, .16]]) * far
    f = f * (1 - .72 * line) + apart * 1.15 * line
    return f + np.stack([slow(p, 0) * .22, slow(p, 1) * .12, slow(p, 2) * .20], 1) * (1 - .6 * line)


def length(p):
    top, front, back = zones(p)
    s = np.interp(p[:, 1], [-3, 1, 3.6, 5, 6.2, 7.4, 9], [.9, 1.2, .9, 1.5, 2.6, 4.2, 5.8])
    s = s + back * (np.interp(p[:, 1], [-4, -1, 2, 5, 8], [.9, 1.5, 2.4, 3.8, 5.4]) - s)
    k = np.maximum(top, front)
    return (s * (1 - k) + k * (7.6 - front * 1.3 - back * .6)) * (.55 + .45 * smooth(above(p), 0, 2.2))


def height(p):
    """How far the hair stands off the head (cm), measured on the outlines of the photos."""
    top, front, back = zones(p)
    s = np.interp(p[:, 1], [-3, 1, 3.6, 5, 6.2, 7.4, 9], [.40, .50, .26, .30, .40, .58, .95]) * (1 - .06 * smooth(-p[:, 0], 2, 5) * smooth(p[:, 1], 5.5, 8)) * (1 + .22 * slow(p, 11, 1.5))
    s = s + back * (np.interp(p[:, 1], [-4, -1, 2, 5, 8], [.35, .50, .75, 1.15, 1.8]) - s)
    k = np.maximum(top, front * .9)
    crown = 2.98 + .22 * slow(p, 3) + .30 * slow(p, 5, 1.8) - .30 * front
    crown = crown * np.where(p[:, 0] < 0, 1 + .12 * smooth(-p[:, 0], 2.0, 5.2), 1 - .48 * smooth(p[:, 0], 3.6, 6.6))          # fuller on his right, as in the photos
    crown = crown * (1 + .16 * np.exp(-(beyond(p) / 2.2) ** 2) * smooth(-p[:, 2], -6, -3) + .04 * np.exp(-((beyond(p) - 4) / 2.2) ** 2))      # low at the parting, fullest just past it
    return (s * (1 - k) + k * crown) * (.50 + .22 * front + (.50 - .22 * front) * smooth(above(p), 0, 2.4))


def scatter(w, k):
    i = rng.choice(len(T), k, p=w / w.sum())
    a, b = rng.random((2, k))
    f = a + b > 1
    a[f], b[f] = 1 - a[f], 1 - b[f]
    bc = np.stack([1 - a - b, a, b], 1)
    return (v[T[i]] * bc[..., None]).sum(1), unit((n[T[i]] * bc[..., None]).sum(1))


near_skin = cKDTree(v[:NV])
M, OVER = 16, 3.7


def groom(root, m, level=None, flow=None, long=1., curl=1.):
    """Walk each lock along its direction while it climbs to its own height in the pile, then wind it into a loose curl."""
    k = len(root)
    # Hair rooted just short of the parting is combed over it, the nearest almost always, so no bare line shows.
    over = OVER * smooth(root[:, 2], .5, 4) * comb.random(k) ** .25
    tidy = smooth(-beyond(root) - over, -.1, 1.1) * smooth(root[:, 2], -6, -2)      # the short side of the parting is combed down, close to the head
    L = length(root) * rng.uniform(.88, 1.08, k) * long * (1 + .10 * tidy)
    level = rng.uniform(.34, 1.0, k) ** .8 * (1 - tidy) + rng.uniform(.58, .86, k) * tidy if level is None else level
    top, front, _ = zones(root)
    lie = np.maximum(top, front)
    crossing = smooth(beyond(root) + over, -.3, .3) * smooth(-beyond(root), -.6, .4) * smooth(root[:, 2], .5, 4)
    level = level * (1 - crossing) + (.62 + .26 * comb.random(k)) * crossing
    step = L / (M - 1) * .86
    way = lambda p, mm: flat(field(p, mm, over) if flow is None else flow(p), mm)
    p, pts, hs = root.copy(), [root.copy()], [np.zeros(k)]
    go = unit(m * ((.38 + .22 * lie) * (1 - .25 * parting(root)) * (1 - .35 * tidy))[:, None] + way(root, m))
    for j in range(1, M):
        p = p + go * step[:, None]
        i = near_skin.query(p)[1]
        mm, H = n[i], height(v[i]) * level
        h = ((p - v[i]) * mm).sum(1)
        u = j / (M - 1)
        push = np.clip((H * np.interp(u, [0, .35, .7, 1], [.25, 1, .90, .62]) - h) / (step * 2.6), -1, 1)
        go = unit(go * .8 + way(p, mm) * .55 + mm * push[:, None] * .75)
        pts.append(p.copy())
        hs.append(h / np.maximum(height(v[i]), .4))
    X = np.stack(pts, 1)
    along = unit(np.gradient(X, axis=1))
    across = unit(np.cross(along, np.repeat(m[:, None], M, 1)))
    up = np.cross(across, along)
    s = np.linspace(0, 1, M)[None] * L[:, None]
    turn = rng.uniform(8.5, 14.0, k)[:, None]                           # cm per turn
    hand = np.where(slow(root, 8, 1.4) + rng.normal(0, .22, k) > 0, 1, -1)[:, None]
    phase = (2.4 * slow(root, 9, 1.3) + rng.normal(0, .48, k))[:, None]
    wide = (rng.uniform(.26, .78, k) * (.35 + .65 * lie) * curl * (1 - .84 * tidy) * (1 - .7 * crossing) * (1 - .55 * np.exp(-(beyond(root) / 1.6) ** 2)))[:, None] * smooth(s, .2, 2.6) * (1 + .5 * smooth(s / L[:, None], .5, 1))
    a = hand * 6.283 * s / turn + phase
    round_ = (rng.uniform(.25, .9, k) * (1.15 - .6 * level))[:, None]                            # from a flat wave to a full coil
    X = X + across * (np.cos(a) * wide - np.cos(phase) * wide)[..., None] + up * (np.sin(a) * wide * round_)[..., None]
    P_ = X.reshape(-1, 3)
    i = near_skin.query(P_)[1]
    h = ((P_ - v[i]) * n[i]).sum(1)
    lift = np.clip(.10 - h, 0, None) * (np.tile(np.arange(M), k) > 0)
    most = height(v[i]) * (1.10 - .16 * np.repeat(tidy, M)) + .12                         # no lock sticks out of the shape
    lift = lift - np.clip(h - most, 0, None) * .85
    X = (P_ + n[i] * lift[:, None]).reshape(k, M, 3)
    return X, np.stack(hs, 1)


where = scalp(middle) * area
r, m = scatter(where, 22000)
cell, used, keep = cKDTree(r), np.zeros(len(r), bool), []
for i in range(len(r)):                                                   # spread the locks evenly
    if not used[i]:
        keep.append(i)
        used[cell.query_ball_point(r[i], .30)] = True
r, m = r[keep], m[keep]
G, Hh = groom(r, m)
K = 72000
cr, cn = scatter(where, K)
cr = cr - cn * .03
near = cKDTree(r).query(cr, k=3)[1]
pick = near[np.arange(K), rng.choice(3, K, p=[.80, .15, .05])]

# Small curls that have dropped onto the forehead, as in the photographs.
edge = np.nonzero((np.abs(above(r) - .6) < .6) & (r[:, 2] > 6) & (r[:, 0] > -.8) & (r[:, 0] < 5.2))[0]
loose = rng.choice(edge, min(18, len(edge)), replace=len(edge) < 18)
fall = lambda p: np.array([[.62, -.50, .1]]) + np.stack([slow(p, 0) * .6, slow(p, 10) * .2, 0 * p[:, 0]], 1)
F, Fh = groom(r[loose], m[loose], level=rng.uniform(.10, .42, len(loose)), flow=fall, long=rng.uniform(.38, .72, len(loose)), curl=1.1)
count = np.r_[np.full(6, 7), np.full(len(loose) - 6, 2)]
give = rng.choice(np.nonzero(np.abs(cr[:, 1] - 12) < 2.5)[0], count.sum(), replace=False)
pick[give] = len(G) + np.repeat(np.arange(len(loose)), count)
cr[give] = np.repeat(r[loose], count, 0) + rng.normal(0, .15, (len(give), 3))
G, Hh = np.concatenate([G, F]), np.concatenate([Hh, Fh])
np.savez(P("scalp.npz"), guides=G.astype(np.float32), height=np.clip(Hh, 0, 1.3).astype(np.float32), roots=cr.astype(np.float32), pick=pick.astype(np.uint16), seed=rng.random((K, 2)).astype(np.float32))
turning = np.exp(-((beyond(v[:NV]) + OVER * .85) / 1.6) ** 2) * smooth(v[:NV, 2], .5, 4)               # the scalp is as dark where the combing turns as deeper in the hair
np.save(P("scalpmask.npy"), smooth(above(v[:NV]), .1, 1.9 - 1.1 * turning).astype(np.float32))
print("locks", len(G), "hairs", K, "skull top", v[:NV, 1].max().round(1), "hair top", np.percentile(G[..., 1], 99.8).round(1), "widest", np.percentile(np.abs(G[..., 0]), 99.8).round(1))

# ---------------------------------------------------------------- short hair, placed through the texture masks
maps = np.load(P("uvmaps.npz"))
S = maps["m"].shape[0]
face = d["mats"] == 0
Tm, Tt = tris(q[face])[0], tris(d["quads_uv"][face])[0]
U = d["uv"][Tt.reshape(-1)]
which, _ = draw(np.stack([U[:, 0] * 2 - 1, U[:, 1] * 2 - 1, 0 * U[:, 0], 0 * U[:, 0] + 1], 1), np.hstack([np.repeat(np.arange(len(Tm)), 3)[:, None], np.tile(np.eye(3), (len(Tm), 1))]).astype(np.float32), (S, S))
pos = maps["pos"].astype(np.float32)
texel = np.linalg.norm(np.cross(np.gradient(pos, axis=1), np.gradient(pos, axis=0)), axis=-1)
texel[~maps["m"]] = 0
texel = np.minimum(texel, np.percentile(texel[maps["m"]], 99))
bx, by, bz = np.moveaxis(pos, -1, 0)
out = []


def plant(w, k):
    f = np.nonzero(w.ravel() > 1e-9)[0]
    j = f[rng.choice(len(f), k, p=w.ravel()[f] / w.ravel()[f].sum())]
    t, b = Tm[np.round(which.reshape(-1, 4)[j, 0]).astype(int)], which.reshape(-1, 4)[j, 1:4]
    b = b / b.sum(1, keepdims=True)
    return t, b, (v[t] * b[..., None]).sum(1), unit((n[t] * b[..., None]).sum(1)), j


def add(t, b, dirn, bend, ln, kind):
    out.append((t, b, dirn, bend * ln[:, None], ln, np.full(len(t), kind)))


beard = maps["beard"].astype(np.float32)
beard = np.where(beard > .12, beard, 0)
BEARD = 27000
# Thin on the cheeks, full along the jaw and in the sideburn.
burn = smooth(by, -1.6, .8) * (np.abs(bx) > 5)
t, b, p, m, j = plant(beard ** 1.3 * texel * (1 + burn * 4) * (1 - .45 * smooth(np.abs(bx), 3.6, 2.6) * smooth(by, -5, -4)) * (1 + 1.1 * smooth(np.interp(np.abs(bx), [0, 2, 4, 6], [-7.7, -7.4, -6.5, -5.6]) - by, 0, .9)), BEARD)      # densest along the lower edge
g, (x, y, z) = beard.ravel()[j], p.T
sx, ax = np.sign(x), np.abs(x)
moustache = smooth(y, -4.6, -3.4) * smooth(ax, 4.0, 3.0) * smooth(z, 7, 9)
chin = smooth(-y, 5.4, 7) * smooth(ax, 4, 2)
temple = smooth(y, -2, .5) * smooth(ax, 5, 6)
way = np.stack([sx * (.10 + moustache * 1.15 * np.clip(ax / 1.2, .15, 1)), -1 + moustache * .30, .30 * (1 - moustache) * (1 - temple) - .30 * temple], 1)
jawline = smooth(ax, 4, 5.5) * smooth(-y, 1, 4)
# Trimmed close, as in the photographs: a few millimetres, slightly more under the lip and on the chin.
ln = (.15 + .03 * jawline + .09 * g + .10 * moustache + .07 * chin + .26 * temple * smooth(y, 0, 3.4)) * rng.lognormal(0, .26, BEARD)
under = smooth(-m[:, 1], .22, .62) * smooth(-y, 4, 7)                       # shorter under the jaw
ln = ln * (1 - .18 * under) * (1 - .28 * moustache * smooth(ax, 2.0, 3.3))
lean = flat(way, m)
add(t, b, unit(lean + m * (.34 + .16 * jawline - .10 * moustache - .22 * temple)[:, None] + jitter(BEARD, .20)), unit(lean - m * .30 + jitter(BEARD, .45)) * .42, ln, 0)

brow = maps["brow"].astype(np.float32)
brow = np.where((by > 3.6) & (np.abs(bx) < 7.2), brow, 0)
t, b, p, m, j = plant(brow ** 2.3 * texel * (.10 + .90 * smooth(np.abs(bx), 1.4, 3.6)), 900)
sx, o = np.sign(p[:, 0]), np.clip((np.abs(p[:, 0]) - 1.2) / 4.2, 0, 1)
ln = (.42 - .12 * o) * rng.lognormal(0, .2, len(p))
add(t, b, unit(flat(np.stack([sx * (.40 + .8 * o), .85 - 1.35 * o, 0 * o], 1), m) + m * .16 + jitter(len(p), .17)), unit(np.stack([sx, -.5 * np.ones_like(o), 0 * o], 1) - m * .3) * .22, ln, 1)

# Lashes: look at the face from the front, find where the eyeball meets skin, and root them on that edge.
Wp, Hp, X0, X1, Y0, Y1 = 2400, 900, -6., 6., 1.4, 5.9
ball = tris(q[((q >= 21451) & (q < 24591)).all(1)])[0]
both = np.concatenate([T, ball])
c = v[both.reshape(-1)]
view, _ = draw(np.stack([(c[:, 0] - X0) / (X1 - X0) * 2 - 1, (c[:, 1] - Y0) / (Y1 - Y0) * 2 - 1, -c[:, 2] / 40, 0 * c[:, 0] + 1], 1), np.hstack([np.repeat(np.arange(len(both)), 3)[:, None], np.tile(np.eye(3), (len(both), 1))]).astype(np.float32), (Wp, Hp))
tri_id = np.round(view[..., 0]).astype(int)
opening = tri_id >= len(T)
for side in (-1, 1):
    half = opening.copy()
    half[:, (np.arange(Wp) < Wp // 2) == (side > 0)] = False
    cols = np.sort(np.nonzero(half.sum(0) > 6)[0])[::1 if side < 0 else -1]            # outer corner first
    for upper, k in ((True, 230), (False, 70)):
        s = np.sort(rng.uniform(.0, .95, k) ** (1.25 if upper else 1))
        cx = cols[(s * (len(cols) - 1)).astype(int)]
        rows = [np.nonzero(half[:, a])[0] for a in cx]
        ry = np.array([a.min() - 3 if upper else a.max() + 4 for a in rows])
        ti = tri_id[ry, cx]
        good = ti < len(T)
        s, cx, ry, ti = s[good], cx[good], ry[good], ti[good]
        b, k = view[ry, cx, 1:4], len(s)
        b = b / b.sum(1, keepdims=True)
        fan = np.clip(1 - s * 1.75, -.45, 1)
        ln = ((.34 if upper else .17) * (.72 + .55 * (1 - s))) * rng.lognormal(0, .16, k)
        add(T[ti], b, unit(np.stack([side * fan * .75, np.full(k, -.18 if upper else -.55), np.full(k, .8)], 1) + jitter(k, .07)), np.stack([side * fan * .25, np.full(k, .42 if upper else -.05), np.full(k, -.10)], 1), ln, 2)

tri, bary, dirn, bend, ln, kind = (np.concatenate(z) for z in zip(*out))
at = (v[tri] * bary[..., None]).sum(1)
stray = ((kind == 1) & (at[:, 1] < 3.9)) | ((kind == 2) & ((at[:, 1] < 2.2) | (np.abs(at[:, 0]) > 5.6)))
ln, bend = np.where(stray, 0, ln), bend * (~stray)[:, None]
order = np.concatenate([rng.permutation(BEARD), BEARD + rng.permutation(len(tri) - BEARD)])
np.savez(P("short.npz"), tri=tri[order].astype(np.uint16), bary=bary[order].astype(np.float32), dir=dirn[order].astype(np.float32), bend=bend[order].astype(np.float32), len=ln[order].astype(np.float32), kind=kind[order].astype(np.uint8), beard=BEARD)
print("short hairs", len(order), "hidden", int(stray.sum()))
