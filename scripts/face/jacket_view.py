"""Quick Cycles look at work-in-progress meshes.
blender -b -P jacket_view.py -- scene.npz out_prefix [views] [samples] [res]
scene.npz holds <name>_v (n,3) and <name>_f (m,3|4), optional <name>_c colour (linear rgb), <name>_r roughness.
Data is in body.obj space (Y up, +Z front); Blender is Z up, so (x, y, z) -> (x, -z, y)."""
import bpy, sys, numpy as np, math
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index("--") + 1:]
import os
D = np.load(a[0]); out = os.path.abspath(a[1])
views = (a[2] if len(a) > 2 else "front,side").split(",")
spp = int(a[3]) if len(a) > 3 else 48
res = int(a[4]) if len(a) > 4 else 900
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "OPTIX"; pr.get_devices()
for d in pr.devices: d.use = d.type == "OPTIX"
S.cycles.device = "GPU"; S.cycles.samples = spp; S.cycles.use_denoising = True
S.view_settings.view_transform = "Standard"
def mat(name, col, rough):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1); b.inputs["Roughness"].default_value = rough
    return m
for k in [k[:-2] for k in D.files if k.endswith("_v")]:
    v = D[k + "_v"].astype(np.float32); f = D[k + "_f"].astype(np.int32)
    v = np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)
    me = bpy.data.meshes.new(k)
    me.vertices.add(len(v)); me.vertices.foreach_set("co", v.ravel())
    n = f.shape[1]
    me.loops.add(f.size); me.loops.foreach_set("vertex_index", f.ravel())
    me.polygons.add(len(f)); me.polygons.foreach_set("loop_start", np.arange(0, f.size, n, dtype=np.int32))
    me.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
    me.update(calc_edges=True)
    ob = bpy.data.objects.new(k, me); S.collection.objects.link(ob)
    c = D[k + "_c"] if k + "_c" in D.files else (.4, .4, .4)
    r = float(D[k + "_r"]) if k + "_r" in D.files else .5
    me.materials.append(mat(k, [float(x) for x in c], r))
w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (.55, .7, 1, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = .55
l = bpy.data.lights.new("sun", "SUN"); l.energy = 3.6; l.angle = .03; l.color = (1, .93, .82)
o = bpy.data.objects.new("sun", l); S.collection.objects.link(o)
o.rotation_euler = Vector((-.62, .62, -.75)).to_track_quat("-Z", "Y").to_euler()   # from the wearer's upper left front
def cam(tx, ty, tz, yaw, width, dist=130, pitch=0):
    c = bpy.data.cameras.new("c"); ob = bpy.data.objects.new("c", c); S.collection.objects.link(ob)
    t = Vector((tx, -tz, ty)); y = math.radians(yaw); p = math.radians(pitch)
    ob.location = t + dist * Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p)))
    ob.rotation_euler = (t - ob.location).to_track_quat("-Z", "Y").to_euler()
    c.lens_unit = "FOV"; c.angle = 2 * math.atan(width / 2 / dist); c.clip_end = 1000
    return ob
V = dict(photo=(1.5, 4.6, 0, 0, 48.7), front=(0, -17, 0, 0, 54), side=(0, -17, 0, 45, 54), left=(0, -17, 0, -45, 54),
         collar=(1, -12, 4, 0, 30), colside=(0, -12, 0, 50, 30), back=(0, -15, 0, 150, 56), top=(0, -12, 0, 0, 50, 130, 50))
S.render.resolution_x = res; S.render.resolution_y = res * 3 // 4
for n in views:
    S.render.resolution_y = res if n == "photo" else res * 3 // 4
    S.camera = cam(*V[n]); S.render.filepath = f"{out}_{n}.png"
    bpy.ops.render.render(write_still=True)
