"""comp.py -- model out frames action view_yaw_deg dist_m cam_h shift_x sun_az sun_el spp [res_w res_h]"""
import bpy, sys, math, os
from mathutils import Vector
a = sys.argv[sys.argv.index("--")+1:]
path, out, frames, action = a[0], a[1], a[2], a[3]
yaw, dist, camh, shx, saz, sel, spp = map(float, a[4:11])
W = int(a[11]) if len(a) > 11 else 1280; H = int(a[12]) if len(a) > 12 else 720
bpy.ops.wm.read_factory_settings(use_empty=True)
if path.endswith(".usdz"): bpy.ops.wm.usd_import(filepath=path)
else: bpy.ops.import_scene.gltf(filepath=path)
sc = bpy.context.scene
for o in list(sc.objects):
    if o.name.startswith("Icosphere"): bpy.data.objects.remove(o)
arm = next((o for o in sc.objects if o.type == "ARMATURE"), None)
if arm and action != "-":
    act = next(x for x in bpy.data.actions if x.name == action or x.name.startswith(action + "."))
    arm.animation_data_create()
    for t in list(arm.animation_data.nla_tracks): arm.animation_data.nla_tracks.remove(t)
    arm.animation_data.action = act
if os.environ.get("HAIR"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import hair; hair.grow(sc)
dg = bpy.context.evaluated_depsgraph_get()
lo = Vector((1e9,)*3); hi = -lo
for o in sc.objects:
    if o.type != "MESH": continue
    m = o.evaluated_get(dg).to_mesh()
    for v in m.vertices:
        w = o.matrix_world @ v.co; lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
    o.evaluated_get(dg).to_mesh_clear()
c = (lo + hi) / 2; ht = hi.z - max(lo.z, 0) if path.endswith(".usdz") else hi.z - lo.z
gz = 0.0 if path.endswith(".usdz") else lo.z
bpy.ops.mesh.primitive_plane_add(size=80, location=(c.x, c.y, gz))
g = sc.objects["Plane"]; g.is_shadow_catcher = True
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
nt = w.node_tree; bg = nt.nodes["Background"]; sky = nt.nodes.new("ShaderNodeTexSky")
try: sky.sky_type = "NISHITA"
except Exception: pass
try: sky.sun_elevation = math.radians(sel); sky.sun_rotation = math.radians(saz); sky.sun_disc = False
except Exception: pass
nt.links.new(sky.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = float(os.environ.get("SKY", "0.25"))
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sc.collection.objects.link(sun)
sun.data.energy = float(os.environ.get("SUN", "5")); sun.data.angle = math.radians(1.5); sun.data.color = (1.0, 0.95, 0.88)
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam
import os
cam.data.lens = 32; cam.data.shift_x = shx; cam.data.shift_y = float(os.environ.get("SHY", "0"))
target = Vector((c.x, c.y, gz + ht * 0.5))
d = Vector((math.cos(math.radians(yaw)), math.sin(math.radians(yaw)), 0))
cam.location = Vector((c.x, c.y, gz + camh)) + d * dist
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
# saz: degrees the sun sits to the left of the camera, seen from the figure
ra = math.radians(yaw + saz)
src = Vector((math.cos(ra) * math.cos(math.radians(sel)), math.sin(ra) * math.cos(math.radians(sel)), math.sin(math.radians(sel))))
sun.rotation_euler = (-src).to_track_quat("-Z", "Y").to_euler()
sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"; prefs.get_devices()
for dv in prefs.devices: dv.use = dv.type == "OPTIX"
sc.cycles.device = "GPU"; sc.cycles.samples = int(spp); sc.cycles.use_denoising = True
sc.cycles.transparent_max_bounces = 64; sc.cycles.max_bounces = 6
sc.render.film_transparent = True
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = os.environ.get("LOOK", "AgX - Medium High Contrast")
sc.render.resolution_x = W; sc.render.resolution_y = H
sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
if ":" in frames:
    s0, s1, st = map(int, frames.split(":")); fl = range(s0, s1 + 1, st)
else: fl = [int(x) for x in frames.split(",")]
for i, f in enumerate(fl):
    sc.frame_set(f); sc.render.filepath = f"{out}_{i:04d}.png"; bpy.ops.render.render(write_still=True)
print("done", len(fl))
