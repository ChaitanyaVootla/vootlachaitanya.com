"""Write everything the browser needs: public/head/head.bin (gzip: JSON header + typed arrays) and the skin textures.
Usage: python 10_pack.py <work_dir> <public/head>"""
import sys, os, json, gzip, numpy as np, cv2
from PIL import Image
from raster import tris
P = lambda n: os.path.join(sys.argv[1], n); out = sys.argv[2]; os.makedirs(out, exist_ok=True); d = np.load(P("ict.npz")); fit = np.load(P("fit.npz")); v = fit["base"].astype(np.float64); q, qt, mats, uv = d["quads"], d["quads_uv"], d["mats"], d["uv"]; names = [str(s) for s in d["expression_names"]]; E = d["expression"].copy()
if os.path.exists(os.path.join(out, "jacket.glb")):                                   # tuck the skin under the shirt, so it never pokes through the cloth
    import trimesh
    from raster import normals
    sc = trimesh.load(os.path.join(out, "jacket.glb"), process=False); tee = [g for g in sc.dump() if g.bounds[1][1] < -8 and g.bounds[0][0] < -15 and g.bounds[0][1] > -40][0]; tee.merge_vertices(merge_tex=True, merge_norm=True)
    import scipy.sparse as sp
    sk, _ = tris(q[(np.where(q < 0, 0, q) < 11248).all(1)]); e = np.concatenate([sk[:, k] for k in ([0, 1], [1, 2], [2, 0])]); near_ = sp.coo_matrix((np.ones(len(e)*2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (11248, 11248)).tocsr(); near_ = sp.diags(1/np.maximum(np.asarray(near_.sum(1)).ravel(), 1))@near_
    way = normals(v[:11248], sk); way = near_@(near_@way); way /= np.linalg.norm(way, axis=1, keepdims=True).clip(1e-6); low = np.nonzero(v[:11248, 1] < -8.5)[0]
    def cloth(sign):                                                                  # how far the shirt is, straight out of the skin (+1) or straight into it (-1)
        at, ray, _ = tee.ray.intersects_location(v[low], way[low]*sign, multiple_hits=False); far = np.full(11248, 99.); far[low[ray]] = np.linalg.norm(at-v[low[ray]], axis=1); return far
    ahead, behind = cloth(1), cloth(-1)
    need = np.where(ahead < 5, np.clip(.15-ahead, 0, 1), np.where(behind < 1.5, behind+.35, 0)); hid = ((ahead < 5) | (behind < 1.5))*1.; tuck = need.copy()
    for _ in range(6): tuck = np.maximum(need, near_@tuck*.95*hid)                    # only skin the cloth hides moves; the collar already fits (jacket_07_collar.py), so bare skin stays where it is
    v[:11248] -= way*tuck[:, None]; print("tucked", int((need > .01).sum()), "skin points under the shirt;", int((hid[low] == 0).sum()), "bare ones untouched")
hdr, blobs, off = {"arrays": {}}, [], 0
def put(name, a, **kw):
    global off
    a = np.ascontiguousarray(a); pad = (-off) % 4; blobs.append(b"\0"*pad); off += pad; hdr["arrays"][name] = dict(type=a.dtype.name, offset=off, length=int(a.size), **kw); blobs.append(a.tobytes()); off += a.nbytes
def i16(name, a, **kw): s = float(np.abs(a).max()) or 1.; put(name, np.round(a/s*32767).astype(np.int16), scale=s/32767, **kw)
def i8(name, a, **kw): s = float(np.abs(a).max()) or 1.; put(name, np.round(a/s*127).astype(np.int8), scale=s/127, **kw)
hi = np.where(q < 0, 0, q); grp = {"skin": (hi < 11248).all(1), "socket": ((hi >= 11248) & (hi < 13294)).all(1), "gums": ((hi >= 14062) & (hi < 17039)).all(1), "teeth": ((hi >= 17039) & (hi < 21451)).all(1), "eyeL": ((hi >= 21451) & (hi < 22221)).all(1), "eyeR": ((hi >= 23021) & (hi < 23791)).all(1), "tear": ((hi >= 24591) & (hi < 24999)).all(1)}
used = np.unique(np.concatenate([q[g][q[g] >= 0] for g in grp.values()])); remap = np.full(len(v), -1); remap[used] = np.arange(len(used)); hdr["count"] = len(used); src_all, uv_all, tile_all, idx_all, base = [], [], [], [], 0; hdr["groups"] = {}
for g, sel in grp.items():                                                           # split vertices where the texture is cut; every render vertex remembers its source
    a, _ = tris(q[sel]); b, _ = tris(qt[sel]); key = a.reshape(-1).astype(np.int64)*100000+b.reshape(-1); uq, inv = np.unique(key, return_inverse=True); sv, tv = uq//100000, uq % 100000; t = uv[tv]; tile = np.floor(np.clip(t[:, 0], 0, 5.999)); src_all.append(remap[sv]); uv_all.append(np.stack([t[:, 0]-tile, t[:, 1]], 1)); tile_all.append(tile); idx_all.append(inv.reshape(-1)+base); hdr["groups"][g] = [int(sum(len(k) for k in idx_all[:-1])), int(len(inv))]; base += len(uq)
put("src", np.concatenate(src_all).astype(np.uint16)); put("uv", np.round(np.clip(np.concatenate(uv_all), 0, 1)*65535).astype(np.uint16)); put("tile", np.concatenate(tile_all).astype(np.uint8)); put("index", np.concatenate(idx_all).astype(np.uint32 if base > 65535 else np.uint16)); i16("pos", v[used])
bk = np.load(P("bake.npz")); full = lambda a, fill: np.concatenate([a, np.full(len(v)-len(a), fill)])[used]; put("ao", (full(bk["ao"], 1)*255).astype(np.uint8)); put("thick", (np.clip(full(bk["thick"], 6)/6, 0, 1)*255).astype(np.uint8)); put("scalp", (full(np.load(P("scalpmask.npy")), 0)*255).astype(np.uint8)); st, _ = tris(q[grp["skin"] | grp["socket"]]); put("skinTris", remap[st].astype(np.uint16))
hdr["eyes"] = {}
for k, lo in (("L", 21451), ("R", 23021)):                                            # eyeballs turn as solid spheres, so fit the sphere behind the cornea
    p = v[lo:lo+770]; f = p[p[:, 2] < p[:, 2].max()-.55]; A = np.c_[2*f, np.ones(len(f))]; s = np.linalg.lstsq(A, (f**2).sum(1), rcond=None)[0]; c = s[:3]; r = float(np.sqrt(s[3]+(c**2).sum())); dd = p-c; ang = np.degrees(np.arccos(dd[:, 2]/np.linalg.norm(dd, axis=1))); rr = np.linalg.norm(dd, axis=1)/r; print("eye", k, "centre", c.round(2), "radius", round(r, 3), "profile", [(a, round(float(rr[(ang >= a) & (ang < a+8)].mean()), 3)) for a in (0, 8, 16, 24, 32, 48) if ((ang >= a) & (ang < a+8)).any()]); hdr["eyes"][k] = dict(center=c.round(4).tolist(), radius=round(r, 4))
E[:, 21451:24591] = 0; E = np.array([e for e, n in zip(E, names) if "Pupil" not in n]); names = [n for n in names if "Pupil" not in n]
gt, gu = q[grp["gums"]], qt[grp["gums"]]; k = gu >= 0; t = uv[gu[k]]-[2, 0]; tongue = np.unique(gt[k][(t[:, 0] > .5) & (t[:, 1] < .47)]); tongue = tongue[np.abs(v[tongue][:, 0]) < 2.6]; print("tongue", len(tongue), v[tongue].min(0).round(1), v[tongue].max(0).round(1)); tp = v[tongue]; zf = np.clip((tp[:, 2]-(tp[:, 2].max()-3.2))/3.2, 0, 1)**1.6
for nm, dl in (("tongueUp", np.stack([0*zf, 1.15*zf, .15*zf], 1)), ("tongueOut", np.stack([0*zf, .42*zf, 1.25*zf], 1))): e = np.zeros((1, len(v), 3), np.float32); e[0, tongue] = dl; E = np.concatenate([E, e]); names.append(nm)
isT = np.zeros(len(v)); isT[tongue] = 255; put("tongue", isT[used].astype(np.uint8)); mi, md, hdr["morphs"] = [], [], {}; o = 0
for n, e in zip(names, E): e = e[used]; k = np.nonzero(np.linalg.norm(e, axis=1) > .0045)[0]; hdr["morphs"][n] = [o, len(k)]; o += len(k); mi.append(np.diff(k, prepend=0).astype(np.uint16)); md.append(e[k])
put("morphIndexDelta", np.concatenate(mi)); m = np.concatenate(md); i16("morphDelta", m.T.reshape(-1)); hdr["morphTotal"] = o
hdr["rest"] = {str(d["expression_names"][i]): round(float(r), 3) for i, r in zip(fit["use"], fit["rest"]) if r > .03 and "Look" not in str(d["expression_names"][i])}
hdr["rest"]["eyeBlink_L"] = round(hdr["rest"].get("eyeBlink_L", 0) + .13, 3)                  # his left lid sits lower than the average of the photos says
co = np.load(P("corr.npz")); pick = lambda i: int(remap[co["idx"][i][np.argmax(co["wt"][i])]]) if co["idx"][i, 0] >= 0 else -1; hdr["lids"] = {"R": [pick(i) for i in (33, 133, 159, 145)], "L": [pick(i) for i in (263, 362, 386, 374)]}; hdr["landmarks"] = [pick(i) for i in range(468)]
s = np.load(P("scalp.npz")); G = s["guides"]; hdr["hair"] = dict(guides=len(G), points=G.shape[1], strands=len(s["roots"])); i16("guides", G); put("guideHeight", (np.clip(s["height"]/1.3, 0, 1)*255).astype(np.uint8)); i16("hairRoot", s["roots"]); put("hairPick", s["pick"]); put("hairSeed", (s["seed"]*255).astype(np.uint8))
h = np.load(P("short.npz")); hdr["short"] = dict(count=len(h["len"]), beard=int(h["beard"])); put("shortTri", remap[h["tri"].astype(int)].astype(np.uint16)); put("shortBary", np.round(h["bary"][:, :2]*255).astype(np.uint8)); i8("shortDir", h["dir"]); i8("shortBend", h["bend"]); i16("shortLen", h["len"]); put("shortKind", h["kind"])
j = json.dumps(hdr, separators=(",", ":")).encode(); j += b" "*((-len(j)) % 4); raw = np.uint32([len(j)]).tobytes()+j+b"".join(blobs); z = gzip.compress(raw, 9, mtime=0); open(os.path.join(out, "head.bin"), "wb").write(z); print(f"head.bin {len(raw)/1e6:.2f} MB -> {len(z)/1e6:.2f} MB, {len(used)} vertices, {base} render vertices, {len(names)} shapes, {o} offsets")
rgb = lambda n: cv2.imread(P(n))[..., ::-1]; Image.fromarray(np.ascontiguousarray(rgb("albedo.png"))).save(os.path.join(out, "albedo.webp"), quality=88, method=4); mk = rgb("masks.png"); det = cv2.imread(P("detail.png"), 0); aux = np.stack([det, mk[..., 1], np.maximum(mk[..., 0], (mk[..., 2]*.7).astype(np.uint8))], -1); Image.fromarray(cv2.resize(aux, (1024, 1024), interpolation=cv2.INTER_AREA)).save(os.path.join(out, "masks.webp"), quality=90, method=4); Image.fromarray(cv2.imread(P("pores.png"), 0)).save(os.path.join(out, "pores.webp"), quality=86, method=4)
print({f: f"{os.path.getsize(os.path.join(out, f))/1e3:.0f} kB" for f in os.listdir(out) if os.path.isfile(os.path.join(out, f))})
