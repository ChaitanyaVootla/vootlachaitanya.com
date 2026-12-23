"""Unwrap the reference photos onto the head and take the light back out of them.
One sharp recent photo supplies most of the skin; the others fill in what it cannot see.
Usage: python 07_texture.py <work_dir>   -> albedo.png, masks.png (R beard, G lips, B brows), detail.png, uvmaps.npz"""
import json
import os
import sys

import cv2
import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial.transform import Rotation as Rot

from raster import draw, normals, persp, tris

P = lambda *n: os.path.join(sys.argv[1], *n)
S, NV = 2048, 11248
LUM = np.array([.3, .5, .2], np.float32)
SKIN = np.array([.272, .140, .094], np.float32)          # his skin under white light, linear
FIRST = "oct"
USE = {"oct": 5, "aug1": 1.6, "aug2": 1.6, "indoor21": .5}

d, fit, bake = np.load(P("ict.npz")), np.load(P("fit.npz")), np.load(P("bake.npz"))
names = [str(k) for k in fit["names"]]
q, qt, uv = d["quads"], d["quads_uv"], d["uv"]
face = d["mats"] == 0
corner, corner_uv = tris(q[face])[0].reshape(-1), tris(qt[face])[0].reshape(-1)
solid = tris(q[(np.where(q < 0, 0, q) < NV).all(1)])[0]
base, E = fit["base"][:NV].astype(np.float64), d["expression"][fit["use"]][:, :NV]
flat_clip = np.stack([uv[corner_uv, 0] * 2 - 1, uv[corner_uv, 1] * 2 - 1, 0 * uv[corner_uv, 0], 0 * uv[corner_uv, 0] + 1], 1)

smooth = lambda x, lo, hi: (lambda t: t * t * (3 - 2 * t))(np.clip((x - lo) / (hi - lo), 0, 1))
flip = lambda k: k[:, ::-1]


def blur(x, sigma):
    """Gaussian blur; wide ones run on a reduced copy."""
    x = x.astype(np.float32)
    k = max(1, int(sigma // 6))
    r = cv2.resize(x, (S // k, S // k), interpolation=cv2.INTER_AREA) if k > 1 else x
    r = cv2.GaussianBlur(r, (0, 0), sigma / k, borderType=cv2.BORDER_REPLICATE)
    return cv2.resize(r, (S, S), interpolation=cv2.INTER_LINEAR) if k > 1 else r


def average(x, w, sigma):
    """Blur that only listens where w is set."""
    b = blur(w, sigma) + 1e-6
    return blur(x * (w[..., None] if x.ndim == 3 else w), sigma) / (b[..., None] if x.ndim == 3 else b)


def fill(x, w):
    """Push-pull: spread known pixels into the gaps."""
    xs, ws = [x * w[..., None]], [w]
    while xs[-1].shape[0] > 4:
        n = xs[-1].shape[0] // 2
        a, b = cv2.resize(xs[-1], (n, n), interpolation=cv2.INTER_AREA), cv2.resize(ws[-1], (n, n), interpolation=cv2.INTER_AREA)
        g = np.minimum(1, b * 4) / (b + 1e-8)
        xs.append(a * g[..., None]), ws.append(b * g)
    out = xs[-1] / (ws[-1][..., None] + 1e-8)
    for a, b in zip(xs[-2::-1], ws[-2::-1]):
        out = a + cv2.resize(out, a.shape[1::-1], interpolation=cv2.INTER_LINEAR) * (1 - b[..., None])
    return out


# ---- where everything is on the texture
rest_n = normals(base, solid)
vary, m = draw(flat_clip, np.hstack([base[corner], bake["ao"][corner][:, None], rest_n[corner]]).astype(np.float32), (S, S))
bx, by, bz, ao, nx, ny, nz = np.moveaxis(vary, -1, 0)
co = np.load(P("corr.npz"))
vertex_uv = np.zeros((NV, 2))
vertex_uv[corner] = uv[corner_uv]
marks = (vertex_uv[np.clip(co["idx"], 0, NV - 1)] * co["wt"][..., None]).sum(1) * [S, -S] + [0, S]


def poly(ids, soft, hull=False, grow=0):
    k = np.zeros((S, S), np.float32)
    p = marks[[j for j in ids if co["idx"][j, 0] >= 0]].astype(np.float32)
    cv2.fillPoly(k, [(cv2.convexHull(p)[:, 0] if hull else p).astype(np.int32)], 1.)
    return blur(cv2.dilate(k, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (grow, grow))) if grow else k, soft)


brows = np.maximum(poly([70, 63, 105, 66, 107, 55, 65, 52, 53, 46], 14, True, 70), poly([300, 293, 334, 296, 336, 285, 295, 282, 283, 276], 14, True, 70))
eyes = np.maximum(poly([33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], 5, grow=26), poly([263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249], 5, grow=26))
lids = np.maximum(poly([33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], 14, grow=110), poly([263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249], 14, grow=110))
lips = poly([61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], 4)
inner = poly([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95], 5, grow=8)
# Where a beard can grow: round the mouth and chin, and by depth and height along the jaw and in front of the ear.
muzzle = np.clip(np.maximum(poly([234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454, 411, 425, 426, 322, 391, 393, 164, 167, 165, 92, 206, 205, 187], 18, grow=10), smooth(-by, 7.2, 8.6) * smooth(bz, 1.5, 4.5) * smooth(-by, 10.0, 8.4)), 0, 1)
Y = [-9.6, -8.4, -7.2, -6.0, -4.6, -3.2, -1.7, 0, 1.6, 3.4, 5]
front_edge = np.interp(by, Y, [9.0, 9.4, 9.2, 8.3, 7.0, 5.9, 5.15, 4.9, 5.0, 5.3, 6.2])
back_edge = np.interp(by, Y, [5.6, 3.6, 2.2, 1.3, .9, 1.2, 2.0, 2.4, 2.0, 1.2, .6])
grid = np.random.default_rng(3).normal(size=(48, 48, 48)).astype(np.float32)
speck = lambda cm: map_coordinates(grid, np.stack([bx, by, bz]) / cm, order=1, mode="grid-wrap")          # noise in space, so it does not stretch where the texture does
wobble = speck(.9) * .30 + speck(.33) * .22
jaw = smooth(front_edge - bz + wobble, -.9, 1.1) * smooth(bz - back_edge + wobble, -.6, 1.3) * smooth(np.abs(bx), 3.6, 4.8) * smooth(-by, -3.8, -2.4) * smooth(by, -9.6, -8.2) * m
under = smooth(-ny, .1, .55) * smooth(by, -9.9, -8.6) * smooth(-by, 5.5, 7) * smooth(bz + wobble, 3.2, 5.2) * m         # below the chin, fading before the neck
# How far behind the edge of the jaw a point is. The beard ends a finger's width under it, in single hairs, and what lies behind is plain skin.
neck = np.maximum(smooth(-ny, .15, .5), smooth(np.interp(np.abs(bx), [0, 2, 4, 6], [-8.7, -8.4, -7.5, -6.6]) - by, .3, 1.0))          # turned down, or lower than the jaw's edge
behind = (np.interp(np.abs(bx), [0, 2, 4, 6], [10.0, 9.2, 7.2, 4.6]) - bz + wobble * .8) * neck
below = smooth(np.interp(np.abs(bx), [4, 6, 8], [-7.7, -6.6, -5.6]) - by + wobble * .5, .1, .9) * smooth(np.abs(bx), 4.2, 5.2)          # the side of the neck, under the corner of the jaw
jaw = np.maximum(jaw, under) * (1 - smooth(behind, .9, 2.7)) * (1 - below)
zone = np.maximum(muzzle, jaw)
off_face = np.clip(smooth(np.abs(bx), 5.6, 6.2) * smooth(-bz, -3.0, -2.0) + smooth(-by, 6.4, 7.4) * smooth(-bz, -7.8, -6.4) + smooth(-by, 9.2, 10) + smooth(behind, .1, 1.1), 0, 1)     # ears, neck, shirt: not from the photos


# ---- unwrap each photo
def harmonics(n):
    x, y, z = n
    return np.stack([np.ones_like(x), x, y, z, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y], -1)


def unwrap(name):
    vi, z = names.index(name), np.load(P("views", name + ".npz"))
    x, img = fit["x"][vi], z["img"].astype(np.float32) / 255
    H, W = img.shape[:2]
    linear = np.where(img <= .04045, img / 12.92, ((img + .055) / 1.055) ** 2.4).astype(np.float32)
    seg = np.moveaxis(z["seg"].astype(np.float32), 0, -1)
    R, t, f = Rot.from_rotvec(x[:3]).as_matrix(), x[3:6], np.exp(x[6])
    v = base + np.tensordot(x[7:], E, 1)
    n = normals(v, solid)
    clip, px = persp(v, R, t, f, W, H, *z["center"])
    depth, hit = draw(clip[solid.reshape(-1)], px[solid.reshape(-1)][:, 2:3].astype(np.float32), (W, H))
    depth = np.where(hit, depth[..., 0], 1e9).astype(np.float32)
    toward = -(v @ R.T + t)
    toward /= np.linalg.norm(toward, axis=1, keepdims=True)
    facing = ((n @ R.T) * toward).sum(1)
    a, _ = draw(flat_clip, np.hstack([px[corner], facing[corner][:, None], n[corner]]).astype(np.float32), (S, S))
    mx, my = a[..., 0] - .5, a[..., 1] - .5
    read = lambda im, how=cv2.INTER_LINEAR: cv2.remap(im, mx, my, how, borderMode=cv2.BORDER_REPLICATE)
    inside = (mx > 2) & (my > 2) & (mx < W - 3) & (my < H - 3)
    seen = (np.abs(read(depth, cv2.INTER_NEAREST) - a[..., 2]) < .3) & inside & m
    seen = cv2.erode(seen.astype(np.uint8), np.ones((5, 5)))
    ok = np.clip((a[..., 3] - .22) / .4, 0, 1) * seen
    s = read(seg[..., :4])
    return dict(log=np.log(np.clip(read(linear, cv2.INTER_CUBIC), 1e-3, None)), ok=ok.astype(np.float32), hair=s[..., 1], N=np.moveaxis(a[..., 4:7], -1, 0), scale=f / -t[2])


views = {}
for name in USE:
    o = unwrap(name)
    lum = o["log"] @ LUM
    over = np.maximum(smooth(by, 6.4, 7.6), smooth(np.abs(bx), 5.6, 6.4) * smooth(by, 2.2, 3.6))
    o["ok"] *= 1 - off_face
    o["ok"] *= 1 - over * np.clip(blur(o["hair"], 6) * 2.5, 0, 1)
    bare = o["ok"] * (1 - np.clip(zone * 1.6, 0, 1)) * (1 - np.clip(brows * 1.8, 0, 1)) * (1 - lids) * (1 - np.clip(lips * 2, 0, 1)) * (by < 8.4)
    ii = np.nonzero((bare > .3).ravel())[0][::37]
    A, target, w = harmonics(o["N"].reshape(3, -1)[:, ii]), o["log"].reshape(-1, 3)[ii], np.ones(len(ii))
    ridge = np.diag([0] + [1] * 3 + [3] * 5) * len(ii) * .02
    for _ in range(5):                                   # even indoor light is a smooth function of direction: fit it on bare skin, divide it out
        C = np.linalg.solve(A.T @ (A * w[:, None]) + ridge, A.T @ (target * w[:, None]))
        w = 1 / (1 + (np.abs(A @ C - target).mean(1) / .09) ** 2)
    o["flat"] = (o["log"] - (harmonics(o["N"]).reshape(-1, 9) @ C).reshape(S, S, 3)).astype(np.float32)
    drift = average(o["flat"], bare + 1e-4, 90)                        # what the smooth fit missed: slow changes across bare skin are light too
    o["flat"] -= np.clip(drift, -.6, .6) * .85
    print(name, "light left over", np.abs(drift[bare > .5] @ LUM).mean().round(3), "fit error", np.abs(A @ C - target).mean().round(3))
    over_hair = over * smooth(-(o["flat"] @ LUM), .22, .4)               # loose hairs on the forehead
    o["ok"] *= 1 - np.clip(blur(over_hair, 3) * 4, 0, 1)
    # Shine is white light on top of the skin: brighter than its surroundings and less red. Take it down to them.
    near = average(o["flat"], bare + 1e-4, 34)
    extra = (o["flat"] - near) @ LUM
    grey = (o["flat"][..., 2] - o["flat"][..., 0]) - (near[..., 2] - near[..., 0])
    shine = smooth(extra, .05, .22) * smooth(grey, .0, .14) * (1 - lids * .7)
    shine = np.clip(blur(shine, 2) * 1.5, 0, 1)[..., None]
    o["flat"] = o["flat"] * (1 - shine) + (near + np.clip((o["flat"] - near) * .25, -.1, .05)) * shine
    o["bare"] = bare
    views[name] = o

lead = views[FIRST]
for name, o in views.items():                            # same white balance and exposure everywhere
    both = lead["bare"] * o["bare"]
    o["flat"] += ((lead["flat"] - o["flat"]) * both[..., None]).sum((0, 1)) / (both.sum() + 1e-6)

# ---- merge: colour from everyone, fine detail from whoever sees the spot best
score = np.stack([USE[n] * o["ok"] ** 1.5 * o["scale"] for n, o in views.items()])
best = score.argmax(0)
cut = np.stack([blur((best == i) * (score[i] > 0), 9) * (score[i] > 0) for i in range(len(views))])
known = np.clip(score.max(0) / (USE[FIRST] * lead["scale"]) * 6, 0, 1)
cut /= cut.sum(0) + 1e-6
feature = np.clip(zone + brows * 1.5 + lids + lips * 2, 0, 1)
low_w = np.stack([blur(np.where(feature > .3, cut[i], score[i]), 6) * (o["ok"] > 0) for i, o in enumerate(views.values())])
low_w /= low_w.sum(0) + 1e-6
low, high = 0, 0
for i, o in enumerate(views.values()):
    soft = average(o["flat"], o["ok"] + 1e-5, 16)
    low, high = low + soft * low_w[i][..., None], high + (o["flat"] - soft) * cut[i][..., None]
whole = low + high
mirror = np.clip(known + 0, 0, 1)
both = known + flip(known) * (1 - known) * .999
whole = (whole * known[..., None] + flip(whole) * (flip(known) * (1 - known))[..., None]) / (both[..., None] + 1e-5)
known = np.clip(both, 0, 1)
ref = np.array([np.average(whole[..., k][lead["bare"] > .5]) for k in range(3)])
whole = whole - ref                                      # 0 = his ordinary skin
dark_here = -np.log(np.clip(ao, .25, 1)) * (1 - zone) * .45                # the renderer adds this shading again
whole = whole + (dark_here * known)[..., None]

# ---- where no photo reaches: the same skin, evened out
rng = np.random.default_rng(7)
noise = lambda sigma: (lambda k: k / k.std())(blur(rng.normal(size=(S, S)), sigma))
mottle = (noise(34) * .030 + noise(12) * .024 + noise(4) * .016 + noise(1.6) * .018)[..., None] * np.array([.8, 1.05, 1.15], np.float32)
bare_known = known * (1 - np.clip(zone * 1.6, 0, 1)) * (1 - np.clip(brows * 1.8, 0, 1)) * (1 - lids) * (by < 8.3)
around = np.clip(fill(whole, np.clip(bare_known, 0, 1)), -.2, .2)
near = fill(whole, np.clip(known * 1.0, 0, 1))
close = smooth(blur((known > .3).astype(np.float32), 14), .02, .5)[..., None]
rest = near * close * .8 + around * (1 - close * .8) * .6 + mottle
rim, lip_in = np.log(np.array([.17, .078, .06]) / SKIN), np.log(np.array([.25, .092, .088]) / SKIN)      # lid edges and the inside of the lips
rest = rest * (1 - eyes[..., None]) + rim * eyes[..., None]
rest = rest * (1 - lips[..., None]) + lip_in * lips[..., None]
keep = smooth(known, .05, .6)[..., None]
skin = whole * keep + rest * (1 - keep)

# ---- beard, brows, lips
lum = skin @ LUM
shade = -lum
beard_photo = smooth(blur(shade, 5), .12, .58) * muzzle * keep[..., 0]
beard_side = jaw * np.interp(by, Y, [.35, .8, .95, .95, .95, .95, .95, .98, 1, 1, 1])
beard = np.clip(np.maximum(beard_photo, beard_side), 0, 1) * (1 - np.clip(lips * 1.6, 0, 1)) * m
stubble = beard_side * (1 - .75 * smooth(behind, .6, 1.8)) * (1 - smooth(shade, .3, .9) * keep[..., 0])            # tint only where the photo did not already show it
grain = smooth(noise(1.3) * .5 + noise(2.4) * .5, -.9, 1.1)
skin -= (stubble * (.44 + .34 * grain))[..., None] * np.array([1.3, 1, .76], np.float32)          # dark hair under skin reads grey, not brown
brow = smooth(blur(shade, 3), .30, 1.0) * np.clip(brows * 1.6, 0, 1) * keep[..., 0]
skin = skin + lips[..., None] * np.array([-.46, -.52, -.38], np.float32)
skin -= (.10 * smooth(by, 5.4, 7.6) * (by < 8.6))[..., None]
dull = np.clip(np.maximum(brow * 1.4, lids * .75), 0, 1)[..., None]                                     # hair and thin lids are grey-brown: hold the colour down there
skin = lum[..., None] + (skin - lum[..., None]) * (1 - .62 * dull) + lids[..., None] * np.array([-.20, -.04, .02], np.float32)
thin = np.clip(brows * 1.5, 0, 1) * (.14 + .26 * (1 - smooth(np.abs(bx), 1.4, 3.2)))                        # the strands add their own darkness on top of the photo's
skin = np.where(skin < 0, skin * (1 - thin[..., None]), skin)
mouth_in = np.log(np.array([.28, .085, .078]) / SKIN)
skin = skin * (1 - inner[..., None]) + mouth_in * inner[..., None]

albedo = np.exp(np.clip(skin, -3.4, .8)) * SKIN
albedo = np.where(m[..., None], albedo, cv2.dilate((albedo * m[..., None]).astype(np.float32), np.ones((9, 9))))
albedo = np.where(albedo.sum(-1, keepdims=True) > 1e-4, albedo, SKIN)

# ---- relief: creases and pores are darker than what surrounds them
bareD = (1 - np.clip(blur(beard, 6) * 1.6, 0, 1)) * (1 - np.clip(brow * 1.7, 0, 1)) * (1 - eyes) * (by < 8.4) * keep[..., 0]
fine = blur(lum, .7) - average(lum, np.clip(bareD, 0, 1) + 1e-4, 7)
relief = np.tanh(fine / .16) * bareD * smooth(known, .7, 1) * (1 - np.maximum(smooth(np.abs(bx), 4.6, 5.8), smooth(by, 7.2, 8.2)))
encode = lambda x: np.clip(np.where(x <= .0031308, x * 12.92, 1.055 * np.clip(x, 1e-9, None) ** (1 / 2.4) - .055), 0, 1)
cv2.imwrite(P("albedo.png"), (encode(albedo)[..., ::-1] * 255 + .5).astype(np.uint8))
cv2.imwrite(P("masks.png"), (np.clip(np.stack([brow, lips, beard], -1), 0, 1) * 255).astype(np.uint8))
cv2.imwrite(P("detail.png"), (np.clip(relief * .5 + .5, 0, 1) * 255).astype(np.uint8))
half = lambda x: x.astype(np.float16)
np.savez(P("uvmaps.npz"), pos=half(vary[..., :3]), m=m, beard=half(beard), brow=half(brow), lips=half(lips), eyes=half(eyes))
view = lambda x: cv2.resize(x.astype(np.float32), (900, 900), interpolation=cv2.INTER_AREA)
sheet = np.hstack([view(encode(np.exp(lead["log"])) * (lead["ok"] > 0)[..., None]), view(encode(albedo)), view(np.stack([beard, lips, brow], -1))])
cv2.imwrite(P("tex_view.png"), (sheet[..., ::-1] * 255).clip(0, 255).astype(np.uint8))
print("photo covers", round(float((known > .3).sum() / m.sum()), 2), "of the face texture")
