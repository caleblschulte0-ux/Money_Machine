"""Mammoth walking across open ground with real fur, camera tracking alongside."""
import bpy, sys, math, os
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hair
a = sys.argv[sys.argv.index("--")+1:]
path, out, nframes, spp = a[0], a[1], int(a[2]), int(a[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
sc = bpy.context.scene
for o in list(sc.objects):
    if o.name.startswith("Icosphere"): bpy.data.objects.remove(o)
arm = next(o for o in sc.objects if o.type == "ARMATURE")
arm.animation_data_create(); arm.animation_data.action = bpy.data.actions["Walk"]
hair.grow(sc)
# walk cycle loops via NLA-free cycles modifier on fcurves
act = arm.animation_data.action
try:
    fcs = [fc for l in act.layers for st in l.strips for cb in st.channelbags for fc in cb.fcurves]
except Exception:
    fcs = list(act.fcurves)
for fc in fcs: fc.modifiers.new("CYCLES")
# move forward (head is -x): one stride (0.25 model units) per 48-frame cycle
speed = 0.25 / 48
arm.location = (0, 0, 0); arm.keyframe_insert("location", frame=0)
arm.location = (-speed * nframes, 0, 0); arm.keyframe_insert("location", frame=nframes)
for fc in arm.animation_data.action.fcurves if hasattr(arm.animation_data.action, "fcurves") else []:
    pass
# linear interpolation on the object move
for l in arm.animation_data.action.layers:
    for st in l.strips:
        for cb in st.channelbags:
            for fc in cb.fcurves:
                if fc.data_path == "location":
                    for k in fc.keyframe_points: k.interpolation = "LINEAR"
# ground: dry grass and dirt
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, -0.43, 0))
g = sc.objects["Plane"]; gm = bpy.data.materials.new("ground"); gm.use_nodes = True; nt = gm.node_tree
bs = nt.nodes["Principled BSDF"]; nz = nt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 2.5; nz.inputs["Detail"].default_value = 12
ramp = nt.nodes.new("ShaderNodeValToRGB"); ramp.color_ramp.elements[0].color = (0.05, 0.045, 0.025, 1); ramp.color_ramp.elements[1].color = (0.2, 0.17, 0.09, 1)
nt.links.new(nz.outputs["Fac"], ramp.inputs[0]); nt.links.new(ramp.outputs[0], bs.inputs["Base Color"]); bs.inputs["Roughness"].default_value = 1
bump = nt.nodes.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.4; nt.links.new(nz.outputs["Fac"], bump.inputs["Height"]); nt.links.new(bump.outputs[0], bs.inputs["Normal"])
g.data.materials.append(gm)
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
sky = w.node_tree.nodes.new("ShaderNodeTexSky")
try: sky.sky_type = "NISHITA"; sky.sun_elevation = math.radians(22); sky.sun_rotation = math.radians(250)
except Exception: pass
w.node_tree.links.new(sky.outputs[0], w.node_tree.nodes["Background"].inputs[0]); w.node_tree.nodes["Background"].inputs[1].default_value = 0.3
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sc.collection.objects.link(sun)
sun.data.energy = 4; sun.data.angle = math.radians(1.5); sun.data.color = (1, 0.9, 0.78)
sun.rotation_euler = (math.radians(68), 0, math.radians(-40))
sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"; prefs.get_devices()
for dv in prefs.devices: dv.use = dv.type == "OPTIX"
sc.cycles.device = "GPU"; sc.cycles.samples = spp; sc.cycles.use_denoising = True; sc.cycles.max_bounces = 6
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
sc.render.resolution_x = 1280; sc.render.resolution_y = 720
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 40; cam.data.dof.use_dof = True; cam.data.dof.aperture_fstop = 2.8
for f in range(nframes):
    sc.frame_set(f)
    x = -speed * f
    tgt = Vector((x - 0.2, -0.43, 0.6))
    cam.location = tgt + Vector((-0.9, -3.9, 0.25))
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.dof.focus_distance = (tgt - cam.location).length
    sc.render.filepath = f"{out}_{f:04d}.png"; bpy.ops.render.render(write_still=True)
print("done", nframes)
