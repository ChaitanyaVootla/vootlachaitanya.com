"""Learn where each MediaPipe landmark sits on the model: render varied heads, detect, look the pixel up on the surface.
Usage: python 03_correspond.py <ict.npz> <face_landmarker.task> <out_dir>"""
import sys, os, numpy as np, cv2, mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
from raster import draw, tris, normals, persp
ict, model, out = sys.argv[1:4]
d = np.load(ict); N, I = d["neutral"], d["identity"]; T, q = tris(d["quads"]); mats = d["mats"][q]
keep = (mats == 0) | ((mats >= 4) & (mats <= 7)) | (mats == 1); T, q, mats = T[keep], q[keep], mats[keep]
col = np.array([[.72,.5,.38],[.12,.09,.08],[0,0,0],[0,0,0],[.9,.88,.86],[.12,.07,.05],[.9,.88,.86],[.12,.07,.05]], np.float32)[mats]
o = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=model), num_faces=1)
lm = vision.FaceLandmarker.create_from_options(o); rng = np.random.default_rng(4); W = 768; hits = [[] for _ in range(478)]; sheet = []
for k in range(28):
    w = rng.normal(0, .7, 100) * (k > 0); v = N + np.tensordot(w.astype(np.float32), I, 1)
    yaw, pit = (0, 0) if k == 0 else rng.uniform(-.38, .38), 0 if k == 0 else rng.uniform(-.2, .2)
    yaw = yaw[0] if isinstance(yaw, tuple) else yaw
    R = np.array([[1,0,0],[0,np.cos(pit),-np.sin(pit)],[0,np.sin(pit),np.cos(pit)]]) @ np.array([[np.cos(yaw),0,np.sin(yaw)],[0,1,0],[-np.sin(yaw),0,np.cos(yaw)]])
    clip, _ = persp(v, R, np.array([0, 1, -110.]), 2300, W, W); n = normals(v, T) @ R.T
    ids = np.arange(len(T)); bary = np.tile(np.eye(3, dtype=np.float32), (len(T), 1)); corners = T.reshape(-1)
    a = np.hstack([n[corners], np.repeat(ids, 3)[:, None], bary[:, :2]]).astype(np.float32)
    im, m = draw(clip[corners], a, (W, W)); nn = im[..., :3] / (np.linalg.norm(im[..., :3], axis=-1, keepdims=True) + 1e-6)
    tid = np.round(im[..., 3]).astype(int); L = np.array([.35, .5, .8]); L /= np.linalg.norm(L)
    sh = (.35 + .75 * np.clip(nn @ L, 0, 1))[..., None]; rgb = np.where(m[..., None], col[tid] * sh, [.45, .5, .55]); rgb = (np.clip(rgb, 0, 1) ** (1/2.2) * 255).astype(np.uint8)
    r = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb)))
    if not r.face_landmarks: print("no face in", k); continue
    for i, p in enumerate(r.face_landmarks[0]):
        x, y = int(round(p.x * W)), int(round(p.y * W))
        if 0 <= x < W and 0 <= y < W and m[y, x]:
            t = tid[y, x]; want = mats[t] == 0 if i < 468 else mats[t] >= 4
            if want and nn[y, x, 2] > .25: b = im[y, x, 4:6]; hits[i].append((T[t], [b[0], b[1], 1 - b.sum()]))
    if k < 6:
        vis = rgb.copy(); [cv2.circle(vis, (int(p.x*W), int(p.y*W)), 2, (0,255,90), -1) for p in r.face_landmarks[0]]; sheet.append(vis[100:680, 130:640])
Ts = T[mats == 0]; tri_c = N[Ts].mean(1); Te = T[mats >= 4]; eye_c = N[Te].mean(1); idx = np.full((478, 3), -1); wt = np.zeros((478, 3)); spread = np.zeros(478); cnt = np.array([len(h) for h in hits])
for i, h in enumerate(hits):
    if len(h) < 5: continue
    P = np.array([(N[t] * np.array(b)[:, None]).sum(0) for t, b in h]); c = np.median(P, 0); spread[i] = np.median(np.linalg.norm(P - c, axis=1))
    TT, C = (Ts, tri_c) if i < 468 else (Te, eye_c); best = (1e9,)
    for t in np.argsort(((C - c) ** 2).sum(1))[:24]:
        A, B, D = N[TT[t]]; e = np.stack([B - A, D - A], 1); s = np.linalg.lstsq(e, c - A, rcond=None)[0]; s = np.clip(s, 0, 1); s /= max(1, s.sum())
        dist = np.linalg.norm(A + e @ s - c)
        if dist < best[0]: best = (dist, t, [1 - s.sum(), s[0], s[1]])
    idx[i] = TT[best[1]]; wt[i] = best[2]
np.savez(os.path.join(out, "corr.npz"), idx=idx, wt=wt, spread=spread, count=cnt)
print("mapped", (idx[:, 0] >= 0).sum(), "of 478; median spread (model cm)", np.median(spread[cnt > 4]).round(3), "worst", np.sort(spread)[-8:].round(2))
cv2.imwrite(os.path.join(out, "corr.png"), cv2.cvtColor(np.vstack([np.hstack(sheet[:3]), np.hstack(sheet[3:6])]), cv2.COLOR_RGB2BGR))
