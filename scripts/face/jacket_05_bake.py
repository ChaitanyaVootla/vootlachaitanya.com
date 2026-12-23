"""Puffer jacket, step 5 (Blender 5.3): bakes, glb, previews.
    blender -b -P jacket_05_bake.py -- <jacket work folder> [ao|normal|export|preview ...]
Every stage keeps its result in work/, so one can be repeated on its own.
Simulation space (x, y up, z front) sits in Blender as (x, -z, y); the glTF exporter turns that back."""
import bpy, bmesh, sys, os, math, time
import numpy as np
from mathutils import Vector
argv = sys.argv[sys.argv.index("--") + 1:]
ROOT = argv[0].replace("\\", "/"); stages = argv[1:] or ["ao", "normal", "export", "preview"]
W, OUT = ROOT + "/work", ROOT + "/out"
os.makedirs(OUT, exist_ok=True)
M = np.load(W + "/meshes.npz")
t0 = time.time()
def log(*a): print("[jacket %.1fs]" % (time.time() - t0), *a, flush=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "OPTIX"; pr.get_devices()
for d in pr.devices: d.use = d.type == "OPTIX"
S.cycles.device = "GPU"
b2 = lambda v: np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def mesh(name, v, f, uv=None, smooth=True, col=None):
    """v already in Blender axes, uv per corner"""
    me = bpy.data.meshes.new(name)
    f = np.asarray(f, np.int32); n = f.shape[1]
    me.vertices.add(len(v)); me.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    me.loops.add(f.size); me.loops.foreach_set("vertex_index", f.ravel())
    me.polygons.add(len(f)); me.polygons.foreach_set("loop_start", np.arange(0, f.size, n, dtype=np.int32))
    me.polygons.foreach_set("use_smooth", np.full(len(f), smooth))
    if uv is not None:
        l = me.uv_layers.new(name="UVMap"); l.data.foreach_set("uv", np.asarray(uv, np.float32).ravel())
    if col is not None:
        c = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        c.data.foreach_set("color", np.c_[col, np.ones(len(col))].astype(np.float32).ravel())
    me.update(calc_edges=True); me.validate()
    ob = bpy.data.objects.new(name, me); S.collection.objects.link(ob)
    return ob


def high(name):
    v, uv, f = M[name + "_v"], M[name + "_uv"], M[name + "_f"]
    rm = M[name + "_remap"] if name + "_remap" in M.files else np.arange(len(v))
    use = np.unique(rm[f]); new = np.full(len(v), -1); new[use] = np.arange(len(use))
    ob = mesh(name + "_hi", b2(v)[use], new[rm[f]], uv[f.ravel()])
    return ob, use


def activate(ob):
    for o in bpy.context.selected_objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob


def low(name):
    d = np.load(f"{W}/low_{name}.npz"); f = d["f"]
    return mesh(name, b2(d["v"]), f, d["uv"][f.ravel()])


def zipmesh(): return mesh("zip", b2(M["zip_v"]), M["zip_f"], M["zip_uv"][M["zip_f"].ravel()], smooth=False, col=M["zip_c"])


def body():
    B = np.load(W + "/bodymesh.npz"); return mesh("body", b2(B["body_v"]), B["body_f"])


def image(name, size, flt=False):
    return bpy.data.images.new(name, size, size, alpha=False, float_buffer=flt, is_data=True)


def write_png(px, path):
    """px (h, w, 3) 0..1, first row at the top"""
    h, w = px.shape[:2]
    im = bpy.data.images.new("w", w, h, alpha=False, is_data=True)
    a = np.ones((h, w, 4), np.float32); a[..., :3] = px[::-1]
    im.pixels.foreach_set(a.ravel()); im.filepath_raw = path; im.file_format = "PNG"; im.save(); bpy.data.images.remove(im)


def read_px(im):
    a = np.zeros(im.size[0] * im.size[1] * 4, np.float32); im.pixels.foreach_get(a)
    return a.reshape(im.size[1], im.size[0], 4)[::-1, :, :3]


def bake(ob, kind, size, samples, setup=None, margin=8, **kw):
    im = image("bake", size, True)
    m = bpy.data.materials.new("bake"); m.use_nodes = True; nt = m.node_tree
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = im
    if setup: setup(nt)
    nt.nodes.active = tn
    ob.data.materials.clear(); ob.data.materials.append(m)
    activate(ob); S.cycles.samples = samples; S.cycles.use_denoising = False
    S.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type=kind, margin=margin, margin_type="EXTEND", use_clear=True, **kw)
    px = read_px(im); bpy.data.images.remove(im); return px


if "ao" in stages:
    w = bpy.data.worlds.new("w"); S.world = w; w.light_settings.distance = 14.0
    a, _ = high("shell"); b, _ = high("tee"); z = zipmesh(); h = body()
    for ob, n, sz in ((a, "shell", 2048), (b, "tee", 1024)):
        px = bake(ob, "AO", sz, 160); g = px.mean(-1)
        # light blur of the sampling noise only
        k = np.array([1, 4, 6, 4, 1], np.float32) / 16
        for ax in (0, 1): g = sum(k[i] * np.roll(g, i - 2, ax) for i in range(5))
        if n == "shell": g = g * np.load(W + "/shell_line.npy")
        write_png(np.repeat(np.clip(g, 0.15, 1)[..., None], 3, 2), f"{OUT}/{n}_ao.png"); log("ao", n, "mean %.3f" % g.mean())
    for o in (a, b, z, h): bpy.data.objects.remove(o)

if "normal" in stages:
    for n, sz in (("shell", 2048), ("tee", 1024)):
        N = np.load(f"{W}/{n}_obj.npy"); N = np.stack([N[..., 0], -N[..., 2], N[..., 1]], -1)
        src = image("obj", sz, True); a = np.ones((sz, sz, 4), np.float32); a[..., :3] = (N * 0.5 + 0.5)[::-1]
        src.pixels.foreach_set(a.ravel()); src.pack()
        ob = low(n)
        def setup(nt):
            t = nt.nodes.new("ShaderNodeTexImage"); t.image = src
            q = nt.nodes.new("ShaderNodeNormalMap"); q.space = "OBJECT"
            nt.links.new(t.outputs[0], q.inputs["Color"]); nt.links.new(q.outputs[0], nt.nodes["Principled BSDF"].inputs["Normal"])
        px = bake(ob, "NORMAL", sz, 8, setup, normal_space="TANGENT", normal_r="POS_X", normal_g="POS_Y", normal_b="POS_Z")
        bad = (px.sum(-1) < 0.05); px[bad] = (0.5, 0.5, 1)
        write_png(px, f"{OUT}/{n}_normal.png")
        q = px * 2 - 1; log("normal", n, "tilt p50 %.1f p95 %.1f deg, below horizon %.4f%%" % (*np.degrees(np.arccos(np.clip(np.percentile(q[..., 2][~bad], [50, 5]), -1, 1))), 100 * (q[..., 2] < 0).mean()))
        bpy.data.objects.remove(ob)

if "export" in stages:
    obs = [low("shell"), zipmesh(), low("tee")]
    for o in obs:
        m = bpy.data.materials.new(o.name); o.data.materials.append(m)
    for o in obs:
        o.select_set(True)
        old = bpy.data.meshes.get(o.name)
        if old and old != o.data: bpy.data.meshes.remove(old)
        o.data.name = o.name
    bpy.ops.export_scene.gltf(filepath=OUT + "/jacket.glb", export_format="GLB", use_selection=True, export_yup=True, export_normals=True,
                              export_tangents=True, export_texcoords=True, export_materials="EXPORT", export_animations=False, export_vertex_color="ACTIVE")
    log("glb", {o.name: len(o.data.polygons) * (2 if o.name == "zip" else 1) for o in obs}, os.path.getsize(OUT + "/jacket.glb") // 1024, "KB")
    for o in obs: bpy.data.objects.remove(o)

if "preview" in stages:
    COL = dict(shell=(0.56, 0.088, 0.031), tee=(0.15, 0.035, 0.080))
    ROU = dict(shell=0.56, tee=0.92)
    def tex(nt, path, uvscale=None):
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(path, check_existing=True); t.image.colorspace_settings.name = "Non-Color"
        if uvscale:
            u = nt.nodes.new("ShaderNodeUVMap"); mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (*uvscale, 1)
            nt.links.new(u.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], t.inputs[0])
        return t
    def cloth(n):
        m = bpy.data.materials.new(n); m.use_nodes = True; nt = m.node_tree; p = nt.nodes["Principled BSDF"]
        p.inputs["Roughness"].default_value = ROU[n]
        ao = tex(nt, f"{OUT}/{n}_ao.png"); weave = None
        if n == "shell":                                               # whiteout-style blend: add the weave's slope to the baked normal
            wv = tex(nt, f"{OUT}/nylon_normal.png", (38, 24))
            weave = nt.nodes.new("ShaderNodeVectorMath"); weave.operation = "MULTIPLY_ADD"; weave.inputs[1].default_value = (0.35, 0.35, 0); weave.inputs[2].default_value = (-0.175, -0.175, 0)
            nt.links.new(wv.outputs[0], weave.inputs[0])
        nm = tex(nt, f"{OUT}/{n}_normal.png"); q = nt.nodes.new("ShaderNodeNormalMap"); last = nm.outputs[0]
        if weave:
            ad = nt.nodes.new("ShaderNodeVectorMath"); nt.links.new(last, ad.inputs[0]); nt.links.new(weave.outputs[0], ad.inputs[1]); last = ad.outputs[0]
        nt.links.new(last, q.inputs["Color"])
        if not hi: nt.links.new(q.outputs[0], p.inputs["Normal"])
        # Cycles casts real shadows; a third of the baked occlusion keeps the seams' depth without darkening twice
        mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs[0].default_value = 0.35
        mx.inputs[6].default_value = (*COL[n], 1); nt.links.new(ao.outputs[0], mx.inputs[7]); nt.links.new(mx.outputs[2], p.inputs["Base Color"])
        if n == "tee": p.inputs["Sheen Weight"].default_value = 0.25; p.inputs["Sheen Roughness"].default_value = 0.5
        if "aoonly" in stages:                                         # the occlusion map at full strength, unlit
            em = nt.nodes.new("ShaderNodeEmission"); nt.links.new(ao.outputs[0], em.inputs[0]); nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs[0])
        return m
    hi = "hi" in stages
    a, b, z, h = (high("shell")[0] if hi else low("shell")), (high("tee")[0] if hi else low("tee")), zipmesh(), body()
    a.data.materials.append(cloth("shell")); b.data.materials.append(cloth("tee"))
    m = bpy.data.materials.new("zip"); m.use_nodes = True; nt = m.node_tree; p = nt.nodes["Principled BSDF"]
    c = nt.nodes.new("ShaderNodeVertexColor"); c.layer_name = "Color"; nt.links.new(c.outputs[0], p.inputs["Base Color"])
    u = nt.nodes.new("ShaderNodeUVMap"); sp = nt.nodes.new("ShaderNodeSeparateXYZ"); g = nt.nodes.new("ShaderNodeMath"); g.operation = "GREATER_THAN"; g.inputs[1].default_value = 0.25
    nt.links.new(u.outputs[0], sp.inputs[0]); nt.links.new(sp.outputs[0], g.inputs[0]); nt.links.new(g.outputs[0], p.inputs["Metallic"])
    rg = nt.nodes.new("ShaderNodeMapRange"); rg.inputs["To Min"].default_value = 0.85; rg.inputs["To Max"].default_value = 0.38; nt.links.new(g.outputs[0], rg.inputs["Value"]); nt.links.new(rg.outputs[0], p.inputs["Roughness"])
    z.data.materials.append(m)
    m = bpy.data.materials.new("skin"); m.use_nodes = True; m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.32, .29, .27, 1); h.data.materials.append(m)
    w = bpy.data.worlds.new("sky"); S.world = w; w.use_nodes = True; bg = w.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (.55, .70, 1, 1); bg.inputs[1].default_value = .55
    l = bpy.data.lights.new("sun", "SUN"); l.energy = 3.6; l.angle = .02; l.color = (1, .93, .82); o = bpy.data.objects.new("sun", l); S.collection.objects.link(o)
    o.rotation_euler = Vector((-.62, .62, -.75)).to_track_quat("-Z", "Y").to_euler()
    S.view_settings.view_transform = "Standard"; S.cycles.samples = 160; S.cycles.use_denoising = True
    views = dict(front=(1.5, -8, 0, 0, 52, 1200, 1200), side=(0, -8, 0, 45, 52, 1200, 1200), photo=(1.5, 4.6, 0, 0, 48.7, 1200, 1200),
                 left=(0, -8, 0, -45, 52, 1200, 1200), back=(0, -8, 0, 140, 60, 1000, 1000), collar=(1.5, -12.5, 4, 0, 28, 1400, 1050), vtip=(0.6, -17, 6, 0, 9, 900, 700), arm=(-17, -23, 0, -45, 18, 1000, 1000), chest=(13, -22, 5, 15, 22, 1200, 1000), slider=(8.5, -11.5, 9, 10, 8, 900, 700), colside=(3, -12, 0, 48, 28, 1400, 1050))
    want = [s[5:] for s in stages if s.startswith("view:")] or ["front", "side"]
    for n in want:
        tx, ty, tz, yaw, wd, rx, ry = views[n]; dist = 130
        c = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", c); S.collection.objects.link(co)
        t = Vector((tx, -tz, ty)); y = math.radians(yaw)
        co.location = t + dist * Vector((math.sin(y), -math.cos(y), 0)); co.rotation_euler = (t - co.location).to_track_quat("-Z", "Y").to_euler()
        c.lens_unit = "FOV"; c.angle = 2 * math.atan(wd / 2 / dist); c.clip_end = 1000
        S.render.resolution_x, S.render.resolution_y = rx, ry; S.camera = co
        S.render.filepath = (f"{OUT}/preview_{n}.png" if n in ("front", "side") and not hi and "aoonly" not in stages else f"{W}/p_{n}{'_hi' if hi else '_ao' if 'aoonly' in stages else ''}.png"); bpy.ops.render.render(write_still=True)
    log("previews", want)
