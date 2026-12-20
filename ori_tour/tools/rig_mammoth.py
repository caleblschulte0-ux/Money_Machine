"""Give the woolly mammoth a living idle and a walk (Blender, run headless).

The published rig (Prehistoric Animal Museum) has eight bones: root, head, four
single-bone legs and a two-bone tail, and its idle only sways the head and the
tail. A mammoth at a tour stop is looked at for minutes, so this adds:

* a five-bone trunk, weighted from the mesh itself (the trunk's centre line is
  found from the vertices, tusks and eyes left out), so the trunk sways, curls
  and swings with the gait instead of hanging like a post;
* a chest bone, so the ribcage breathes;
* a weight shift: the body rolls and slides a little over planted feet (each
  leg is re-aimed every frame at its foot's rest position, so no foot slides).

It writes two clips. "Idle" (12 s, loops seamlessly: every motion's period
divides the clip) is what the page and Quick Look play. "Walk" is an in-place
lateral-sequence elephant walk (2 s per stride, legs left hind, left fore,
right hind, right fore), for a figure that moves between spots.

    blender -b --factory-startup --python tools/rig_mammoth.py -- <in.glb> <out.glb>

in.glb must be plain glTF (tools/glb_plain.mjs); out.glb is plain glTF too,
packed for the web by tools/glb_pack.mjs.
"""

import math
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

src, dst = sys.argv[sys.argv.index("--") + 1 :][:2]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
scene = bpy.context.scene
for o in [o for o in scene.objects if o.name.startswith("Icosphere")]:
    bpy.data.objects.remove(o, do_unlink=True)
arm = next(o for o in scene.objects if o.type == "ARMATURE")
body = next(o for o in scene.objects if o.type == "MESH" and o.parent == arm)
me = body.data
FPS = 24
scene.render.fps = FPS

# ---------------------------------------------------------------- mesh facts
nv = len(me.vertices)
co = np.empty(nv * 3, np.float32)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
co = np.array([body.matrix_world @ Vector(c) for c in co], np.float32)


def group_weights(name):
    g = body.vertex_groups[name].index
    w = np.zeros(nv, np.float32)
    for v in me.vertices:
        for x in v.groups:
            if x.group == g:
                w[v.index] = x.weight
    return w


w_head = group_weights("head")
w_root = group_weights("root")

# tusks and eyes are their own mesh pieces, far brighter / darker than the hide
mat = body.active_material
tex = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image)
tw, th = tex.size
px = np.empty(tw * th * 4, np.float32)
tex.pixels.foreach_get(px)
px = px.reshape(th, tw, 4)
lin = np.where(px[..., :3] <= 0.04045, px[..., :3] / 12.92, ((px[..., :3] + 0.055) / 1.055) ** 2.4)
lum = lin @ np.array([0.299, 0.587, 0.114], np.float32)
uv = np.empty(len(me.loops) * 2, np.float32)
me.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2) % 1.0
lv = np.empty(len(me.loops), np.int64)
me.loops.foreach_get("vertex_index", lv)
l_lum = lum[(uv[:, 1] * (th - 1)).astype(int), (uv[:, 0] * (tw - 1)).astype(int)]
v_lum = np.bincount(lv, l_lum, nv) / np.maximum(np.bincount(lv, None, nv), 1)
parent = np.arange(nv)


def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i


for poly in me.polygons:
    vs = poly.vertices
    r0 = find(vs[0])
    for v in vs[1:]:
        r = find(v)
        if r != r0:
            parent[r] = r0
piece = np.array([find(i) for i in range(nv)])
piece_lum = (np.bincount(piece, v_lum, nv) / np.maximum(np.bincount(piece, None, nv), 1))[piece]
bare = (piece_lum > 0.15) | (piece_lum < 0.026)

# ------------------------------------------------------------ the trunk's line
# a first guess from the side view (model units: head toward -x, up +z), refined
# to the centroids of the trunk's own vertices
cy = float((arm.matrix_world @ arm.data.bones["head"].head_local).y)  # the body's centre plane
line = np.array(
    [(-0.48, cy, 0.72), (-0.63, cy, 0.59), (-0.72, cy, 0.41), (-0.74, cy, 0.24), (-0.72, cy, 0.13), (-0.62, cy, 0.10)],
    np.float32,
)


def project(pts, line):
    """Arc length (from line[0]) and distance of each point to a polyline."""
    seg = line[1:] - line[:-1]
    seg_len = np.linalg.norm(seg, axis=1)
    cum = np.concatenate([[0], np.cumsum(seg_len)])
    best_d = np.full(len(pts), 1e9, np.float32)
    best_s = np.zeros(len(pts), np.float32)
    for i in range(len(seg)):
        t = np.clip(((pts - line[i]) @ seg[i]) / (seg_len[i] ** 2), -0.5 if i == 0 else 0, 1)
        q = line[i] + t[:, None] * seg[i]
        d = np.linalg.norm(pts - q, axis=1)
        better = d < best_d
        best_d[better] = d[better]
        best_s[better] = (cum[i] + t * seg_len[i])[better]
    return best_s, best_d, cum[-1]


cand = (w_head > 0.5) & ~bare & (co[:, 0] < -0.38) & (co[:, 2] < 0.78)
for _ in range(3):
    s, d, total = project(co, line)
    near = cand & (d < 0.12)
    # re-sample the line from the centroids of slices along it
    k = len(line)
    new = []
    for i in range(k):
        lo, hi = total * (i - 0.5) / (k - 1), total * (i + 0.5) / (k - 1)
        m = near & (s >= lo) & (s < hi)
        new.append(co[m].mean(0) if m.sum() > 20 else line[i])
    line = np.array(new, np.float32)
    line[:, 1] = cy
s, d, total = project(co, line)
print("trunk line", np.round(line, 3).tolist(), "length", round(float(total), 3))

# trunk radius, thick at the face and thin at the tip
u = np.clip(s / total, 0, 1)
r_max = 0.16 - 0.09 * u
inside = cand & (d < r_max)
# blend in from the face: the first 12% of the trunk shares weight with the head
mask = np.where(inside, np.clip((s / total + 0.02) / 0.14, 0, 1), 0.0)
mask = mask * mask * (3 - 2 * mask)

# --------------------------------------------------------------- new bones
N_TRUNK = 5
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
inv = arm.matrix_world.inverted()
cum = np.concatenate([[0], np.cumsum(np.linalg.norm(line[1:] - line[:-1], axis=1))])


def along(t):
    """Point at fraction t of the trunk line."""
    a = t * cum[-1]
    i = min(int(np.searchsorted(cum, a, side="right")) - 1, len(line) - 2)
    f = (a - cum[i]) / (cum[i + 1] - cum[i])
    return Vector(line[i] + f * (line[i + 1] - line[i]))


prev = eb["head"]
for i in range(N_TRUNK):
    b = eb.new(f"trunk_{i + 1}")
    b.head = inv @ along(i / N_TRUNK)
    b.tail = inv @ along((i + 1) / N_TRUNK)
    b.roll = 0
    b.parent = prev
    b.use_connect = i > 0
    prev = b
chest = eb.new("chest")
chest.head = inv @ Vector((0.12, cy, 0.66))
chest.tail = inv @ Vector((-0.18, cy, 0.66))
chest.parent = eb["root"]
bpy.ops.object.mode_set(mode="OBJECT")

# ------------------------------------------------------------- new weights
# all weights as one matrix: the model's own (head, tail), the trunk and chest
# made here, and the legs remade, because the published idle never moved a leg
# and its leg weights carry lumps of the body with them
names = [g.name for g in body.vertex_groups]
W = np.zeros((nv, len(names) + N_TRUNK + 1), np.float32)
for v in me.vertices:
    for x in v.groups:
        W[v.index, x.group] = x.weight
names += [f"trunk_{i + 1}" for i in range(N_TRUNK)] + ["chest"]
col = {n: i for i, n in enumerate(names)}

# trunk: out of the head's share
uu = np.clip(s / total, 0, 1) * N_TRUNK - 0.5  # 0 at the middle of trunk_1
for i in range(N_TRUNK):
    wi = np.clip(1 - np.abs(uu - i), 0, 1)
    if i == 0:
        wi = np.where(uu < 0, 1, wi)
    if i == N_TRUNK - 1:
        wi = np.where(uu > N_TRUNK - 1, 1, wi)
    W[:, col[f"trunk_{i + 1}"]] = mask * wi * W[:, col["head"]]
W[:, col["head"]] *= 1 - mask

# legs: the body below the belly, around each leg's column, swings with its leg;
# full weight below z_full, fading to the body by z_top (model units, 1.28 m tall)
leg_names = ["leg_front_left", "leg_front_right", "leg_rear_left", "leg_rear_right"]
body_share = sum(W[:, col[n]] for n in ["root", *leg_names])  # what is neither head nor tail
for n in leg_names:
    W[:, col[n]] = 0
axes = {n: np.array((arm.matrix_world @ arm.data.bones[n].head_local)[:2], np.float32) for n in leg_names}
dist = np.stack([np.linalg.norm(co[:, :2] - axes[n], axis=1) for n in leg_names], 1)
nearest = dist.argmin(1)
front = np.array([n.startswith("leg_front") for n in leg_names])[nearest]
z_full = np.where(front, 0.36, 0.38)
z_top = np.where(front, 0.56, 0.56)
t = np.clip((z_top - co[:, 2]) / (z_top - z_full), 0, 1)
t = t * t * (3 - 2 * t)
near = np.clip((0.22 - dist.min(1)) / 0.06, 0, 1)
wl = t * near * body_share
for j, n in enumerate(leg_names):
    W[:, col[n]] = np.where(nearest == j, wl, 0)
W[:, col["root"]] = body_share - wl

# the ribcage: an ellipsoid around the barrel of the body, out of the root's share
e = np.sqrt(((co[:, 0] - 0.12) / 0.6) ** 2 + ((co[:, 1] - cy) / 0.36) ** 2 + ((co[:, 2] - 0.70) / 0.34) ** 2)
wc = np.clip((1.05 - e) / 0.6, 0, 1)
wc = wc * wc * (3 - 2 * wc) * W[:, col["root"]]
W[:, col["chest"]] = wc
W[:, col["root"]] -= wc

# vertices that share a position (UV seams) get the same weights, or the skin tears there
key = np.round(co / 1e-4).astype(np.int64)
_, inv_k = np.unique(key, axis=0, return_inverse=True)
inv_k = inv_k.ravel()
sums = np.zeros((inv_k.max() + 1, W.shape[1]), np.float32)
np.add.at(sums, inv_k, W)
W = sums[inv_k] / np.maximum(np.bincount(inv_k)[inv_k][:, None], 1)
# four influences, as glTF carries
order = np.argsort(-W, 1)
W[np.arange(nv)[:, None], order[:, 4:]] = 0
W /= np.maximum(W.sum(1, keepdims=True), 1e-6)

for n in names:
    if n not in body.vertex_groups:
        body.vertex_groups.new(name=n)
body.vertex_groups.active_index = 0
for n in names:
    vg = body.vertex_groups[n]
    vg.remove(list(range(nv)))
    w = W[:, col[n]]
    for v in np.nonzero(w > 1e-4)[0]:
        vg.add([int(v)], float(w[v]), "REPLACE")
print("trunk vertices", int((mask > 0.01).sum()), "chest vertices", int((wc > 0.01).sum()), "leg vertices", int((wl > 0.01).sum()))

# --------------------------------------------------------------- animation
# rotations are given about world axes (x: tail to head reversed, y: left/right,
# z: up) and turned into each bone's own frame
bones = arm.pose.bones
rest = {b.name: (arm.matrix_world @ b.matrix_local).to_quaternion() for b in arm.data.bones}


def local_rot(name, axis_angles):
    q = Quaternion()
    for axis, deg in axis_angles:
        q = Quaternion(Vector(axis), math.radians(deg)) @ q
    r = rest[name]
    return r.inverted() @ q @ r


def local_vec(name, v):
    return rest[name].inverted() @ Vector(v)


def wave(f, period, phase=0.0):
    return math.sin(2 * math.pi * (f / period + phase))


def bump(f, start, length):
    """0 outside [start, start+length], a smooth 0-1-0 hump inside."""
    t = (f - start) / length
    return 0.0 if t <= 0 or t >= 1 else 0.5 - 0.5 * math.cos(2 * math.pi * t)


legs_rest = {n: (arm.matrix_world @ arm.data.bones[n].head_local, arm.matrix_world @ arm.data.bones[n].tail_local) for n in leg_names}
root_head = arm.matrix_world @ arm.data.bones["root"].head_local


def plant_legs(root_q, root_t, lifts=None):
    """Aim each leg back at its foot's rest spot after the body moved by root_q, root_t.
    lifts: {leg: (forward swing degrees, lift 0-1)} for legs in the air during the walk."""
    out = {}
    for n, (h, t) in legs_rest.items():
        h2 = root_q @ (h - root_head) + root_head + root_t
        d_rest = root_q @ (t - h).normalized()
        target = t
        if lifts and n in lifts:
            swing, lift = lifts[n]
            ang = math.radians(swing)
            target = h + Quaternion(Vector((0, 1, 0)), ang) @ (t - h)
        d_new = (target - h2).normalized()
        delta = d_rest.rotation_difference(d_new)
        world = delta @ root_q
        # pose rotation is relative to the parent (root), which already turned by root_q
        r = rest[n]
        q_local = r.inverted() @ root_q.inverted() @ world @ r
        scale = 1.0
        if lifts and n in lifts:
            scale = 1.0 - 0.09 * lifts[n][1]
        out[n] = (q_local, scale)
    return out


def new_action(name, frames, pose_at):
    act = bpy.data.actions.new(name)
    arm.animation_data_create()
    arm.animation_data.action = act
    for f in range(frames + 1):
        for pb in bones:
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = Quaternion()
            pb.location = Vector()
            pb.scale = Vector((1, 1, 1))
        pose_at(f)
        for pb in bones:
            pb.keyframe_insert("rotation_quaternion", frame=f, group=pb.name)
            pb.keyframe_insert("location", frame=f, group=pb.name)
            pb.keyframe_insert("scale", frame=f, group=pb.name)
    act.use_fake_user = True
    return act


IDLE = 12 * FPS  # 288 frames


def idle(f):
    breath = wave(f, IDLE / 2)  # a breath every 6 s
    # body: weight shift side to side over 12 s, a lift with each breath
    roll = 1.1 * wave(f, IDLE)
    root_q = Quaternion(Vector((1, 0, 0)), math.radians(roll))
    root_t = Vector((0, 0.010 * wave(f, IDLE), 0.0035 * breath))
    bones["root"].rotation_quaternion = local_rot("root", [((1, 0, 0), roll)])
    bones["root"].location = local_vec("root", root_t)
    for n, (q, sc) in plant_legs(root_q, root_t).items():
        bones[n].rotation_quaternion = q
    # ribcage swells across and up (bone y runs along the body)
    k = 1 + 0.028 * (0.5 + 0.5 * breath)
    bones["chest"].scale = Vector((k, 1 + 0.01 * (0.5 + 0.5 * breath), k))
    # head: a slow look to one side and back, a small nod with the breath
    look = 5.0 * wave(f, IDLE, 0.15) + 1.5 * bump(f, 40, 70)
    nod = 1.6 * wave(f, IDLE / 2, 0.25) - 3.0 * bump(f, 150, 90)
    bones["head"].rotation_quaternion = local_rot("head", [((0, 0, 1), look), ((0, 1, 0), nod)])
    # trunk: a travelling side-to-side sway, and once per loop a curl in and up
    curl = bump(f, 140, 110)
    for i in range(N_TRUNK):
        n = f"trunk_{i + 1}"
        sway = (2.2 + 1.3 * i) * wave(f, IDLE / 2, -0.07 * i)
        bend = (5, 3, -4, -9, -14)[i] * curl + (2.0 if i == 0 else 0.6) * wave(f, IDLE / 3, -0.05 * i)
        bones[n].rotation_quaternion = local_rot(n, [((1, 0, 0), sway), ((0, 1, 0), bend)])
    # tail: a swish every 3 s with a lagging tip, plus a flick
    sw = 11 * wave(f, IDLE / 4) + 6 * bump(f, 200, 24)
    bones["tail_1"].rotation_quaternion = local_rot("tail_1", [((1, 0, 0), sw)])
    bones["tail_2"].rotation_quaternion = local_rot("tail_2", [((1, 0, 0), 14 * wave(f, IDLE / 4, -0.12))])


WALK = 2 * FPS  # 48 frames a stride
DUTY = 0.62  # share of the stride a foot is on the ground
PHASE = {"leg_rear_left": 0.0, "leg_front_left": 0.25, "leg_rear_right": 0.5, "leg_front_right": 0.75}
SWING = {"leg_front_left": 15.0, "leg_front_right": 15.0, "leg_rear_left": 12.0, "leg_rear_right": 12.0}


def walk(f):
    t = f / WALK
    lifts = {}
    for n, ph in PHASE.items():
        p = (t - ph) % 1.0
        amp = SWING[n]
        if p < DUTY:  # on the ground, sweeping back
            a = amp * (1 - 2 * p / DUTY)
            lift = 0.0
        else:  # in the air, swinging forward
            q = (p - DUTY) / (1 - DUTY)
            a = -amp + 2 * amp * (0.5 - 0.5 * math.cos(math.pi * q))
            lift = math.sin(math.pi * q)
        lifts[n] = (a, lift)
    # body: two dips a stride, a roll toward the leg on the ground, a slight yaw
    bob = -0.010 * (0.5 + 0.5 * math.cos(4 * math.pi * t))
    roll = 1.6 * math.sin(2 * math.pi * t)
    yaw = 1.2 * math.sin(2 * math.pi * t + 0.6)
    root_q = Quaternion(Vector((0, 0, 1)), math.radians(yaw)) @ Quaternion(Vector((1, 0, 0)), math.radians(roll))
    root_t = Vector((0, 0.006 * math.sin(2 * math.pi * t), bob))
    bones["root"].rotation_quaternion = local_rot("root", [((1, 0, 0), roll), ((0, 0, 1), yaw)])
    bones["root"].location = local_vec("root", root_t)
    # legs on the ground stay where they are; legs in the air follow their swing
    for n, (q, sc) in plant_legs(root_q, root_t, lifts).items():
        bones[n].rotation_quaternion = q
        bones[n].scale = Vector((1, sc, 1))
    bones["head"].rotation_quaternion = local_rot(
        "head", [((0, 1, 0), 2.2 * math.cos(4 * math.pi * t)), ((0, 0, 1), -2.0 * math.sin(2 * math.pi * t))]
    )
    for i in range(N_TRUNK):
        n = f"trunk_{i + 1}"
        sway = (2.5 + 2.2 * i) * math.sin(2 * math.pi * (t - 0.08 * i))
        swing = (1.5 + 2.5 * i) * math.cos(4 * math.pi * (t - 0.06 * i))
        bones[n].rotation_quaternion = local_rot(n, [((1, 0, 0), sway), ((0, 1, 0), swing)])
    bones["chest"].scale = Vector((1 + 0.012 * math.sin(4 * math.pi * t), 1, 1 + 0.012 * math.sin(4 * math.pi * t)))
    bones["tail_1"].rotation_quaternion = local_rot("tail_1", [((1, 0, 0), 9 * math.sin(2 * math.pi * (t - 0.1)))])
    bones["tail_2"].rotation_quaternion = local_rot("tail_2", [((1, 0, 0), 13 * math.sin(2 * math.pi * (t - 0.25)))])


old = bpy.data.actions.get("Idle")
if old:
    old.name = "Idle_original"
    old.use_fake_user = False
walk_act = new_action("Walk", WALK, walk)
idle_act = new_action("Idle", IDLE, idle)
if old:
    bpy.data.actions.remove(old)

# the exporter writes every action the armature can play, each over its own range
arm.animation_data.action = idle_act
scene.frame_start, scene.frame_end = 0, IDLE

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format="GLB",
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_image_format="AUTO",
    export_yup=True,
    export_apply=False,
    export_skins=True,
    export_def_bones=False,
)
print("wrote", dst)
