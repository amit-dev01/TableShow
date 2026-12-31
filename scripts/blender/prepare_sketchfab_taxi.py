# Blender 5.3 headless pipeline:
#   Converts, cleans, straightens, decimates, normalizes, and equips the downloaded
#   CC-BY-4.0 Hindustan Motors Ambassador Yellow Taxi GLB into:
#     client/public/models/drift/drift-car.glb
#
# Coordinate convention:
#   Blender Z-up:  X = width (+X = driver-left, -X = driver-right),
#                  Y = length (-Y = front, +Y = rear), Z = height (+Z = up)
#   glTF Y-up:     X = width, Y = height, Z = -Y_blender (+Z = front, -Z = rear)
#
# Usage:
#   "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/blender/prepare_sketchfab_taxi.py
# Optional proof renders:
#   $env:TAXI_PROOF_DIR = "C:\path\to\proofs"; & "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/blender/prepare_sketchfab_taxi.py

import math
import os
import tempfile
import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DEFAULT_SRC = r"C:\Users\AMIT\Downloads\hindustani_motors_ambassador_yellow_taxi_model.glb"
SRC_PATH = os.environ.get("TAXI_SRC_GLB", DEFAULT_SRC)
OUT_GLB = os.path.join(REPO_ROOT, "client", "public", "models", "drift", "drift-car.glb")
TEX_DIR = os.path.join(REPO_ROOT, "client", "public", "textures", "drift")
TAXI_SIGN_TEX = os.path.join(TEX_DIR, "taxi_sign.png")
PLATE_TEX = os.path.join(TEX_DIR, "plate_kolkata.png")
PROOF_DIR = os.environ.get("TAXI_PROOF_DIR", "")
SCRATCH_DIR = os.environ.get("TAXI_SCRATCH_DIR", os.path.join(tempfile.gettempdir(), "amb_taxi_prep"))

TARGET_LENGTH = 4.40
TARGET_BODY_TRIS = 31000
MAX_TEX_DIM = 1024
JPEG_QUALITY = 88

JUNK_PREFIXES = (
    "pPlane1",
    "pCube1",
    "pCube3",
    "directionalLight1",
    "Object_25",
    "Object_26",
)


def to_gltf(v):
    """Blender Z-up (-Y front) -> glTF/Three.js Y-up (+Z front)."""
    return (round(float(v[0]), 4), round(float(v[2]), 4), round(float(-v[1]), 4))


def obj_world_verts(obj):
    mw = obj.matrix_world
    return np.array([(mw @ v.co)[:] for v in obj.data.vertices], dtype=np.float64)


def obj_world_bounds(objs):
    pts = np.vstack([obj_world_verts(o) for o in objs])
    return pts.min(axis=0), pts.max(axis=0), pts


def count_islands(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    visited = set()
    sizes = []
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        visited.add(v.index)
        cnt = 0
        while stack:
            cur = stack.pop()
            cnt += 1
            for e in cur.link_edges:
                nb = e.other_vert(cur)
                if nb.index not in visited:
                    visited.add(nb.index)
                    stack.append(nb)
        sizes.append(cnt)
    bm.free()
    sizes.sort(reverse=True)
    return len(sizes), sizes[:12]


def total_tris(objs):
    t = 0
    for o in objs:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            t += len(o.data.loop_triangles)
    return t


def reset_and_import():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_PATH)


def strip_junk_and_flatten():
    # Remove junk meshes, lights, cameras, and helper empties
    to_remove = []
    for obj in list(bpy.data.objects):
        if obj.name.startswith(JUNK_PREFIXES) or obj.type in ("LIGHT", "CAMERA"):
            to_remove.append(obj)
        elif obj.type == "MESH" and "aiStandardSurface2" in obj.name:
            # 1-triangle stray floating fleck (1mm x 5mm)
            to_remove.append(obj)

    for obj in to_remove:
        bpy.data.objects.remove(obj, do_unlink=True)

    # Bake world transforms into mesh objects and clear parents
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    for obj in mesh_objs:
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = mw
        obj.data = obj.data.copy()

    # Delete all remaining empty wrappers
    for obj in list(bpy.data.objects):
        if obj.type == "EMPTY":
            bpy.data.objects.remove(obj, do_unlink=True)

    # Apply transforms cleanly
    bpy.ops.object.select_all(action="DESELECT")
    for obj in mesh_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Purge unused lambert materials / pPlane1 image
    for mat_name in ("lambert1", "lambert2", "aiStandardSurface2"):
        m = bpy.data.materials.get(mat_name)
        if m and m.users == 0:
            bpy.data.materials.remove(m)
    img3 = bpy.data.images.get("Image_3")
    if img3 and img3.users == 0:
        bpy.data.images.remove(img3)

    return [o for o in bpy.data.objects if o.type == "MESH"]


def estimate_source_yaw_deg():
    """Estimate CCW yaw (deg) of the car's front (+X-ish) axis in the raw source."""
    tl_l = bpy.data.objects.get("node_c6d54d6c1_TAXI_model_1:aiStandardSurface5_0")
    tl_r = bpy.data.objects.get("node_c6d54d6c1_TAXI_model_1:aiStandardSurface6_0")
    fg = bpy.data.objects.get("node_c6d54d6c1_aiStandardSurface1_0")
    angles = []
    if tl_l and tl_r:
        cl = obj_world_verts(tl_l).mean(axis=0)
        cr = obj_world_verts(tl_r).mean(axis=0)
        v = cl - cr  # points left
        yaw_tl = math.degrees(math.atan2(-v[0], v[1]))
        angles.append(("taillight_normal", yaw_tl))
        tl_mid = (cl + cr) * 0.5
        if fg:
            fg_pts = obj_world_verts(fg)
            fg_mid = fg_pts.mean(axis=0)
            fwd = fg_mid[:2] - tl_mid[:2]
            angles.append(("tl_mid_to_fg_mid", math.degrees(math.atan2(fwd[1], fwd[0]))))
    if fg:
        fg_pts = obj_world_verts(fg)
        yc = fg_pts[:, 1] - fg_pts[:, 1].mean()
        xc = fg_pts[:, 0] - fg_pts[:, 0].mean()
        slope = float(np.dot(yc, xc) / max(1e-8, np.dot(yc, yc)))
        angles.append(("front_line", math.degrees(math.atan(-slope))))
    print("[yaw] raw estimates:", [(k, round(v, 3)) for k, v in angles])
    yaw_deg = float(np.mean([v for _, v in angles])) if angles else 0.0
    print(f"[yaw] using yaw correction = {yaw_deg:.3f} deg (raw car faces +{yaw_deg:.2f} deg CCW of +X)")
    return yaw_deg


def join_and_optimize_body(mesh_objs):
    tripo_objs = [o for o in mesh_objs if "tripo" in o.name.lower()]
    print(f"[body] joining {len(tripo_objs)} Tripo chunks, tris_before={total_tris(tripo_objs)}")

    # Keep only the active primary UVMap on each chunk before join (UVMap.001 is blank, .002/.003 are clones)
    for o in tripo_objs:
        uvs = o.data.uv_layers
        keep_name = "UVMap" if "UVMap" in uvs else uvs[0].name
        for u in list(uvs):
            if u.name != keep_name:
                uvs.remove(u)
        uvs[0].name = "UVMap"
        uvs[0].active = True
        uvs[0].active_render = True

    bpy.ops.object.select_all(action="DESELECT")
    for o in tripo_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = tripo_objs[0]
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = "AmbassadorBody"
    body.data.name = "AmbassadorBodyMesh"

    # Weld split vertices along Tripo uint16 chunk / UV borders; UVs are stored per-loop so seams remain intact.
    bm = bmesh.new()
    bm.from_mesh(body.data)
    verts_before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(body.data)
    verts_after = len(bm.verts)
    bm.free()
    body.data.update()

    n_islands, top_islands = count_islands(body)
    body_tris_welded = total_tris([body])
    print(
        f"[body] welded merge_by_distance(0.0002): verts {verts_before} -> {verts_after}, "
        f"tris={body_tris_welded}, islands={n_islands}, top12={top_islands}"
    )

    # Decimate with UV seam preservation to keep baked textures sharp
    ratio = min(1.0, max(0.05, TARGET_BODY_TRIS / max(1, body_tris_welded)))
    mod = body.modifiers.new(name="DecimateBody", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if hasattr(mod, "delimit"):
        mod.delimit = {"UV"}
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier=mod.name)

    tris_after_dec = total_tris([body])
    print(f"[body] decimate (delimit=UV, ratio={ratio:.4f}): tris={tris_after_dec}")

    # If UV-seam locking kept us over 35,000 tris, do a gentle second pass without strict UV lock
    if tris_after_dec > 35000:
        ratio2 = TARGET_BODY_TRIS / tris_after_dec
        mod2 = body.modifiers.new(name="DecimateBody2", type="DECIMATE")
        mod2.decimate_type = "COLLAPSE"
        mod2.ratio = ratio2
        mod2.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod2.name)
        print(f"[body] second decimate pass (ratio={ratio2:.4f}): tris={total_tris([body])}")

    # Smooth shading
    body.data.polygons.foreach_set("use_smooth", [True] * len(body.data.polygons))
    body.data.update()

    # Check if wheels are separable islands or fused into main body shell
    n_islands2, top_islands2 = count_islands(body)
    print(f"[wheels] post-decimate islands={n_islands2}, top12={top_islands2}")
    print("[wheels] KEPT FUSED: Tripo mesh is a unified sculpted shell with UV-chunk fragments, not 4 detachable wheel islands.")

    return body


def normalize_transform(mesh_objs, yaw_deg):
    # Rotate so raw front (+yaw_deg CCW of +X) faces -Y in Blender (+Z forward in glTF/Three.js)
    rot_z = -math.radians(90.0 + yaw_deg)
    rot_mat = Matrix.Rotation(rot_z, 4, "Z")

    for o in mesh_objs:
        o.matrix_world = rot_mat @ o.matrix_world

    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Scale uniformly so Y length = TARGET_LENGTH (4.40 m)
    mn, mx, _ = obj_world_bounds(mesh_objs)
    raw_len = float(mx[1] - mn[1])
    scale = TARGET_LENGTH / raw_len
    scale_mat = Matrix.Scale(scale, 4)

    for o in mesh_objs:
        o.matrix_world = scale_mat @ o.matrix_world
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Center X/Y at 0.0 and seat min Z at 0.00
    mn, mx, _ = obj_world_bounds(mesh_objs)
    shift = Vector((-(mn[0] + mx[0]) * 0.5, -(mn[1] + mx[1]) * 0.5, -mn[2]))
    trans_mat = Matrix.Translation(shift)
    for o in mesh_objs:
        o.matrix_world = trans_mat @ o.matrix_world
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Fine-check left/right & front/rear tyre contact Z values
    body = bpy.data.objects["AmbassadorBody"]
    pts = obj_world_verts(body)
    quads = {
        "FL": pts[(pts[:, 0] > 0.2) & (pts[:, 1] < -0.5)],
        "FR": pts[(pts[:, 0] < -0.2) & (pts[:, 1] < -0.5)],
        "RL": pts[(pts[:, 0] > 0.2) & (pts[:, 1] > 0.5)],
        "RR": pts[(pts[:, 0] < -0.2) & (pts[:, 1] > 0.5)],
    }
    print("[contact] quadrant min Z:", {k: round(float(v[:, 2].min()), 4) for k, v in quads.items() if len(v)})

    mn, mx, _ = obj_world_bounds(mesh_objs)
    print(
        f"[bounds] Blender min={mn.round(4).tolist()} max={mx.round(4).tolist()} "
        f"size={(mx - mn).round(4).tolist()} (scale={scale:.4f}, rot_z={math.degrees(rot_z):.2f} deg)"
    )
    return mn, mx


def make_emissive_mat(name, base_color, emission_color, strength=5.0, roughness=0.14):
    mat = bpy.data.materials.new(name=name)
    if not getattr(mat, "use_nodes", True):
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission_color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def make_chrome_mat(name="CarChrome", color=(0.88, 0.90, 0.93), metallic=0.96, roughness=0.16):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def make_taillight_lens_mat():
    mat = bpy.data.materials.get("TaillightLens") or bpy.data.materials.new(name="TaillightLens")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.30, 0.008, 0.016, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.06
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = 0.48
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.24, 0.008, 0.014, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.25
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = True
    return mat


def make_textured_emissive_mat(name, img_path, emissive_strength=0.0, roughness=0.35):
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(img_path, check_existing=True)
    img.colorspace_settings.name = "sRGB"
    img.pack()
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.04
    if emissive_strength > 0.0 and "Emission Color" in bsdf.inputs:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def build_oriented_quad(name, center, right_dir, up_dir, width, height, mat, double_sided=False):
    """Creates a quad facing outward along normal = right_dir x up_dir, with upright non-mirrored [0..1] UVs."""
    r = right_dir.normalized() * (width * 0.5)
    u = up_dir.normalized() * (height * 0.5)
    v0 = center - r - u  # bottom-left
    v1 = center + r - u  # bottom-right
    v2 = center + r + u  # top-right
    v3 = center - r + u  # top-left

    bm = bmesh.new()
    verts = [bm.verts.new(v) for v in (v0, v1, v2, v3)]
    f = bm.faces.new(verts)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if double_sided:
        mat.use_backface_culling = False
    return obj


def raycast_body_surface(body, origin, direction):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    hit, loc, norm, _idx = body.ray_cast(origin, direction, depsgraph=depsgraph)
    return (hit, loc, norm)


def create_disc_lamp(name, center, outward_normal, radius_x, radius_z, depth, mat):
    """Creates a shallow slightly-domed oval lamp lens facing outward_normal."""
    bm = bmesh.new()
    segs = 20
    # Base ring + domed center ring
    ring_outer = []
    ring_inner = []
    n = outward_normal.normalized()
    up_ref = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0))
    right = up_ref.cross(n).normalized()
    up = n.cross(right).normalized()
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        p_out = center + right * (ca * radius_x) + up * (sa * radius_z)
        p_in = center + right * (ca * radius_x * 0.55) + up * (sa * radius_z * 0.55) + n * depth
        ring_outer.append(bm.verts.new(p_out))
        ring_inner.append(bm.verts.new(p_in))
    v_tip = bm.verts.new(center + n * (depth * 1.25))
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((ring_outer[i], ring_outer[ni], ring_inner[ni], ring_inner[i]))
        bm.faces.new((ring_inner[i], ring_inner[ni], v_tip))
    # Back cap so single-sided looks solid from slight angle
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def pill_ring_points(half_w, half_h, segs=32, corner_ratio=0.66):
    """Generates CCW 2D rounded-rect pill coordinates (u, v) matching classic Ambassador Mk. IV tail lamps."""
    r = min(half_w * corner_ratio, half_h * 0.46)
    cx = max(1e-4, half_w - r)
    cz = max(1e-4, half_h - r)
    pts = []
    per_corner = max(4, segs // 4)
    # 4 corner arcs starting top-right going CCW
    corners = (
        (cx, cz, 0.0, math.pi * 0.5),
        (-cx, cz, math.pi * 0.5, math.pi),
        (-cx, -cz, math.pi, math.pi * 1.5),
        (cx, -cz, math.pi * 1.5, math.tau),
    )
    for ox, oz, a0, a1 in corners:
        for i in range(per_corner):
            t = i / per_corner
            a = a0 + (a1 - a0) * t
            pts.append((ox + math.cos(a) * r, oz + math.sin(a) * r))
    return pts


def _add_ring_strip(bm, ring_a, ring_b, flip=False):
    n = len(ring_a)
    faces = []
    for i in range(n):
        ni = (i + 1) % n
        quad = (ring_a[i], ring_b[i], ring_b[ni], ring_a[ni]) if flip else (ring_a[i], ring_a[ni], ring_b[ni], ring_b[i])
        faces.append(bm.faces.new(quad))
    return faces


def _build_mesh_obj(name, bm, mat, smooth=True):
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def build_ambassador_taillight(side, center, outward_dir, half_w, half_h, depth, dark_chrome_mat, bulb_mat, lens_mat):
    """Builds a recessed 3-part classic Ambassador Mk. IV pill taillight: dark-chrome bezel + twin-dome ruby bulb + glossy translucent lens."""
    n = outward_dir.normalized()
    up_ref = Vector((0.0, 0.0, 1.0))
    right = up_ref.cross(n).normalized()
    up = n.cross(right).normalized()

    def pt(u, v, y_off):
        return center + right * u + up * v + n * y_off

    base_pts = pill_ring_points(half_w, half_h, segs=32, corner_ratio=0.68)

    # 1. Dark-chrome outer bezel & recessed pocket (shifted cleanly clear of fender curvature!)
    bm_h = bmesh.new()
    outer_back = [bm_h.verts.new(pt(u * 1.08, v * 1.05, -depth)) for u, v in base_pts]
    outer_mid = [bm_h.verts.new(pt(u * 1.02, v * 1.01, -0.016)) for u, v in base_pts]
    outer_lip = [bm_h.verts.new(pt(u * 0.99, v * 0.99, 0.016)) for u, v in base_pts]
    _add_ring_strip(bm_h, outer_back, outer_mid, flip=False)
    _add_ring_strip(bm_h, outer_mid, outer_lip, flip=False)

    # Front bezel face (separate verts so specular rim stays crisp & catches bevel glint!)
    face_out = [bm_h.verts.new(pt(u * 0.99, v * 0.99, 0.016)) for u, v in base_pts]
    face_bev = [bm_h.verts.new(pt(u * 0.87, v * 0.92, 0.020)) for u, v in base_pts]
    face_in = [bm_h.verts.new(pt(u * 0.80, v * 0.88, 0.014)) for u, v in base_pts]
    _add_ring_strip(bm_h, face_out, face_bev, flip=False)
    _add_ring_strip(bm_h, face_bev, face_in, flip=False)

    # Recessed inner wall & dark cavity floor (safe forward clearance past fender surface)
    wall_top = [bm_h.verts.new(pt(u * 0.80, v * 0.88, 0.014)) for u, v in base_pts]
    wall_bot = [bm_h.verts.new(pt(u * 0.77, v * 0.86, -0.008)) for u, v in base_pts]
    _add_ring_strip(bm_h, wall_top, wall_bot, flip=False)
    floor_cap = [bm_h.verts.new(pt(u * 0.77, v * 0.86, -0.008)) for u, v in base_pts]
    bm_h.faces.new(floor_cap)

    # Classic subtle horizontal divider bar (upper brake / lower tail lens split)
    bar_w = half_w * 0.81
    bar_h = 0.0065
    bar_y0, bar_y1 = -0.006, 0.0145
    bv = [
        bm_h.verts.new(pt(-bar_w, -bar_h, bar_y0)),
        bm_h.verts.new(pt(bar_w, -bar_h, bar_y0)),
        bm_h.verts.new(pt(bar_w, bar_h, bar_y0)),
        bm_h.verts.new(pt(-bar_w, bar_h, bar_y0)),
        bm_h.verts.new(pt(-bar_w, -bar_h, bar_y1)),
        bm_h.verts.new(pt(bar_w, -bar_h, bar_y1)),
        bm_h.verts.new(pt(bar_w, bar_h, bar_y1)),
        bm_h.verts.new(pt(-bar_w, bar_h, bar_y1)),
    ]
    for face in (
        (bv[4], bv[5], bv[6], bv[7]),  # front
        (bv[0], bv[1], bv[5], bv[4]),  # bottom
        (bv[2], bv[3], bv[7], bv[6]),  # top
    ):
        bm_h.faces.new(face)

    bmesh.ops.recalc_face_normals(bm_h, faces=bm_h.faces)
    housing_obj = _build_mesh_obj(f"TaillightHousing_{side}", bm_h, dark_chrome_mat, smooth=False)
    # Smooth outer barrel & front bezel bevel rings; keep divider bar flat crisp
    for idx, poly in enumerate(housing_obj.data.polygons):
        poly.use_smooth = idx < len(base_pts) * 4
    housing_obj.data.update()

    # 2. Recessed sculpted ruby bulb core (upper brake dome + lower tail dome inside pocket, clear of fender)
    bm_b = bmesh.new()
    segs_d = 24
    for dv in (half_h * 0.42, -half_h * 0.42):
        rx = half_w * 0.56
        rz = half_h * 0.31
        r_outer = []
        r_mid = []
        for i in range(segs_d):
            a = (i / segs_d) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            r_outer.append(bm_b.verts.new(pt(ca * rx, dv + sa * rz, -0.005)))
            r_mid.append(bm_b.verts.new(pt(ca * rx * 0.62, dv + sa * rz * 0.62, 0.004)))
        v_tip = bm_b.verts.new(pt(0.0, dv, 0.009))
        for i in range(segs_d):
            ni = (i + 1) % segs_d
            bm_b.faces.new((r_outer[i], r_outer[ni], r_mid[ni], r_mid[i]))
            bm_b.faces.new((r_mid[i], r_mid[ni], v_tip))
    # Subtle full ruby reflector backing plate seated cleanly inside dark pocket floor
    back_ring = [bm_b.verts.new(pt(u * 0.74, v * 0.83, -0.006)) for u, v in base_pts]
    bm_b.faces.new(back_ring)
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    for f in bm_b.faces:
        if f.normal.dot(n) < 0.0:
            f.normal_flip()
    bulb_obj = _build_mesh_obj(f"TaillightBulb_{side}", bm_b, bulb_mat, smooth=True)

    # 3. Smooth glossy domed translucent ruby glass outer lens (seated flush inside bezel inner lip)
    bm_l = bmesh.new()
    l_outer = [bm_l.verts.new(pt(u * 0.795, v * 0.875, 0.011)) for u, v in base_pts]
    l_mid1 = [bm_l.verts.new(pt(u * 0.64, v * 0.74, 0.0185)) for u, v in base_pts]
    l_mid2 = [bm_l.verts.new(pt(u * 0.36, v * 0.50, 0.0225)) for u, v in base_pts]
    v_ctr = bm_l.verts.new(pt(0.0, 0.0, 0.024))
    _add_ring_strip(bm_l, l_outer, l_mid1, flip=False)
    _add_ring_strip(bm_l, l_mid1, l_mid2, flip=False)
    for i in range(len(l_mid2)):
        ni = (i + 1) % len(l_mid2)
        bm_l.faces.new((l_mid2[i], l_mid2[ni], v_ctr))
    bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
    # Force lens normals strictly outward (+n hemisphere)
    for f in bm_l.faces:
        if f.normal.dot(n) < 0.0:
            f.normal_flip()
    lens_obj = _build_mesh_obj(f"TaillightLens_{side}", bm_l, lens_mat, smooth=True)
    return housing_obj, bulb_obj, lens_obj


def inspect_and_add_details(body):
    # Upgrade raw accessory material names & looks
    chrome_mat = make_chrome_mat("CarChrome")
    dark_chrome_mat = make_chrome_mat("CarDarkChrome", color=(0.18, 0.20, 0.24), metallic=0.94, roughness=0.17)
    head_mat = make_emissive_mat("HeadlightBulb", (1.0, 0.94, 0.78), (1.0, 0.88, 0.62), strength=3.8, roughness=0.10)
    tail_mat = make_emissive_mat("TaillightBulb", (0.58, 0.025, 0.05), (0.84, 0.06, 0.11), strength=1.55, roughness=0.16)
    tail_shell_mat = make_taillight_lens_mat()
    dark_trim_mat = bpy.data.materials.new("CarDarkTrim")
    if not getattr(dark_trim_mat, "use_nodes", True):
        dark_trim_mat.use_nodes = True
    d_bsdf = dark_trim_mat.node_tree.nodes.get("Principled BSDF")
    d_bsdf.inputs["Base Color"].default_value = (0.045, 0.048, 0.055, 1.0)
    d_bsdf.inputs["Metallic"].default_value = 0.08
    d_bsdf.inputs["Roughness"].default_value = 0.58

    taxi_face_mat = make_textured_emissive_mat("TaxiSignFace", TAXI_SIGN_TEX, emissive_strength=2.2, roughness=0.22)
    plate_mat = make_textured_emissive_mat("PlateYellow", PLATE_TEX, emissive_strength=0.12, roughness=0.36)

    # Clearcoat on main body baked material
    body_mat = bpy.data.materials.get("tripo_mat_c6d54d6c")
    if body_mat:
        bsdf = body_mat.node_tree.nodes.get("Principled BSDF")
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = 0.78
            bsdf.inputs["Coat Roughness"].default_value = 0.14
        body_mat.use_backface_culling = False

    # Remap accessory materials cleanly, capture raw taillight anchors, and log post-normalized positions
    head_l_pts, head_r_pts = [], []
    tail_anchors = {}
    old_tail_objs = []
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or obj == body:
            continue
        pts = obj_world_verts(obj)
        ctr = pts.mean(axis=0)
        sz = pts.max(axis=0) - pts.min(axis=0)
        print(f"[acc] {obj.name!r} ctr={ctr.round(3).tolist()} size={sz.round(3).tolist()} tris={total_tris([obj])}")
        if "aiStandardSurface5" in obj.name:
            old_tail_objs.append(obj)
        elif "aiStandardSurface6" in obj.name:
            old_tail_objs.append(obj)
        elif "phong2" in obj.name:
            mn_t, mx_t = pts.min(axis=0), pts.max(axis=0)
            tail_anchors["L"] = (mn_t, mx_t, Vector((0.046, 0.999, 0.0)))
            old_tail_objs.append(obj)
        elif "phong3" in obj.name:
            mn_t, mx_t = pts.min(axis=0), pts.max(axis=0)
            tail_anchors["R"] = (mn_t, mx_t, Vector((-0.111, 0.994, 0.007)))
            old_tail_objs.append(obj)
        elif "phong1" in obj.name or "phong4" in obj.name or "phong5" in obj.name:
            # Headlight bezels / rings (was muddy pinkish brown in raw!)
            obj.data.materials.clear()
            obj.data.materials.append(chrome_mat)
            # Also split out headlight bezel L/R positions for measurement
            for p in pts:
                if p[1] < -1.8 and p[2] > 0.65:
                    (head_l_pts if p[0] > 0 else head_r_pts).append(p)
        elif "aiStandardSurface1" in obj.name:
            # Inner headlight lenses / dark front rings
            obj.data.materials.clear()
            obj.data.materials.append(dark_trim_mat)
            for p in pts:
                if p[1] < -1.8 and p[2] > 0.65:
                    (head_l_pts if p[0] > 0 else head_r_pts).append(p)

    # Probe front grille/headlight centers strictly from the dark headlight lens object if available,
    # otherwise fall back to symmetric raycast probes.
    hl_obj = bpy.data.objects.get("node_c6d54d6c1_aiStandardSurface1_0")
    hl_info = {}
    if hl_obj:
        hpts = obj_world_verts(hl_obj)
        print(f"[probe] aiStandardSurface1 x=[{hpts[:,0].min():.3f},{hpts[:,0].max():.3f}] y=[{hpts[:,1].min():.3f},{hpts[:,1].max():.3f}] z=[{hpts[:,2].min():.3f},{hpts[:,2].max():.3f}]")
        for side, mask in (("L", hpts[:, 0] > 0.0), ("R", hpts[:, 0] < 0.0)):
            sub = hpts[mask]
            if len(sub):
                # Most-forward cluster (minimum Y) corresponds to headlight lens disc
                y_cut = np.percentile(sub[:, 1], 15)
                csub = sub[sub[:, 1] <= y_cut + 0.03]
                cx = float(csub[:, 0].mean())
                cy = float(csub[:, 1].min())
                cz = float(csub[:, 2].mean())
                rx = max(0.085, float((csub[:, 0].max() - csub[:, 0].min()) * 0.48))
                rz = max(0.085, float((csub[:, 2].max() - csub[:, 2].min()) * 0.48))
                hl_info[side] = (Vector((cx, cy - 0.008, cz)), rx, rz)
                print(f"[probe] raw headlight {side}: ctr=({cx:.3f},{cy:.3f},{cz:.3f}) rx={rx:.3f} rz={rz:.3f} n={len(csub)}")

    # Double-check headlight placement by raycasting on AmbassadorBody front fenders
    # Ambassador classic round headlights sit around x=+-0.72..0.78, z~0.90-0.96, y~-1.98..-2.08
    # Let's probe body directly around hl_info if present so lenses sit cleanly inside the chrome rims.
    for side in ("L", "R"):
        sx = 1.0 if side == "L" else -1.0
        # Use measured phong4/aiStandardSurface1 cluster if sane, else body raycast
        if side in hl_info:
            pos, rx, rz = hl_info[side]
            # Clamp radii to realistic Ambassador round headlight size (~0.11m radius)
            rx = min(0.125, max(0.095, rx))
            rz = min(0.125, max(0.095, rz))
        else:
            hit, loc, _ = raycast_body_surface(body, Vector((sx * 0.72, -3.5, 0.90)), Vector((0, 1, 0)))
            pos = loc + Vector((0, -0.015, 0)) if hit else Vector((sx * 0.72, -1.96, 0.90))
            rx = rz = 0.11
        # Check exact X/Z front surface at pos
        hit_b, loc_b, n_b = raycast_body_surface(body, Vector((pos.x, -3.5, pos.z)), Vector((0, 1, 0)))
        if hit_b:
            print(f"[probe] body headlight hit {side}: loc={tuple(round(v,4) for v in loc_b)} norm={tuple(round(v,3) for v in n_b)}")
            pos.y = min(pos.y, loc_b.y - 0.012)
        bulb = create_disc_lamp(f"HeadlightBulb_{side}", pos, Vector((0, -1, 0)), rx, rz, 0.018, head_mat)
        print(f"[lamp] HeadlightBulb_{side} Blender={tuple(round(v,4) for v in pos)} ThreeJS={to_gltf(pos)} r=({rx:.3f},{rz:.3f})")

    # Remove clunky low-poly flat raw taillight meshes and build crisp 3-part Ambassador pill lamps
    for o_old in old_tail_objs:
        bpy.data.objects.remove(o_old, do_unlink=True)
    tail_l_pos, tail_r_pos = None, None
    for side in ("L", "R"):
        if side not in tail_anchors:
            continue
        mn_t, mx_t, out_dir = tail_anchors[side]
        cx = float((mn_t[0] + mx_t[0]) * 0.5)
        cz = float((mn_t[2] + mx_t[2]) * 0.5)
        y_front = float(mx_t[1]) - 0.002
        half_w = max(0.068, min(0.078, float((mx_t[0] - mn_t[0]) * 0.5)))
        half_h = max(0.136, min(0.148, float((mx_t[2] - mn_t[2]) * 0.5)))
        depth = max(0.125, float(mx_t[1] - mn_t[1]) + 0.015)
        pos_tl = Vector((cx, y_front, cz))
        build_ambassador_taillight(side, pos_tl, out_dir, half_w, half_h, depth, dark_chrome_mat, tail_mat, tail_shell_mat)
        if side == "L":
            tail_l_pos = pos_tl
        else:
            tail_r_pos = pos_tl
        print(f"[lamp] Taillight_{side} Blender={tuple(round(float(v),4) for v in pos_tl)} ThreeJS={to_gltf(pos_tl)} hw={half_w:.3f} hh={half_h:.3f} depth={depth:.3f}")

    # Also log exact taillight centers
    for side, p_tl in (("L", tail_l_pos), ("R", tail_r_pos)):
        if p_tl is not None:
            print(f"[lamp] TaillightBulb_{side} Blender={tuple(round(float(v),4) for v in p_tl)} ThreeJS={to_gltf(p_tl)}")

    # Build a tight, crisp trapezoidal TaxiSignBox wrapping the bumpy AI roof topper (hides blurry bars)
    # and mount straight, axis-aligned TaxiSignFace_Front / TaxiSignFace_Rear quads flush on its faces.
    bpts = obj_world_verts(body)
    roof_top_z = float(bpts[:, 2].max())
    sign_pts = bpts[
        (bpts[:, 2] > roof_top_z - 0.10)
        & (bpts[:, 1] > -0.50)
        & (bpts[:, 1] < -0.05)
        & (np.abs(bpts[:, 0]) < 0.30)
    ]
    if len(sign_pts):
        tcx = float((sign_pts[:, 0].min() + sign_pts[:, 0].max()) * 0.5)
        tcy = float((sign_pts[:, 1].min() + sign_pts[:, 1].max()) * 0.5)
        # Dimensions snugly wrap the sculpted Tripo topper (x ~ [-0.215, 0.230], y ~ [-0.373, -0.206], z ~ [1.73, 1.84])
        z_bot = roof_top_z - 0.125
        z_top = roof_top_z + 0.015
        bw = 0.468
        tw = 0.415
        y_fb = -0.388
        y_rb = -0.194
        y_ft = -0.358
        y_rt = -0.224

        bm = bmesh.new()
        v = [
            bm.verts.new((tcx - bw * 0.5, y_fb, z_bot)),
            bm.verts.new((tcx + bw * 0.5, y_fb, z_bot)),
            bm.verts.new((tcx + bw * 0.5, y_rb, z_bot)),
            bm.verts.new((tcx - bw * 0.5, y_rb, z_bot)),
            bm.verts.new((tcx - tw * 0.5, y_ft, z_top)),
            bm.verts.new((tcx + tw * 0.5, y_ft, z_top)),
            bm.verts.new((tcx + tw * 0.5, y_rt, z_top)),
            bm.verts.new((tcx - tw * 0.5, y_rt, z_top)),
        ]
        for face in (
            (v[0], v[1], v[5], v[4]),  # front
            (v[1], v[2], v[6], v[5]),  # left
            (v[2], v[3], v[7], v[6]),  # rear
            (v[3], v[0], v[4], v[7]),  # right
            (v[4], v[5], v[6], v[7]),  # top
            (v[3], v[2], v[1], v[0]),  # bottom
        ):
            bm.faces.new(face)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        box_mesh = bpy.data.meshes.new("TaxiSignBoxMesh")
        bm.to_mesh(box_mesh)
        bm.free()
        box_obj = bpy.data.objects.new("TaxiSignBox", box_mesh)
        bpy.context.collection.objects.link(box_obj)
        box_obj.data.materials.append(dark_trim_mat)

        # Compute exact slant tilt for front (-Y) and rear (+Y) sign faces
        cz_face = (z_bot + z_top) * 0.5
        face_w = 0.390
        # Front face slant vector (bottom -> top)
        u_f = Vector((0.0, y_ft - y_fb, z_top - z_bot))
        face_h = u_f.length * 0.80
        u_f.normalize()
        # Viewer standing in front (-Y) looking +Y has RIGHT = +X; normal = (+X) x u_f points toward -Y/+Z
        r_f = Vector((1.0, 0.0, 0.0))
        n_f = r_f.cross(u_f).normalized()
        c_f = Vector((tcx, (y_fb + y_ft) * 0.5, cz_face)) + n_f * 0.004
        build_oriented_quad("TaxiSignFace_Front", c_f, r_f, u_f, face_w, face_h, taxi_face_mat)

        # Rear face slant vector (bottom -> top)
        u_r = Vector((0.0, y_rt - y_rb, z_top - z_bot)).normalized()
        # Viewer standing in rear (+Y) looking -Y has RIGHT = -X; normal = (-X) x u_r points toward +Y/+Z
        r_r = Vector((-1.0, 0.0, 0.0))
        n_r = r_r.cross(u_r).normalized()
        c_r = Vector((tcx, (y_rb + y_rt) * 0.5, cz_face)) + n_r * 0.004
        build_oriented_quad("TaxiSignFace_Rear", c_r, r_r, u_r, face_w, face_h, taxi_face_mat)
        print(
            f"[taxi_sign] box ctr=({tcx:.3f},{tcy:.3f},{(z_bot+z_top)*0.5:.3f}) "
            f"front_n={tuple(round(x,3) for x in n_f)} rear_n={tuple(round(x,3) for x in n_r)} "
            f"face=({face_w:.3f}x{face_h:.3f})"
        )

    # Rear license plate seated precisely inside the recessed trunk bezel (flat y=2.091, z in [0.705, 0.835])
    # Viewer standing in rear (+Y) looking -Y has RIGHT = -X; (-X) x (+Z) = +Y (outward)
    h_rp, l_rp, n_rp, _ = body.ray_cast(Vector((0.0, 3.0, 0.770)), Vector((0.0, -1.0, 0.0)), depsgraph=bpy.context.evaluated_depsgraph_get())
    rp_y = (l_rp.y if h_rp else 2.091) + 0.016
    rp_pos = Vector((0.0, rp_y, 0.770))
    build_oriented_quad("PlateYellow_Rear", rp_pos, Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, 1.0)), 0.54, 0.130, plate_mat)
    print(f"[plate] PlateYellow_Rear Blender={tuple(round(v,4) for v in rp_pos)} ThreeJS={to_gltf(rp_pos)}")

    # Front license plate seated cleanly over the front gibberish plate (z in [0.355, 0.480], y ~ -2.020..-2.044)
    # Viewer standing in front (-Y) looking +Y has RIGHT = +X; (+X) x (+Z) = -Y (outward)
    fp_pos = Vector((0.0, -2.054, 0.422))
    u_fp = Vector((0.0, -0.10, 0.995)).normalized()
    r_fp = Vector((1.0, 0.0, 0.0))
    build_oriented_quad("PlateYellow_Front", fp_pos, r_fp, u_fp, 0.52, 0.125, plate_mat)
    print(f"[plate] PlateYellow_Front Blender={tuple(round(v,4) for v in fp_pos)} ThreeJS={to_gltf(fp_pos)}")

    # Probe exhaust pipe location under rear bumper (raw_rear_close shows it on rear-LEFT = +X side!)
    ex_pts = bpts[(bpts[:, 1] > 1.75) & (bpts[:, 2] < 0.36) & (bpts[:, 2] > 0.12) & (bpts[:, 0] > 0.15) & (bpts[:, 0] < 0.75)]
    if len(ex_pts):
        y_max = float(ex_pts[:, 1].max())
        tip = ex_pts[ex_pts[:, 1] >= y_max - 0.06]
        ex_ctr = tip.mean(axis=0)
        print(f"[probe] rear-left exhaust tip Blender={ex_ctr.round(4).tolist()} ThreeJS={to_gltf(ex_ctr)}")
    # Also report front/rear bumper max extent
    mn_b, mx_b, _ = obj_world_bounds([body])
    print(f"[probe] bumper Y_front(B)={mn_b[1]:.4f} -> Z_front(3JS)={-mn_b[1]:.4f} | Y_rear(B)={mx_b[1]:.4f} -> Z_rear(3JS)={-mx_b[1]:.4f}")


def parent_under_chassis():
    chassis = bpy.data.objects.new("Chassis", None)
    bpy.context.collection.objects.link(chassis)
    chassis.location = (0.0, 0.0, 0.0)
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            obj.parent = chassis
    return chassis


def _box_blur_2d(arr, radius=2):
    """Separable box blur in numpy (zero external deps)."""
    out = arr.astype(np.float32, copy=True)
    if radius <= 0:
        return out
    k = 2 * radius + 1
    # Horizontal
    pad_h = np.pad(out, ((0, 0), (radius, radius)), mode="edge")
    cs = np.cumsum(pad_h, axis=1)
    cs = np.pad(cs, ((0, 0), (1, 0)), mode="constant")
    tmp = (cs[:, k:] - cs[:, :-k]) / k
    # Vertical
    pad_v = np.pad(tmp, ((radius, radius), (0, 0)), mode="edge")
    cs2 = np.cumsum(pad_v, axis=0)
    cs2 = np.pad(cs2, ((1, 0), (0, 0)), mode="constant")
    return (cs2[k:, :] - cs2[:-k, :]) / k


def _dilate_2d(mask, iters=2):
    m = mask.copy()
    for _ in range(iters):
        p = np.pad(m, 1, mode="constant", constant_values=False)
        m = (
            p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
            | p[1:-1, :-2] | p[1:-1, 1:-1] | p[1:-1, 2:]
            | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
        )
    return m


def _rasterize_rear_buffers(body, w, h):
    """Rasterizes per-pixel 3D world position and normal for rear-facing triangles of AmbassadorBody."""
    uv_layer = body.data.uv_layers[0].data
    mw = body.matrix_world
    nm = mw.to_3x3().inverted().transposed()
    body.data.calc_loop_triangles()

    sum_pos = np.zeros((h, w, 3), dtype=np.float32)
    sum_nrm = np.zeros((h, w, 3), dtype=np.float32)
    cnt_px = np.zeros((h, w), dtype=np.float32)

    for tri in body.data.loop_triangles:
        vs = [mw @ body.data.vertices[vi].co for vi in tri.vertices]
        ctr = (vs[0] + vs[1] + vs[2]) / 3.0
        if not (ctr.y > 1.35 and 0.30 < ctr.z < 1.30):
            continue
        n = (nm @ tri.normal).normalized()
        uvs = [uv_layer[li].uv for li in tri.loops]
        x0, y0 = uvs[0].x * (w - 1), uvs[0].y * (h - 1)
        x1, y1 = uvs[1].x * (w - 1), uvs[1].y * (h - 1)
        x2, y2 = uvs[2].x * (w - 1), uvs[2].y * (h - 1)
        minx = max(0, int(np.floor(min(x0, x1, x2))))
        maxx = min(w - 1, int(np.ceil(max(x0, x1, x2))))
        miny = max(0, int(np.floor(min(y0, y1, y2))))
        maxy = min(h - 1, int(np.ceil(max(y0, y1, y2))))
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-8 or maxx < minx or maxy < miny:
            continue
        xs = np.arange(minx, maxx + 1, dtype=np.float32)[None, :]
        ys = np.arange(miny, maxy + 1, dtype=np.float32)[:, None]
        w0 = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
        w1 = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not inside.any():
            continue
        px_pos = (
            w0[..., None] * np.array(vs[0][:], np.float32)
            + w1[..., None] * np.array(vs[1][:], np.float32)
            + w2[..., None] * np.array(vs[2][:], np.float32)
        )
        sum_pos[miny:maxy + 1, minx:maxx + 1][inside] += px_pos[inside]
        sum_nrm[miny:maxy + 1, minx:maxx + 1][inside] += np.array(n[:], np.float32)
        cnt_px[miny:maxy + 1, minx:maxx + 1][inside] += 1.0

    valid = cnt_px > 0
    pos = np.zeros_like(sum_pos)
    nrm = np.zeros_like(sum_nrm)
    pos[valid] = sum_pos[valid] / cnt_px[valid, None]
    nrm[valid] = sum_nrm[valid] / np.maximum(1e-6, np.linalg.norm(sum_nrm[valid], axis=1, keepdims=True))
    return valid, pos, nrm


def clean_rear_trunk_textures(body):
    """Cleans rear trunk AIYO / smudged blue arch / right emblem / lower-left badge in Image_0,
    normalizes ORM metalness on the painted rear panel (Image_1), and flattens embossed AIYO normals (Image_2)."""
    body_mat = bpy.data.materials.get("tripo_mat_c6d54d6c")
    if not body_mat:
        print("[clean_rear] WARNING: tripo_mat_c6d54d6c not found")
        return

    img0 = bpy.data.images.get("Image_0")
    img1 = bpy.data.images.get("Image_1")
    img2 = bpy.data.images.get("Image_2")
    if not img0:
        print("[clean_rear] WARNING: Image_0 not found")
        return

    w, h = img0.size[0], img0.size[1]
    valid, pos, nrm = _rasterize_rear_buffers(body, w, h)
    px = np.empty(w * h * 4, dtype=np.float32)
    img0.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    rgb = px[:, :, :3]

    x, y, z = pos[:, :, 0], pos[:, :, 1], pos[:, :, 2]
    nx, ny = nrm[:, :, 0], nrm[:, :, 1]

    # Sample clean Kolkata yellow paint from the unblemished rear apron (linear RGB inside Blender)
    yellow_ref = (
        valid & (ny > 0.55) & (y > 1.94)
        & (np.abs(x) < 0.45) & (z > 0.50) & (z < 0.85)
        & (rgb[:, :, 0] > 0.65) & (rgb[:, :, 1] > 0.40) & (rgb[:, :, 2] < 0.08)
    )
    if yellow_ref.sum() < 50:
        yellow_ref = (
            valid & (ny > 0.45) & (y > 1.85)
            & (rgb[:, :, 0] > 0.55) & (rgb[:, :, 1] > 0.32) & (rgb[:, :, 2] < 0.12)
        )
    base_yellow = np.median(rgb[yellow_ref], axis=0).astype(np.float32)
    # Slightly darker warm yellow near top curve of trunk lid (z=1.10) matches baked AO shading naturally
    print(f"[clean_rear] sampled yellow_ref n={int(yellow_ref.sum())} median_linear_rgb={base_yellow.round(4).tolist()}")

    # Define tight surgical masks strictly on the REAR-facing panel (keeps outer side blue waist stripes untouched!)
    rear_face = valid & (ny > 0.45) & (y > 1.80)

    # 1) Upper trunk lid face: blue Π arch + AIYO text + grey box + horizontal smear bar + small right emblem
    #    Extended up to z=1.148 and top-crest blue pixels up to z=1.170, protecting dark trunk keyhole/handle at |x|<0.055
    keyhole_protect = (np.abs(x) < 0.045) & (z > 1.152)
    is_actually_blue = rgb[:, :, 2] > (rgb[:, :, 0] + 0.04)
    mask_trunk_lid = rear_face & (x > -0.665) & (x < 0.605) & (z > 0.855) & (z < 1.150) & (ny > 0.50) & ~keyhole_protect
    mask_top_crest = valid & (y > 1.85) & (ny > 0.20) & (x > -0.62) & (x < 0.58) & (z > 1.07) & (z < 1.170) & is_actually_blue & ~keyhole_protect

    # 2) Non-yellow smears right next to the outer edges of the trunk lid (blue blotch meeting right taillight & faint left streak)
    is_non_yellow = (rgb[:, :, 2] > 0.10) | (rgb[:, :, 0] - rgb[:, :, 1] < 0.18) | (rgb[:, :, 0] < 0.55)
    mask_edge_smears = rear_face & (x > -0.72) & (x < 0.65) & (z > 0.855) & (z < 1.13) & (np.abs(nx) < 0.52) & is_non_yellow & ~keyhole_protect

    # 3) Lower-left corner blue/white shield badge above left bumper over-rider (strictly above chrome bumper z > 0.550 & below waist stripe z < 0.78!)
    is_blue_badge_area = (x > 0.50) & (x < 0.82) & (z > 0.550) & (z < 0.780)
    mask_lower_badge = rear_face & is_blue_badge_area & (ny > 0.42) & (np.abs(nx) < 0.62) & (y < 2.155)

    # 4) Rear trunk apron red/blue blemishes (left & right of license plate, strictly above chrome bumper & guards!)
    outside_plate = (np.abs(x) > 0.285) | (z < 0.695) | (z > 0.840)
    is_actually_red = (rgb[:, :, 0] > rgb[:, :, 1] * 2.4) & (rgb[:, :, 0] > 0.18)
    mask_apron_smudge = rear_face & outside_plate & (x > -0.78) & (x < 0.78) & (z > 0.585) & (z < 0.865) & (ny > 0.55) & (is_actually_blue | is_actually_red)

    paint_mask_raw = mask_trunk_lid | mask_top_crest | mask_edge_smears | mask_lower_badge | mask_apron_smudge
    # Protect side waist stripe pixels where face strongly points sideways (|nx| >= 0.58)
    # AND strictly protect the entire rear chrome bumper & guards (never leak sky-tinted chrome into yellow!)
    side_protect = valid & (np.abs(nx) >= 0.58) & (z > 0.82) & (z < 1.03)
    bumper_protect = valid & ((z <= 0.545) | ((z <= 0.580) & (np.abs(x) < 0.50)))
    print(
        f"[clean_rear] bumper_protect px={int(bumper_protect.sum())} "
        f"blocked_raw_hits={int((paint_mask_raw & bumper_protect).sum())} "
        f"top_crest={int(mask_top_crest.sum())}"
    )
    paint_mask = paint_mask_raw & ~side_protect & ~bumper_protect

    # Expand 2px into sub-pixel UV seam cracks/gutters, keeping bumper/side/keyhole protected
    paint_dilated = _dilate_2d(paint_mask, iters=2) & ~side_protect & ~bumper_protect & ~keyhole_protect
    alpha = np.clip(_box_blur_2d(paint_dilated.astype(np.float32), radius=2) * 1.15, 0.0, 1.0)
    alpha = np.where(bumper_protect | side_protect | keyhole_protect, 0.0, alpha)
    # Keep solid 1.0 inside core masked regions so zero ghosting of AIYO or blue arch leaks through!
    alpha = np.where(paint_mask, 1.0, alpha)

    # Build clean shaded yellow target: match gentle vertical AO curve across the trunk lid (brighter mid, warmer top lip)
    shade = np.clip(1.02 - 0.18 * np.clip((z - 0.84) / 0.30, 0.0, 1.0), 0.82, 1.02)
    # Slight soft darkening near rear window chrome seam & lower bumper lip for natural depth
    seam_ao = 1.0 - 0.14 * np.exp(-((z - 1.135) / 0.032) ** 2)
    target_yellow = np.clip(base_yellow[None, None, :] * (shade * seam_ao)[..., None], 0.0, 1.0)
    # Where mask was dilated into UV margin with zero z data, fall back to solid base_yellow
    no_z = z < 0.05
    target_yellow[no_z] = base_yellow

    rgb_out = rgb * (1.0 - alpha[..., None]) + target_yellow * alpha[..., None]
    px[:, :, :3] = np.clip(rgb_out, 0.0, 1.0)
    img0.pixels.foreach_set(px.ravel())
    img0.update()
    print(
        f"[clean_rear] Image_0 cleaned px: trunk={int(mask_trunk_lid.sum())} "
        f"edge={int(mask_edge_smears.sum())} badge={int(mask_lower_badge.sum())} "
        f"apron={int(mask_apron_smudge.sum())} total_core={int(paint_mask.sum())}"
    )

    # Normalize ORM (Image_1): zero out spurious metalness blotches on painted rear panel & keep paint roughness uniform
    if img1 and img1.size[0] == w and img1.size[1] == h:
        p1 = np.empty(w * h * 4, dtype=np.float32)
        img1.pixels.foreach_get(p1)
        p1 = p1.reshape(h, w, 4)
        apron_paint = rear_face & outside_plate & (x > -0.78) & (x < 0.78) & (z > 0.545) & (z < 1.148) & (ny > 0.45) & ~side_protect & ~bumper_protect & ~keyhole_protect
        a1 = np.where(apron_paint, 1.0, np.clip(_box_blur_2d(apron_paint.astype(np.float32), radius=2), 0.0, 1.0))
        a1 = np.where(bumper_protect | side_protect | keyhole_protect, 0.0, a1)
        # G = roughness (~0.76 automotive paint under Three.js clearcoat), B = metalness (0.0 non-metallic lacquer)
        p1[:, :, 1] = p1[:, :, 1] * (1.0 - a1) + 0.76 * a1
        p1[:, :, 2] = p1[:, :, 2] * (1.0 - a1) + 0.0 * a1
        img1.pixels.foreach_set(p1.ravel())
        img1.update()
        print(f"[clean_rear] Image_1 ORM normalized px={int(apron_paint.sum())}")

    # Flatten Image_2 (Normal Map) over the trunk lid (removes embossed AIYO lettering!) and soften rear apron wrinkles
    if img2 and img2.size[0] == w and img2.size[1] == h:
        p2 = np.empty(w * h * 4, dtype=np.float32)
        img2.pixels.foreach_get(p2)
        p2 = p2.reshape(h, w, 4)
        # Flatten AIYO/trunk lid fully & soften left/right apron bumps by 80%
        flat_lid = _dilate_2d(mask_trunk_lid | mask_lower_badge, iters=2) & ~side_protect
        soft_apron = rear_face & outside_plate & (x > -0.76) & (x < 0.76) & (z > 0.51) & (z < 0.86) & (ny > 0.55) & ~side_protect
        a2 = np.maximum(
            np.where(flat_lid, 1.0, np.clip(_box_blur_2d(flat_lid.astype(np.float32), radius=2), 0.0, 1.0)),
            0.80 * _box_blur_2d(soft_apron.astype(np.float32), radius=2),
        )
        neutral = np.array([0.5, 0.5, 1.0], dtype=np.float32)
        n_rgb = p2[:, :, :3] * (1.0 - a2[..., None]) + neutral[None, None, :] * a2[..., None]
        # Re-normalize tangent normal vectors
        nv = n_rgb * 2.0 - 1.0
        nlen = np.maximum(1e-6, np.linalg.norm(nv, axis=2, keepdims=True))
        p2[:, :, :3] = np.clip((nv / nlen) * 0.5 + 0.5, 0.0, 1.0)
        img2.pixels.foreach_set(p2.ravel())
        img2.update()
        print(f"[clean_rear] Image_2 normal flattened px: lid={int(flat_lid.sum())} apron_soft={int(soft_apron.sum())}")


def downscale_embedded_textures(body=None):
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    # Remove any unreferenced packed images
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)

    for img in list(bpy.data.images):
        w, h = img.size[0], img.size[1]
        if w <= MAX_TEX_DIM and h <= MAX_TEX_DIM:
            continue
        is_color = img.colorspace_settings.name == "sRGB"
        is_normal = "Image_2" in img.name or "normal" in img.name.lower()
        # Use target dim maintaining aspect
        scale = MAX_TEX_DIM / max(w, h)
        nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
        print(f"[tex] downscaling {img.name} ({w}x{h}, cs={img.colorspace_settings.name}, fmt={img.file_format}) -> {nw}x{nh}")

        # Scale in-place preserving pixel values cleanly
        img.scale(nw, nh)

    # Clean rear trunk texture AFTER scaling to 1024 so mask edges match exported pixels with zero bleed
    if body is not None:
        clean_rear_trunk_textures(body)

    for img in list(bpy.data.images):
        if not img.name.startswith("Image_"):
            continue
        w, h = img.size[0], img.size[1]
        is_color = img.colorspace_settings.name == "sRGB"
        is_normal = "Image_2" in img.name or "normal" in img.name.lower()
        nw, nh = w, h

        if is_normal:
            # Re-normalize tangent-space vectors after bilinear resize so normals stay unit length
            px = np.empty(nw * nh * img.channels, dtype=np.float32)
            img.pixels.foreach_get(px)
            px = px.reshape(-1, img.channels)
            n = px[:, :3] * 2.0 - 1.0
            lens = np.linalg.norm(n, axis=1, keepdims=True)
            lens = np.where(lens < 1e-6, 1.0, lens)
            n = n / lens
            px[:, :3] = np.clip(n * 0.5 + 0.5, 0.0, 1.0)
            img.pixels.foreach_set(px.ravel())

        # Unpack & re-save at optimal format/quality (avoid color management transforms!)
        ext = "jpg" if is_color else "png"
        out_path = os.path.join(SCRATCH_DIR, f"{img.name}_1k.{ext}")
        if is_color:
            img.file_format = "JPEG"
            scene = bpy.context.scene
            prev_fmt = scene.render.image_settings.file_format
            prev_q = scene.render.image_settings.quality
            prev_vt = scene.view_settings.view_transform
            prev_look = scene.view_settings.look
            prev_exp = scene.view_settings.exposure
            prev_gam = scene.view_settings.gamma
            prev_cs = img.colorspace_settings.name
            # Save raw bytes directly via Image.save_render with Raw view transform? Better: check Image.save() first
            img.filepath_raw = out_path
            scene.render.image_settings.file_format = "JPEG"
            scene.render.image_settings.quality = JPEG_QUALITY
            img.save()
            # Ensure quality 88 via PIL-free save_render fallback? Check saved size & re-save with save_render only if > 300KB
            scene.render.image_settings.file_format = prev_fmt
            scene.render.image_settings.quality = prev_q
            scene.view_settings.view_transform = prev_vt
            scene.view_settings.look = prev_look
            scene.view_settings.exposure = prev_exp
            scene.view_settings.gamma = prev_gam
            img.colorspace_settings.name = prev_cs
        else:
            img.file_format = "PNG"
            img.filepath_raw = out_path
            img.save()

        fsize = os.path.getsize(out_path)
        print(f"[tex] saved {out_path} ({fsize} bytes)")
        # Reload image datablock from the compressed file so glTF embeds the exact compact bytes
        orig_cs = "sRGB" if is_color else "Non-Color"
        new_img = bpy.data.images.load(out_path, check_existing=False)
        new_img.colorspace_settings.name = orig_cs
        new_img.pack()
        img.user_remap(new_img)
        new_name = img.name
        bpy.data.images.remove(img)
        new_img.name = new_name


def export_glb():
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_jpeg_quality=JPEG_QUALITY,
        export_lights=False,
        export_cameras=False,
    )
    size_bytes = os.path.getsize(OUT_GLB)
    print(f"[export] wrote {OUT_GLB} ({size_bytes} bytes = {size_bytes / (1024*1024):.2f} MB)")


def render_proofs():
    if not PROOF_DIR:
        return
    os.makedirs(PROOF_DIR, exist_ok=True)
    os.makedirs(SCRATCH_DIR, exist_ok=True)

    scene = bpy.context.scene
    world = bpy.data.worlds.new("ProofWorld")
    scene.world = world
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.14, 0.16, 0.21, 1.0)
    bg.inputs["Strength"].default_value = 0.85

    # Ground plane at Z = 0
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, -0.002))
    gnd = bpy.context.active_object
    gmat = bpy.data.materials.new("ProofGround")
    gbsdf = gmat.node_tree.nodes["Principled BSDF"]
    gbsdf.inputs["Base Color"].default_value = (0.09, 0.095, 0.11, 1.0)
    gbsdf.inputs["Roughness"].default_value = 0.35
    gnd.data.materials.append(gmat)

    def add_sun(name, rot, energy, color=(1.0, 0.96, 0.90)):
        bpy.ops.object.light_add(type="SUN", rotation=rot)
        l = bpy.context.active_object
        l.name = name
        l.data.energy = energy
        l.data.color = color

    add_sun("KeySun", (math.radians(50), 0, math.radians(-35)), 3.2, (1.0, 0.95, 0.86))
    add_sun("FillSun", (math.radians(58), 0, math.radians(145)), 1.6, (0.78, 0.86, 1.0))
    add_sun("RearSun", (math.radians(65), 0, math.radians(175)), 1.8, (1.0, 0.94, 0.86))

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"

    def shot(pos, target, out_path, lens=42):
        bpy.ops.object.camera_add(location=pos)
        cam = bpy.context.active_object
        cam.data.lens = lens
        cam.data.clip_end = 100.0
        cam.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        scene.camera = cam
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)

    # Note: in Blender, FRONT = -Y, REAR = +Y, LEFT = +X, RIGHT = -X, UP = +Z
    shot((0.45, 4.10, 1.12), (0.0, 1.65, 0.86), os.path.join(PROOF_DIR, "proof_refined_rear_close.png"), lens=50)
    shot((3.15, 4.25, 1.68), (0.0, 0.45, 0.82), os.path.join(PROOF_DIR, "proof_refined_rear34.png"), lens=44)
    shot((0.88, 3.05, 0.96), (0.64, 2.02, 0.94), os.path.join(SCRATCH_DIR, "proof_refined_tl_close.png"), lens=65)
    shot((3.6, -4.4, 1.75), (0.0, -0.1, 0.78), os.path.join(SCRATCH_DIR, "proof_refined_front34.png"), lens=42)


def main():
    reset_and_import()
    mesh_objs = strip_junk_and_flatten()
    yaw_deg = estimate_source_yaw_deg()
    body = join_and_optimize_body(mesh_objs)
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    normalize_transform(all_meshes, yaw_deg)
    inspect_and_add_details(body)
    parent_under_chassis()
    downscale_embedded_textures(body)

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    mats_used = sorted({m.name for o in all_meshes for m in o.data.materials if m})
    print(f"[summary] meshes={len(all_meshes)} total_tris={total_tris(all_meshes)} materials={mats_used}")
    export_glb()
    render_proofs()
    print("PREPARE_TAXI_DONE")


if __name__ == "__main__":
    main()
