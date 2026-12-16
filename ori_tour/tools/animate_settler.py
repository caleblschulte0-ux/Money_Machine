"""Give the settler a longer, less mechanical idle, and colours AR glasses can draw (Blender, headless).

Quaternius's idle is a 4 s loop, so a visitor who watches for a minute sees the
same breath fifteen times. This keeps it underneath and layers over it, across a
8.3 s loop (two of the artist's cycles; three overran the iPhone file budget): a look toward the visitor's right,
a hold, a look back across to the left, the chest following the head a little,
and a slower, deeper breath.

Colour: the published palette paints the face and hands near-black (30,30,30),
shared with the boots. See-through glasses add light and cannot draw black, so
the face vanished there. The face and hands get their own palette cell in a
medium skin tone; the boots become a dark leather brown. The artist's other
colours are kept.

    blender -b --factory-startup --python tools/animate_settler.py -- <in.glb> <out.glb>

in.glb must be plain glTF (tools/glb_plain.mjs); out.glb is packed by tools/glb_pack.mjs.
"""

import math
import sys

import bpy
import numpy as np
from mathutils import Quaternion, Vector

src, dst = sys.argv[sys.argv.index("--") + 1 :][:2]
SKIN = (156, 106, 78)
BOOTS = (84, 62, 48)
CHARCOAL_COL = 0  # the palette's first 4-px column block

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
scene = bpy.context.scene
for o in [o for o in scene.objects if o.name.startswith("Icosphere")]:
    bpy.data.objects.remove(o, do_unlink=True)
arm = next(o for o in scene.objects if o.type == "ARMATURE")
body = next(o for o in scene.objects if o.type == "MESH" and o.parent == arm)

# ------------------------------------------------------------------ colours
img = next(n.image for n in body.active_material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image)
w, h = img.size
px = np.array(img.pixels[:], np.float32).reshape(h, w, 4)
cell = slice(CHARCOAL_COL * 4, CHARCOAL_COL * 4 + 4)
assert np.allclose(px[:, cell, :3] * 255, 30, atol=2), "palette changed: the charcoal cell is not where expected"


def srgb(c):
    return np.array(c, np.float32) / 255


px[: h // 2, cell, :3] = srgb(BOOTS)  # bottom rows (v < 0.5): boots
px[h // 2 :, cell, :3] = srgb(SKIN)  # top rows (v >= 0.5): face and hands
img.pixels.foreach_set(px.ravel())
img.pack()

me = body.data
uv = np.empty(len(me.loops) * 2, np.float32)
me.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
lv = np.empty(len(me.loops), np.int64)
me.loops.foreach_get("vertex_index", lv)
z = np.array([(body.matrix_world @ v.co).z for v in me.vertices], np.float32)[lv]
charcoal = (uv[:, 0] * w).astype(int) // 4 == CHARCOAL_COL
skin = charcoal & (z > 1.1)  # the boots stop at the shin; above is face, ears and hands
uv[charcoal, 0] = (CHARCOAL_COL * 4 + 2) / w
uv[charcoal, 1] = np.where(skin[charcoal], 0.75, 0.25)
me.uv_layers.active.data.foreach_set("uv", uv.ravel())
print("settler: skin loops", int(skin.sum()), "boot loops", int((charcoal & ~skin).sum()))

# ------------------------------------------------------------------ the idle
src_act = next(a for a in bpy.data.actions if a.name.startswith("Idle"))
n0, n1 = (int(x) for x in src_act.frame_range)
CYCLE = n1 - n0
LOOP = CYCLE * 2
bones = arm.pose.bones
rest = {b.name: (arm.matrix_world @ b.matrix_local).to_quaternion() for b in arm.data.bones}


def world_rot(name, axis_angles):
    q = Quaternion()
    for axis, deg in axis_angles:
        q = Quaternion(Vector(axis), math.radians(deg)) @ q
    r = rest[name]
    return r.inverted() @ q @ r


def ease_bump(f, a, b, c, d):
    """0 before a, eased up to 1 by b, held to c, eased down to 0 by d."""
    if f <= a or f >= d:
        return 0.0
    if f < b:
        t = (f - a) / (b - a)
    elif f <= c:
        return 1.0
    else:
        t = (d - f) / (d - c)
    return t * t * (3 - 2 * t)


L = LOOP / 300  # timings below are written for a 300-frame loop


def look(f):
    """(yaw, pitch) of the gaze, degrees: right and a little down, hold, then left."""
    right = ease_bump(f, 40 * L, 70 * L, 115 * L, 145 * L)
    left = ease_bump(f, 175 * L, 210 * L, 245 * L, 280 * L)
    return -20 * right + 14 * left, 4 * right - 2 * left


arm.animation_data.action = src_act
pose = {}
for f in range(LOOP + 1):
    scene.frame_set(n0 + f % CYCLE)
    pose[f] = {pb.name: (pb.rotation_quaternion.copy(), pb.location.copy(), pb.scale.copy()) for pb in bones}

src_act.name = "Idle_artist"  # the new clip takes the name the app plays
act = bpy.data.actions.new("Idle")
for t_ in list(arm.animation_data.nla_tracks):
    arm.animation_data.nla_tracks.remove(t_)
arm.animation_data.action = act
for f in range(LOOP + 1):
    yaw, pitch = look(f)
    breath = math.sin(2 * math.pi * f / (LOOP / 2))  # two slow breaths a loop
    layer = {
        "Head": world_rot("Head", [((0, 0, 1), yaw * 0.55), ((1, 0, 0), pitch)]),
        "Neck": world_rot("Neck", [((0, 0, 1), yaw * 0.30)]),
        "Torso": world_rot("Torso", [((0, 0, 1), yaw * 0.15), ((1, 0, 0), -0.8 * breath)]),
    }
    for pb in bones:
        q, loc, sc = pose[f][pb.name]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = q @ layer[pb.name] if pb.name in layer else q
        pb.location = loc
        pb.scale = sc
        if pb.name == "Torso":
            k = 1 + 0.012 * (0.5 + 0.5 * breath)
            pb.scale = Vector((sc.x * k, sc.y, sc.z * k))
        for prop in ("rotation_quaternion", "location", "scale"):
            pb.keyframe_insert(prop, frame=f, group=pb.name)
act.use_fake_user = True
scene.frame_start, scene.frame_end = 0, LOOP

# the old idle is replaced; the artist's other clips stay
bpy.data.actions.remove(src_act)
print(f"settler: Idle {LOOP} frames ({CYCLE}-frame artist cycle x 2)")

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format="GLB",
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_image_format="AUTO",
    export_yup=True,
    export_skins=True,
    export_def_bones=False,
)
print("wrote", dst)
