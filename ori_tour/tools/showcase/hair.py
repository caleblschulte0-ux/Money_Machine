# imported by comp.py when HAIR=1: grow particle hair on the mammoth's coat (not tusks, eyes, trunk tip, feet soles)
import bpy, numpy as np, os
def grow(sc):
    body = next(o for o in sc.objects if o.type == "MESH" and any(m.type == "ARMATURE" for m in o.modifiers))
    me = body.data; nv = len(me.vertices)
    mat = body.active_material
    tex = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image)
    tw, th = tex.size; px = np.empty(tw*th*4, np.float32); tex.pixels.foreach_get(px); px = px.reshape(th, tw, 4)
    lum = px[..., :3] @ np.array([0.299, 0.587, 0.114], np.float32)
    uv = np.empty(len(me.loops)*2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2) % 1
    lv = np.empty(len(me.loops), np.int64); me.loops.foreach_get("vertex_index", lv)
    l = lum[(uv[:,1]*(th-1)).astype(int), (uv[:,0]*(tw-1)).astype(int)]
    vl = np.bincount(lv, l, nv) / np.maximum(np.bincount(lv, None, nv), 1)
    co = np.array([v.co for v in me.vertices])
    # density: hairy where texture is mid-dark (coat), none on tusks (bright) / eyes (very dark); thin on lower legs and trunk
    dens = ((vl > 0.03) & (vl < 0.35)).astype(np.float32)
    zr = (co[:, 2] - co[:, 2].min()) / np.ptp(co[:, 2])
    dens *= np.clip((zr - 0.16) / 0.12, 0.0, 1)
    face = (co[:, 0] < -0.42) & (co[:, 2] < 0.84)  # front of the head and the trunk: short, sparse
    dens *= np.where(face, 0.25, 1.0)
    for g in ("trunk_1", "trunk_2", "trunk_3", "trunk_4", "trunk_5"):
        if g in body.vertex_groups:
            gi = body.vertex_groups[g].index
            for v in me.vertices:
                for x in v.groups:
                    if x.group == gi and x.weight > 0.3: dens[v.index] *= 0.15
    vg = body.vertex_groups.new(name="hair_density")
    for i in np.nonzero(dens > 0.01)[0]: vg.add([int(i)], float(dens[i]), "REPLACE")
    lenvg = body.vertex_groups.new(name="hair_len")
    ln = np.clip(0.45 + 0.35 * (zr > 0.6) * (zr - 0.6) / 0.4 + 0.55 * np.clip((0.5 - zr) / 0.15, 0, 1) * (zr > 0.3), 0, 1) * np.where(face, 0.35, 1.0)  # longer shaggy skirt and hump
    for i in range(nv): lenvg.add([i], float(ln[i]), "REPLACE")
    ps_mod = body.modifiers.new("hair", "PARTICLE_SYSTEM")
    ps = body.particle_systems[-1]; s = ps.settings
    s.type = "HAIR"; s.count = int(os.environ.get("HAIRN", "60000")); s.hair_length = float(os.environ.get("HAIRL", "0.045"))
    s.use_advanced_hair = True; s.child_type = "INTERPOLATED"; s.rendered_child_count = int(os.environ.get("HAIRC", "8"))
    s.child_length = 1.0; s.clump_factor = 0.35; s.roughness_1 = 0.004; s.roughness_endpoint = 0.01; s.roughness_2 = 0.003
    s.kink = "NO"; s.child_radius = 0.006
    s.display_step = 3; s.render_step = 3; s.hair_step = 5
    s.root_radius = 0.0012; s.tip_radius = 0.0001; s.radius_scale = 1.0
    s.use_close_tip = True
    ps.vertex_group_density = "hair_density"; ps.vertex_group_length = "hair_len"
    s.effector_weights.gravity = 0
    s.use_rotations = True
    # strands droop: physics brownian 0; bend via normal + gravity-like "hair_grow" handled by a little negative z velocity
    L = s.hair_length; s.normal_factor = L; s.object_align_factor[2] = -0.9 * L; s.factor_random = 0.12 * L
    hm = bpy.data.materials.new("mammoth_hair"); hm.use_nodes = True
    nt = hm.node_tree; nt.nodes.clear()
    hb = nt.nodes.new("ShaderNodeBsdfHairPrincipled"); out = nt.nodes.new("ShaderNodeOutputMaterial")
    try: hb.parametrization = "MELANIN"
    except Exception: pass
    hb.inputs["Melanin"].default_value = float(os.environ.get("MEL", "0.72"))
    hb.inputs["Melanin Redness"].default_value = float(os.environ.get("RED", "0.6"))
    hb.inputs["Roughness"].default_value = 0.45
    if "Random Color" in hb.inputs: hb.inputs["Random Color"].default_value = 0.3
    nt.links.new(hb.outputs[0], out.inputs[0])
    me.materials.append(hm); s.material = len(me.materials)
    # darken the hide under the coat so gaps read as dense fur
    b = mat.node_tree.nodes.get("Principled BSDF")
    tn = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    mix = mat.node_tree.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1.0; mix.inputs[7].default_value = (0.42, 0.33, 0.27, 1)
    mat.node_tree.links.new(tn.outputs["Color"], mix.inputs[6]); mat.node_tree.links.new(mix.outputs[2], b.inputs["Base Color"])
    print("hair on", int((dens > 0.01).sum()), "vertices")
