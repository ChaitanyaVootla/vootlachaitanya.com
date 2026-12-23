"""Crop the owner out of each reference photo, then find 478 landmarks, blendshape scores and a hair/skin mask.
Photos often show other people: `views.json` names the box that holds only the owner, and nothing outside it is read or kept.
Usage: python 02_landmarks.py <views.json> <face_landmarker.task> <selfie_multiclass.tflite> <out_dir>"""
import sys, os, json
from concurrent.futures import ThreadPoolExecutor
import numpy as np, cv2, mediapipe as mp
from PIL import Image, ImageOps
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
cfg, face_model, seg_model, out = sys.argv[1:5]; views = json.load(open(cfg)); fm, sm = open(face_model, "rb").read(), open(seg_model, "rb").read()
def run(v):
    raw = Image.open(v["file"]); ex = raw.getexif().get_ifd(0x8769); f35 = float(ex.get(41989) or 0); im = np.array(ImageOps.exif_transpose(raw).convert("RGB")); H, W = im.shape[:2]
    x0, y0, x1, y1 = [int(round(a * b)) for a, b in zip(v["box"], (W, H, W, H))]; c = np.ascontiguousarray(im[y0:y1, x0:x1]); h, w = c.shape[:2]; k = min(1, 1400 / max(h, w)); s = np.ascontiguousarray(cv2.resize(c, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)); mi = mp.Image(image_format=mp.ImageFormat.SRGB, data=s)
    o = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_buffer=fm), output_face_blendshapes=True, num_faces=1)
    with vision.FaceLandmarker.create_from_options(o) as lm: r = lm.detect(mi)
    if not r.face_landmarks: return v["name"] + ": NO FACE"
    p = np.array([[q.x * w, q.y * h, q.z * w] for q in r.face_landmarks[0]], np.float32); bs = {b.category_name.replace("Left", "_L").replace("Right", "_R"): float(b.score) for b in r.face_blendshapes[0]}
    o = vision.ImageSegmenterOptions(base_options=mpt.BaseOptions(model_asset_buffer=sm), output_confidence_masks=True)
    with vision.ImageSegmenter.create_from_options(o) as sg: seg = np.stack([cv2.resize(np.squeeze(m.numpy_view()), (w, h), interpolation=cv2.INTER_LINEAR) for m in sg.segment(mi).confidence_masks]).astype(np.float16)
    f = f35 / 43.27 * np.hypot(W, H) if f35 else 0                                 # 35 mm equivalent focal length, by the diagonal, in pixels
    np.savez(os.path.join(out, v["name"] + ".npz"), img=c, pts=p, seg=seg, f=f, center=[W / 2 - x0, H / 2 - y0] if v.get("full", True) else [w / 2, h / 2], bs=json.dumps(bs))
    vis = c.copy(); [cv2.circle(vis, (int(a), int(b)), max(1, w // 500), (0, 255, 90), -1) for a, b, _ in p]; t = 520 / h; cv2.imwrite(os.path.join(out, v["name"] + "_lm.png"), cv2.resize(vis, None, fx=t, fy=t, interpolation=cv2.INTER_AREA)[..., ::-1])
    return f"{v['name']}: photo {W}x{H}, crop {w}x{h}, focal35 {f35:.0f} -> {f:.0f}px, face width {np.ptp(p[:, 0]):.0f}px, squint {bs['eyeSquint_L']:.2f}, jaw {bs['jawOpen']:.2f}"
with ThreadPoolExecutor(3) as ex: [print(r) for r in ex.map(run, views)]
ims = [cv2.imread(os.path.join(out, v["name"] + "_lm.png")) for v in views]; cv2.imwrite(os.path.join(out, "all_lm.png"), np.hstack(ims))
