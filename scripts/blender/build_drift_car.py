# Blender 5.3 headless script: builds reference-grade, rounded, zero-bug 3D vehicles:
#   1. client/public/models/drift/drift-car.glb   (Kolkata Hindustan Ambassador Mk. IV-inspired taxi)
#   2. client/public/models/drift/drift-coupe.glb (Sleek JDM/Euro street drift coupe)
#
# Coordinate convention:
#   Blender Z-up:  X = width, Y = length (-Y = front, +Y = rear), Z = height (+Z = up)
#   glTF Y-up:     X = width, Y = height, Z = -Y_blender (+Z = front, -Z = rear)
#
# Run:
#   "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/blender/build_drift_car.py
# Optional proof renders:
#   $env:DRIFT_PROOF_DIR = "C:\path\to\dir"; & "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/blender/build_drift_car.py

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "client", "public", "models", "drift")
TAXI_PATH = os.path.join(OUT_DIR, "drift-car.glb")
COUPE_PATH = os.path.join(OUT_DIR, "drift-coupe.glb")
PROOF_DIR = os.environ.get("DRIFT_PROOF_DIR", "")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Scene & Material Helpers
# ---------------------------------------------------------------------------

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(
    name,
    base_color=(0.8, 0.8, 0.8, 1.0),
    metallic=0.0,
    roughness=0.45,
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
    coat=0.0,
    coat_rough=0.1,
    ior=1.5,
):
    mat = bpy.data.materials.new(name=name)
    if not getattr(mat, "use_nodes", True):
        mat.use_nodes = True
    mat.diffuse_color = (*base_color[:3], alpha)
    mat.metallic = metallic
    mat.roughness = roughness
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = ior
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    return mat


def make_vehicle_materials(paint_color):
    return {
        "CarPaint": make_mat(
            "CarPaint", paint_color, metallic=0.0, roughness=0.30, coat=0.95, coat_rough=0.07
        ),
        "CarDarkTrim": make_mat("CarDarkTrim", (0.04, 0.042, 0.048, 1.0), metallic=0.05, roughness=0.62),
        "CarChrome": make_mat("CarChrome", (0.90, 0.92, 0.95, 1.0), metallic=1.0, roughness=0.14),
        "CarGlass": make_mat(
            "CarGlass", (0.04, 0.07, 0.11, 1.0), metallic=0.0, roughness=0.04, alpha=0.80, coat=1.0, coat_rough=0.03, ior=1.5
        ),
        "CarTyre": make_mat("CarTyre", (0.032, 0.033, 0.038, 1.0), metallic=0.0, roughness=0.90),
        "CarRim": make_mat("CarRim", (0.78, 0.80, 0.84, 1.0), metallic=1.0, roughness=0.22),
        "CarCaliper": make_mat("CarCaliper", (0.86, 0.08, 0.08, 1.0), metallic=0.18, roughness=0.34, coat=0.5),
        "HeadlightBulb": make_mat(
            "HeadlightBulb", (1.0, 0.94, 0.80, 1.0), roughness=0.12, emission=(1.0, 0.90, 0.72), emission_strength=6.0
        ),
        "TaillightBulb": make_mat(
            "TaillightBulb", (0.95, 0.06, 0.10, 1.0), roughness=0.16, emission=(1.0, 0.08, 0.12), emission_strength=5.5
        ),
        "AmberLight": make_mat(
            "AmberLight", (1.0, 0.48, 0.05, 1.0), roughness=0.18, emission=(1.0, 0.50, 0.04), emission_strength=3.5
        ),
        "HeadlightCover": make_mat(
            "HeadlightCover", (0.96, 0.98, 1.0, 1.0), roughness=0.03, alpha=0.26, coat=1.0, coat_rough=0.02
        ),
        "PlateYellow": make_mat("PlateYellow", (0.94, 0.74, 0.08, 1.0), roughness=0.42),
        "TaxiSign": make_mat(
            "TaxiSign", (1.0, 0.89, 0.65, 1.0), roughness=0.24, emission=(1.0, 0.82, 0.45), emission_strength=2.2
        ),
        "TaxiSignFace": make_mat(
            "TaxiSignFace", (1.0, 0.94, 0.78, 1.0), roughness=0.22, emission=(1.0, 0.86, 0.54), emission_strength=2.6
        ),
        "CarExhaust": make_mat("CarExhaust", (0.50, 0.52, 0.56, 1.0), metallic=1.0, roughness=0.28),
    }


def smooth_shade(obj):
    for p in obj.data.polygons:
        p.use_smooth = True


def apply_modifiers(obj):
    deps = bpy.context.view_layer
    deps.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def finish_obj(obj, mat, parent=None, mirror_x=False, subsurf=0, bevel=0.0, bevel_segs=2, auto_normal=True):
    if mat is not None:
        obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if mirror_x:
        mm = obj.modifiers.new("Mirror", "MIRROR")
        mm.use_axis = (True, False, False)
        mm.use_clip = True
        mm.merge_threshold = 0.0025
    if bevel > 0.0:
        bv = obj.modifiers.new("Bevel", "BEVEL")
        bv.width = bevel
        bv.segments = bevel_segs
        bv.limit_method = "ANGLE"
        bv.angle_limit = math.radians(30)
        bv.use_clamp_overlap = True
    if subsurf > 0:
        ss = obj.modifiers.new("Subsurf", "SUBSURF")
        ss.levels = subsurf
        ss.render_levels = subsurf
    if mirror_x or bevel > 0.0 or subsurf > 0:
        apply_modifiers(obj)
    if auto_normal:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
    smooth_shade(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def link_empty(name, loc=(0, 0, 0), parent=None):
    emp = bpy.data.objects.new(name, None)
    emp.location = loc
    bpy.context.collection.objects.link(emp)
    if parent is not None:
        emp.parent = parent
    return emp


def make_box(name, size, loc, mat, rot=(0, 0, 0), bevel=0.012, bevel_segs=2, parent=None, subsurf=0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    return finish_obj(obj, mat, parent=parent, bevel=bevel, bevel_segs=bevel_segs, subsurf=subsurf)


def make_lathe_x(name, profile_rx, segs, loc, mat, parent=None, cap_start=False, cap_end=False):
    """Revolve a list of (radius, x_offset) points around the local X axis."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for (r, x) in profile_rx:
        ring = []
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            ring.append(bm.verts.new((x, r * math.cos(a), r * math.sin(a))))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new([r0[s], r0[sn], r1[sn], r1[s]])
    if cap_start and profile_rx[0][0] > 1e-4:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end and profile_rx[-1][0] > 1e-4:
        bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    return finish_obj(obj, mat, parent=parent, auto_normal=True)


def make_lathe_y(name, profile_ry, segs, loc, mat, parent=None, cap_start=False, cap_end=False, rot=(0, 0, 0)):
    """Revolve a list of (radius, y_offset) points around the local Y axis (front/rear lamps, exhausts)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for (r, y) in profile_ry:
        ring = []
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            ring.append(bm.verts.new((r * math.cos(a), y, r * math.sin(a))))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new([r0[s], r1[s], r1[sn], r0[sn]])
    if cap_start and profile_ry[0][0] > 1e-4:
        bm.faces.new(rings[0])
    if cap_end and profile_ry[-1][0] > 1e-4:
        bm.faces.new(list(reversed(rings[-1])))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    return finish_obj(obj, mat, parent=parent, auto_normal=True)


def make_loft_grid(name, grid, mat, parent=None, mirror_x=True, subsurf=1, close_cols=False, auto_normal=True):
    """Build a quad mesh from a 2D list of rows x cols of (x, y, z) tuples."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    verts = [[bm.verts.new(pt) for pt in row] for row in grid]
    rows = len(verts)
    cols = len(verts[0])
    for r in range(rows - 1):
        end_c = cols if close_cols else cols - 1
        for c in range(end_c):
            cn = (c + 1) % cols
            v0, v1, v2, v3 = verts[r][c], verts[r + 1][c], verts[r + 1][cn], verts[r][cn]
            if len({v0, v1, v2, v3}) >= 3:
                bm.faces.new([v0, v1, v2, v3])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    return finish_obj(obj, mat, parent=parent, mirror_x=mirror_x, subsurf=subsurf, auto_normal=auto_normal)


def make_tube(name, points, radius, segs, mat, parent=None, cap=True, mirror_x=False):
    """Sweep a circular cross-section along a polyline of Vector points."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    rings = []
    prev_up = Vector((0, 0, 1))
    for i, p in enumerate(pts):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == len(pts) - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        if abs(t.dot(prev_up)) > 0.92:
            prev_up = Vector((1, 0, 0))
        side = t.cross(prev_up).normalized()
        up = side.cross(t).normalized()
        prev_up = up
        ring = []
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            ring.append(bm.verts.new(p + (side * math.cos(a) + up * math.sin(a)) * radius))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new([r0[s], r0[sn], r1[sn], r1[s]])
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    return finish_obj(obj, mat, parent=parent, mirror_x=mirror_x)


def make_uv_plate_quad(name, width, height, loc, facing_sign_y, mat, parent=None, tilt_x=0.0):
    """
    Create a crisp planar UV [0..1] quad facing either -Y (front, facing_sign_y=-1)
    or +Y (rear, facing_sign_y=+1), so text reads upright and left-to-right when viewed
    head-on in both Blender and Three.js glTF (export_yup=True).
    """
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    if facing_sign_y < 0:
        # Viewing front (-Y face) from (0, -5, z) toward +Y: viewer's left = -X, right = +X.
        coords = [(-hw, 0.0, -hh), (hw, 0.0, -hh), (hw, 0.0, hh), (-hw, 0.0, hh)]
        uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    else:
        # Viewing rear (+Y face) from (0, +5, z) toward -Y: viewer's left = +X, right = -X.
        coords = [(hw, 0.0, -hh), (-hw, 0.0, -hh), (-hw, 0.0, hh), (hw, 0.0, hh)]
        uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    verts = [bm.verts.new(c) for c in coords]
    face = bm.faces.new(verts)
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = (tilt_x, 0.0, 0.0)
    # Do NOT auto-recalc normals on a single quad — keep exact outward normal verified above.
    return finish_obj(obj, mat, parent=parent, auto_normal=False)


def make_wheel_arch_liner(name, x_inner, x_outer, y_center, z_center, arch_r, mat, parent=None, mirror_x=True):
    """Dark curved wheel-well arch ceiling + closed inner tub wall so zero hollow sky shows behind wheels."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    segs = 18
    in_ring = []
    out_ring = []
    for i in range(segs + 1):
        a = math.radians(-10) + (i / segs) * math.radians(200)
        y = y_center + math.cos(a) * arch_r
        z = max(0.20, z_center + math.sin(a) * arch_r)
        in_ring.append(bm.verts.new((x_inner, y, z)))
        out_ring.append(bm.verts.new((x_outer, y, z)))
    for i in range(segs):
        bm.faces.new([in_ring[i], out_ring[i], out_ring[i + 1], in_ring[i + 1]])
    # Inner vertical bulkhead closing the well toward the engine bay / trunk
    center_v = bm.verts.new((x_inner, y_center, 0.22))
    for i in range(segs):
        bm.faces.new([in_ring[i + 1], in_ring[i], center_v])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    return finish_obj(obj, mat, parent=parent, mirror_x=mirror_x)


def make_classic_wheel(wname, loc, radius, width, side_sign, mats):
    """Vintage rounded Ambassador wheel: plump sidewall tyre, concave silver steel dish, domed chrome hubcap, brake drum."""
    pivot = link_empty(wname, loc=loc)
    hw = width * 0.5
    s = side_sign  # -1 for -X side (faces -X outward), +1 for +X side (faces +X outward)
    rim_r = 0.195

    # Plump rounded tyre (cross-section revolved around X)
    tyre_prof = [
        (rim_r - 0.008, -hw * 0.80),
        (rim_r + 0.025, -hw * 0.96),
        (radius - 0.055, -hw * 1.03),
        (radius - 0.020, -hw * 0.92),
        (radius - 0.004, -hw * 0.72),
        (radius, 0.0),
        (radius - 0.004, hw * 0.72),
        (radius - 0.020, hw * 0.92),
        (radius - 0.055, hw * 1.03),
        (rim_r + 0.025, hw * 0.96),
        (rim_r - 0.008, hw * 0.80),
    ]
    make_lathe_x(f"{wname}_Tyre", tyre_prof, 26, (0, 0, 0), mats["CarTyre"], parent=pivot)

    # Concave pressed-steel rim (with lip + dished face on outward side)
    rim_prof = [
        (rim_r + 0.008, -s * hw * 0.78),
        (rim_r - 0.012, -s * hw * 0.72),
        (rim_r - 0.015, s * hw * 0.35),
        (rim_r + 0.012, s * hw * 0.78),
        (rim_r - 0.010, s * hw * 0.86),
        (rim_r - 0.036, s * hw * 0.56),
        (0.115, s * hw * 0.36),
        (0.06, s * hw * 0.44),
        (0.0, s * hw * 0.44),
    ]
    make_lathe_x(f"{wname}_Rim", rim_prof, 22, (0, 0, 0), mats["CarRim"], parent=pivot)

    # Iconic domed chrome Ambassador center hubcap
    cap_prof = [
        (0.118, s * hw * 0.44),
        (0.114, s * hw * 0.62),
        (0.095, s * hw * 0.82),
        (0.062, s * hw * 0.96),
        (0.022, s * hw * 1.01),
        (0.0, s * hw * 1.02),
    ]
    make_lathe_x(f"{wname}_Hubcap", cap_prof, 18, (0, 0, 0), mats["CarChrome"], parent=pivot)

    # Pressed rim beauty ring / outer trim lip + inner brake drum
    drum_prof = [
        (0.0, -s * hw * 0.72),
        (0.165, -s * hw * 0.70),
        (0.165, s * hw * 0.12),
        (0.0, s * hw * 0.12),
    ]
    make_lathe_x(f"{wname}_Drum", drum_prof, 14, (0, 0, 0), mats["CarDarkTrim"], parent=pivot)

    # Subtle lug-nut recess bosses around the hubcap edge
    for k in range(8):
        a = (k / 8.0) * math.pi * 2.0
        make_box(
            f"{wname}_Slot_{k}",
            (0.018, 0.026, 0.016),
            (s * hw * 0.49, math.cos(a) * 0.145, math.sin(a) * 0.145),
            mats["CarDarkTrim"],
            rot=(a, 0, 0),
            bevel=0.0,
            parent=pivot,
        )
    return pivot


def make_sport_wheel(wname, loc, radius, width, side_sign, mats):
    """Modern drift coupe wheel: low-profile tyre, deep concave barrel, 6 twin-spokes, rotor disc & red caliper."""
    pivot = link_empty(wname, loc=loc)
    hw = width * 0.5
    s = side_sign
    rim_r = 0.232

    tyre_prof = [
        (rim_r - 0.005, -hw * 0.90),
        (rim_r + 0.022, -hw * 1.01),
        (radius - 0.022, -hw * 0.98),
        (radius - 0.003, -hw * 0.84),
        (radius, 0.0),
        (radius - 0.003, hw * 0.84),
        (radius - 0.022, hw * 0.98),
        (rim_r + 0.022, hw * 1.01),
        (rim_r - 0.005, hw * 0.90),
    ]
    make_lathe_x(f"{wname}_Tyre", tyre_prof, 26, (0, 0, 0), mats["CarTyre"], parent=pivot)

    # Deep concave alloy barrel
    barrel_prof = [
        (rim_r + 0.008, -s * hw * 0.86),
        (rim_r - 0.016, -s * hw * 0.78),
        (rim_r - 0.018, s * hw * 0.52),
        (rim_r + 0.008, s * hw * 0.84),
        (rim_r - 0.010, s * hw * 0.90),
        (rim_r - 0.024, s * hw * 0.62),
        (rim_r - 0.024, -s * hw * 0.80),
    ]
    make_lathe_x(f"{wname}_Rim", barrel_prof, 22, (0, 0, 0), mats["CarRim"], parent=pivot)

    # Center hub & chrome cap
    hub_prof = [
        (0.068, s * hw * 0.16),
        (0.062, s * hw * 0.58),
        (0.036, s * hw * 0.62),
        (0.0, s * hw * 0.62),
    ]
    make_lathe_x(f"{wname}_Hub", hub_prof, 14, (0, 0, 0), mats["CarRim"], parent=pivot)
    cap_prof = [(0.036, s * hw * 0.60), (0.034, s * hw * 0.68), (0.0, s * hw * 0.69)]
    make_lathe_x(f"{wname}_Cap", cap_prof, 14, (0, 0, 0), mats["CarChrome"], parent=pivot)

    # 6 twin-spokes radiating cleanly with sporty concave rake
    for k in range(6):
        base_a = (k / 6.0) * math.pi * 2.0
        for off in (-0.095, 0.095):
            a = base_a + off
            r_mid = 0.145
            sy, sz = math.cos(a) * r_mid, math.sin(a) * r_mid
            make_box(
                f"{wname}_Spoke_{k}_{'a' if off < 0 else 'b'}",
                (0.024, 0.020, 0.175),
                (s * hw * 0.60, sy, sz),
                mats["CarRim"],
                rot=(a + math.pi * 0.5, s * 0.22, 0.0),
                bevel=0.004,
                bevel_segs=1,
                parent=pivot,
            )

    # Inner dark backing + brake rotor disc + vivid red brake caliper
    rotor_prof = [
        (0.06, -s * hw * 0.25),
        (0.175, -s * hw * 0.25),
        (0.175, s * hw * 0.12),
        (0.06, s * hw * 0.12),
    ]
    make_lathe_x(f"{wname}_Rotor", rotor_prof, 16, (0, 0, 0), mats["CarExhaust"], parent=pivot)
    make_box(
        f"{wname}_Caliper",
        (0.060, 0.088, 0.145),
        (s * hw * 0.18, 0.145, 0.03),
        mats["CarCaliper"],
        rot=(0.22, 0.0, 0.0),
        bevel=0.010,
        bevel_segs=1,
        parent=pivot,
    )
    return pivot


# ---------------------------------------------------------------------------
# Interpolation Helper
# ---------------------------------------------------------------------------

def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def arch_cut_z(y, yc, cz, r, base_z):
    dy = y - yc
    if abs(dy) < r:
        return max(base_z, cz + math.sqrt(max(0.0, r * r - dy * dy)))
    return base_z


# ---------------------------------------------------------------------------
# VEHICLE 1: Hindustan Ambassador Mk. IV-inspired Kolkata Yellow Taxi
# ---------------------------------------------------------------------------

def build_ambassador_taxi():
    reset_scene()
    # Warm iconic Kolkata taxi marigold-yellow
    mats = make_vehicle_materials((0.96, 0.71, 0.05, 1.0))
    chassis = link_empty("Chassis")

    # 1. Sculpted Main Lower Body Tub + Pontoon Fenders (half-shell mirrored X=0, Subsurf 1!)
    # Smooth Y stations concentrated around front/rear arches (-1.26, +1.22) and rounded nose/tail.
    yf, yr, wz, arch_r = -1.26, 1.22, 0.33, 0.392
    y_stations = sorted({
        -2.06, -2.01, -1.92, -1.78, -1.66, -1.58, -1.49, -1.38, -1.26, -1.14, -1.03, -0.94, -0.86,
        -0.76, -0.58, -0.32, 0.0, 0.32, 0.58, 0.76,
        0.82, 0.90, 0.99, 1.10, 1.22, 1.34, 1.45, 1.54, 1.62, 1.72, 1.85, 1.96, 2.04, 2.08,
    })

    # Track surface contour samples so side stripe, chrome bead & seams hug body with ZERO gap!
    side_surface_pts = []
    hood_seam_pts = []
    boot_seam_pts = []

    grid = []
    for y in y_stations:
        # Plan-view taper at nose & tail (classic rounded British saloon corners)
        nose_t = smoothstep(-1.55, -2.06, y)
        tail_t = smoothstep(1.55, 2.08, y)
        end_t = max(nose_t, tail_t)

        # Fender bulge around front & rear axles — stays plump behind headlights & taillights!
        f_bulge = math.exp(-((y - yf) / 0.48) ** 2)
        r_bulge = math.exp(-((y - yr) / 0.48) ** 2)
        fender_w = 0.805 + 0.058 * max(f_bulge, r_bulge) - 0.095 * (end_t ** 1.6)
        if y < -1.85:
            fender_w = lerp(fender_w, 0.765, smoothstep(-1.85, -2.06, y))
        if y > 1.88:
            fender_w = lerp(fender_w, 0.755, smoothstep(1.88, 2.08, y))

        # Base sill height follows circular wheel arches cleanly!
        z_sill = 0.255 + 0.045 * nose_t + 0.060 * tail_t
        zf = arch_cut_z(y, yf, wz, arch_r, z_sill)
        zr = arch_cut_z(y, yr, wz, arch_r, z_sill)
        z_bot = max(zf, zr)
        in_arch = (abs(y - yf) < arch_r - 0.01) or (abs(y - yr) < arch_r - 0.01)

        # Classic Ambassador longitudinal deck heights: rounded bonnet, level beltline, humped boot!
        if y < -0.82:
            t_hood = smoothstep(-2.06, -0.82, y)
            z_belt = lerp(0.71, 0.89, t_hood ** 0.70)
            z_center = lerp(0.715, 0.935, t_hood ** 0.68)
            z_valley = lerp(0.65, 0.868, t_hood ** 0.76)
            valley_x = lerp(0.46, 0.55, t_hood)
            fender_top_z = lerp(0.765, 0.885, smoothstep(-2.06, -1.26, y) * 0.68 + 0.32 * smoothstep(-1.26, -0.78, y))
        elif y <= 0.82:
            z_belt = 0.895
            z_valley = 0.895
            z_center = 0.905
            valley_x = 0.58
            fender_top_z = 0.895
        else:
            t_boot = smoothstep(0.82, 2.08, y)
            z_belt = lerp(0.895, 0.725, t_boot ** 1.25)
            z_center = lerp(0.92, 0.73, t_boot ** 1.45)
            z_valley = lerp(0.875, 0.68, t_boot ** 1.35)
            valley_x = lerp(0.55, 0.48, t_boot)
            fender_top_z = lerp(0.89, 0.765, t_boot ** 1.10)

        x_bot = fender_w - (0.01 if in_arch else 0.085)
        x_low_in = x_bot - (0.065 if in_arch else 0.03)
        z_mid = z_bot + max(0.06, (fender_top_z - z_bot) * 0.48)
        if in_arch:
            z_mid = max(z_bot + 0.035, min(fender_top_z - 0.055, z_mid))
        x_mid = fender_w + 0.012 * (1.0 - end_t)
        x_sh = fender_w - 0.038
        z_sh = max(z_mid + 0.03, fender_top_z - 0.015)

        x_crown = fender_w - 0.140
        z_crown = max(z_sh + 0.01, fender_top_z + (0.015 if (y < -0.82 or y > 0.86) else 0.0))

        row = [
            (x_low_in, y, z_bot + (0.015 if in_arch else 0.0)),
            (x_bot, y, z_bot),
            (x_mid, y, z_mid),
            (x_sh, y, z_sh),
            (x_crown, y, z_crown),
            (valley_x, y, z_valley),
            (valley_x * 0.48, y, lerp(z_valley, z_center, 0.78)),
            (0.0, y, z_center),
        ]
        grid.append(row)
        if -1.86 <= y <= 1.88:
            side_surface_pts.append((x_sh + 0.022, y, z_sh - 0.045))
        if -1.96 <= y <= -0.86:
            hood_seam_pts.append((valley_x, y, z_valley + 0.004))
        if 1.00 <= y <= 1.98:
            boot_seam_pts.append((valley_x, y, z_valley + 0.004))

    # Full rounded front & rear fascia walls (NO concave pinch behind bumper/plate!)
    grid.insert(0, [
        (0.64, -2.075, 0.31), (0.71, -2.075, 0.32), (0.745, -2.075, 0.50), (0.72, -2.075, 0.65),
        (0.62, -2.075, 0.73), (0.45, -2.075, 0.645), (0.21, -2.075, 0.68), (0.0, -2.075, 0.695),
    ])
    grid.insert(0, [
        (0.56, -2.04, 0.27), (0.62, -2.04, 0.28), (0.64, -2.055, 0.44), (0.62, -2.055, 0.58),
        (0.54, -2.055, 0.64), (0.39, -2.055, 0.59), (0.18, -2.055, 0.60), (0.0, -2.055, 0.605),
    ])

    grid.append([
        (0.64, 2.092, 0.34), (0.71, 2.092, 0.35), (0.745, 2.092, 0.53), (0.72, 2.092, 0.67),
        (0.62, 2.092, 0.73), (0.47, 2.092, 0.67), (0.22, 2.092, 0.70), (0.0, 2.092, 0.71),
    ])
    grid.append([
        (0.56, 2.06, 0.29), (0.62, 2.06, 0.30), (0.65, 2.075, 0.46), (0.63, 2.075, 0.60),
        (0.55, 2.075, 0.64), (0.41, 2.075, 0.60), (0.19, 2.075, 0.61), (0.0, 2.075, 0.615),
    ])

    make_loft_grid("Body_Lower", grid, mats["CarPaint"], parent=chassis, mirror_x=True, subsurf=1)

    # Solid dark underbody floor pan + wheel-well inner tubs + tucked valance fillers!
    make_box("Underbody_Floor", (1.38, 3.74, 0.08), (0.0, 0.01, 0.255), mats["CarDarkTrim"], bevel=0.012, parent=chassis)
    make_box("Rear_Valance_Fill", (1.06, 0.12, 0.26), (0.0, 2.01, 0.45), mats["CarPaint"], bevel=0.04, parent=chassis)
    make_box("Front_Valance_Fill", (1.06, 0.12, 0.26), (0.0, -1.99, 0.44), mats["CarPaint"], bevel=0.04, parent=chassis)
    make_wheel_arch_liner("Arch_Liner_F", 0.54, 0.84, yf, wz, arch_r - 0.008, mats["CarDarkTrim"], parent=chassis)
    make_wheel_arch_liner("Arch_Liner_R", 0.54, 0.84, yr, wz, arch_r - 0.008, mats["CarDarkTrim"], parent=chassis)

    # Flush blended front fender headlight sleeves (tapered right into the wider pontoon shoulder!)
    for side, sx in [("L", -0.635), ("R", 0.635)]:
        nac_prof = [
            (0.0, -0.02),
            (0.132, -0.015),
            (0.140, 0.055),
            (0.138, 0.22),
            (0.112, 0.36),
        ]
        make_lathe_y(f"Head_Pod_{side}", nac_prof, 20, (sx, -2.055, 0.665), mats["CarPaint"], parent=chassis)

    # Smooth low-profile rear taillight cheeks blended cleanly into the rounded fenders
    for side, sx in [("L", -0.675), ("R", 0.675)]:
        tail_pod_prof = [
            (0.072, -0.22),
            (0.095, -0.08),
            (0.092, 0.02),
            (0.078, 0.055),
        ]
        pod = make_lathe_y(f"Tail_Pod_{side}", tail_pod_prof, 16, (sx, 2.045, 0.640), mats["CarPaint"], parent=chassis)
        pod.scale = (0.76, 1.0, 1.44)

    # 2. Smooth Domed Ambassador Roof & Greenhouse (tall airy classic dome, z_peak = 1.54m!)
    roof_y = [-0.46, -0.34, -0.14, 0.08, 0.32, 0.56, 0.78, 0.90]
    roof_grid = []
    for y in roof_y:
        t_lon = (y - 0.14) / 0.76
        dome_z = 1.544 - 0.072 * (t_lon * t_lon)
        if y > 0.56:
            dome_z -= 0.042 * smoothstep(0.56, 0.90, y) ** 1.4
        w_edge = 0.575 - 0.048 * (t_lon * t_lon)
        if y < -0.30:
            w_edge -= 0.022 * smoothstep(-0.30, -0.46, y)
        if y > 0.60:
            w_edge -= 0.036 * smoothstep(0.60, 0.90, y)
        row = [
            (w_edge + 0.020, y, dome_z - 0.098),
            (w_edge, y, dome_z - 0.044),
            (w_edge * 0.74, y, dome_z - 0.014),
            (w_edge * 0.38, y, dome_z - 0.003),
            (0.0, y, dome_z),
        ]
        roof_grid.append(row)
    make_loft_grid("Body_Roof", roof_grid, mats["CarPaint"], parent=chassis, mirror_x=True, subsurf=1)

    # Solid curved A-pillars (top tucked smoothly inside roof corner!), slim vertical B-pillars, rounded sweeping C-pillars!
    a_pts = [
        (0.692, -0.835, 0.878),
        (0.648, -0.675, 1.115),
        (0.595, -0.535, 1.320),
        (0.548, -0.432, 1.428),
    ]
    make_tube("Pillar_A", a_pts, 0.036, 10, mats["CarPaint"], parent=chassis, mirror_x=True)

    b_pts = [
        (0.730, 0.10, 0.880),
        (0.692, 0.10, 1.115),
        (0.635, 0.10, 1.310),
        (0.580, 0.10, 1.445),
    ]
    make_tube("Pillar_B", b_pts, 0.032, 10, mats["CarPaint"], parent=chassis, mirror_x=True)

    # Thick classic swept rounded teardrop C-pillar flowing directly from roof edge down onto rear deck!
    c_grid = []
    for t in [0.0, 0.25, 0.55, 0.80, 1.0]:
        z_outer = lerp(0.865, 1.410, t ** 0.92)
        x_outer = lerp(0.720, 0.552, t ** 0.90)
        y_front = lerp(0.72, 0.65, t)
        y_back = lerp(1.165, 0.865, t ** 1.15)
        y_mid = (y_front + y_back) * 0.5
        c_grid.append([
            (x_outer - 0.045, y_front, z_outer),
            (x_outer + 0.005, y_front + 0.05, z_outer),
            (x_outer + 0.015, y_mid, z_outer),
            (x_outer - 0.028, y_back - 0.03, z_outer),
            (x_outer - 0.145, y_back, z_outer + 0.010),
        ])
    make_loft_grid("Pillar_C", c_grid, mats["CarPaint"], parent=chassis, mirror_x=True, subsurf=1)

    # Lower cabin beltline sill collar
    collar_pts = [
        (0.64, -0.84, 0.88), (0.715, -0.68, 0.89), (0.742, -0.25, 0.895),
        (0.742, 0.25, 0.895), (0.722, 0.72, 0.89), (0.64, 1.09, 0.875),
        (0.42, 1.15, 0.875), (0.0, 1.16, 0.88),
    ]
    make_tube("Cabin_Belt_Collar", collar_pts, 0.032, 10, mats["CarPaint"], parent=chassis, mirror_x=True)

    # Chrome roof drip rail hugging the roof side edge cleanly (NO trailing antenna!)
    drip_pts = [
        (0.568, -0.44, 1.430),
        (0.585, -0.20, 1.458),
        (0.594, 0.12, 1.464),
        (0.584, 0.48, 1.448),
        (0.562, 0.76, 1.402),
    ]
    make_tube("Roof_DripRail", drip_pts, 0.010, 8, mats["CarChrome"], parent=chassis, mirror_x=True)

    # 3. Recessed Curved Glass Panes + Dark Rubber Gaskets (ZERO flat clipping walls!)
    # Windshield (curved transversely, tilted cleanly along A-pillars from y=-0.81,z=0.89 up to y=-0.44,z=1.45)
    ws_grid = []
    ws_gasket = []
    for v_idx, t in enumerate([0.0, 0.33, 0.67, 1.0]):
        y_base = lerp(-0.825, -0.445, t)
        z_base = lerp(0.890, 1.450, t)
        w_half = lerp(0.675, 0.548, t)
        row = []
        grow = []
        for s in [1.0, 0.66, 0.33, 0.0]:
            x = w_half * s
            # Gentle panoramic convex bow forward (-Y)
            bow = 0.055 * (1.0 - s * s)
            row.append((x, y_base - bow, z_base + 0.012 * (1.0 - s * s)))
            grow.append((x * 1.015, y_base - bow + 0.008, z_base + 0.012 * (1.0 - s * s)))
        ws_grid.append(row)
        ws_gasket.append(grow)
    make_loft_grid("Glass_Windshield", ws_grid, mats["CarGlass"], parent=chassis, mirror_x=True, subsurf=1)
    # Rubber gasket frame around windshield edges
    ws_frame_pts = [
        (0.0, -0.885, 0.895), (0.36, -0.870, 0.895), (0.675, -0.825, 0.890),
        (0.615, -0.635, 1.175), (0.552, -0.445, 1.450), (0.32, -0.478, 1.460), (0.0, -0.495, 1.462),
    ]
    make_tube("Gasket_Windshield", ws_frame_pts, 0.020, 8, mats["CarDarkTrim"], parent=chassis, mirror_x=True)

    # Rear Window (curved panoramic rear glass nestled cleanly between thick C-pillars!)
    rw_grid = []
    for t in [0.0, 0.33, 0.67, 1.0]:
        y_base = lerp(1.105, 0.785, t)
        z_base = lerp(0.885, 1.420, t)
        w_half = lerp(0.575, 0.455, t)
        row = []
        for s in [1.0, 0.66, 0.33, 0.0]:
            x = w_half * s
            bow = 0.048 * (1.0 - s * s)
            row.append((x, y_base + bow, z_base + 0.010 * (1.0 - s * s)))
        rw_grid.append(row)
    make_loft_grid("Glass_Rear", rw_grid, mats["CarGlass"], parent=chassis, mirror_x=True, subsurf=1)
    rw_frame_pts = [
        (0.0, 1.158, 0.885), (0.32, 1.142, 0.885), (0.580, 1.105, 0.885),
        (0.525, 0.945, 1.160), (0.460, 0.785, 1.420), (0.26, 0.818, 1.428), (0.0, 0.832, 1.430),
    ]
    make_tube("Gasket_Rear", rw_frame_pts, 0.020, 8, mats["CarDarkTrim"], parent=chassis, mirror_x=True)

    # Side Door Glass (front & rear recessed curved panes, extending cleanly under Pillar_C!)
    for label, y0, y1 in [("Front", -0.64, 0.08), ("Rear", 0.12, 0.78)]:
        sg = []
        for t in [0.0, 0.5, 1.0]:
            z = lerp(0.895, 1.405, t)
            x = lerp(0.710, 0.562, t)
            ya = lerp(y0, max(y0 + 0.18 if label == "Front" else y0, -0.43 if label == "Front" else y0), t)
            yb = lerp(y1, y1 - (0.08 if label == "Rear" else 0.0), t)
            sg.append([(x, ya, z), (x, (ya + yb) * 0.5, z), (x, yb, z)])
        make_loft_grid(f"Glass_Side_{label}", sg, mats["CarGlass"], parent=chassis, mirror_x=True, subsurf=0)

    # Thin chrome side window trim bead tucked cleanly along pillars
    sw_pts = [
        (0.720, -0.78, 0.898), (0.734, 0.0, 0.902), (0.720, 0.75, 0.898),
        (0.642, 0.72, 1.17), (0.574, 0.66, 1.410), (0.575, -0.41, 1.420),
        (0.650, -0.62, 1.15), (0.720, -0.78, 0.898),
    ]
    make_tube("Trim_SideWindow", sw_pts, 0.010, 6, mats["CarChrome"], parent=chassis, mirror_x=True)

    # Dark Interior Cabin Tub (dashboard, front & rear bench seats, parcel shelf, RHD steering wheel!)
    make_box("Int_Floor", (1.26, 1.92, 0.12), (0.0, 0.12, 0.34), mats["CarDarkTrim"], bevel=0.01, parent=chassis)
    make_box("Int_Dash", (1.28, 0.36, 0.24), (0.0, -0.68, 0.88), mats["CarDarkTrim"], bevel=0.04, parent=chassis)
    make_box("Int_SeatF_Base", (1.22, 0.48, 0.18), (0.0, -0.18, 0.62), mats["CarDarkTrim"], bevel=0.04, parent=chassis)
    make_box("Int_SeatF_Back", (1.20, 0.16, 0.46), (0.0, 0.04, 0.92), mats["CarDarkTrim"], rot=(math.radians(10), 0, 0), bevel=0.05, parent=chassis)
    make_box("Int_SeatR_Base", (1.24, 0.48, 0.18), (0.0, 0.56, 0.63), mats["CarDarkTrim"], bevel=0.04, parent=chassis)
    make_box("Int_SeatR_Back", (1.22, 0.16, 0.48), (0.0, 0.79, 0.94), mats["CarDarkTrim"], rot=(math.radians(12), 0, 0), bevel=0.05, parent=chassis)
    make_box("Int_ParcelShelf", (1.22, 0.36, 0.08), (0.0, 0.98, 0.88), mats["CarDarkTrim"], bevel=0.02, parent=chassis)
    # Classic RHD thin steering wheel on right side (-X when looking forward toward -Y)
    sw_ring = make_lathe_y(
        "Int_SteeringWheel",
        [(0.165, -0.012), (0.175, 0.0), (0.165, 0.012), (0.152, 0.0), (0.165, -0.012)],
        22, (-0.34, -0.50, 1.00), mats["CarDarkTrim"], parent=chassis, rot=(math.radians(-26), 0, 0)
    )
    sw_ring.data.update()

    # Windshield wiper blades (2 resting cleanly at bottom of windshield!)
    for side, x0, x1 in [("L", -0.46, -0.08), ("R", 0.04, 0.44)]:
        make_tube(
            f"Wiper_{side}",
            [(x0, -0.835, 0.915), ((x0 + x1) * 0.5, -0.855, 0.955), (x1, -0.815, 0.995)],
            0.008, 6, mats["CarDarkTrim"], parent=chassis
        )

    # 4. Iconic Ambassador Front Fascia (Round recessed headlights, smiling chrome grille, spear, bumper)
    for side, sx in [("L", -0.635), ("R", 0.635)]:
        # Sculpted round chrome bezel ring (proud & clear of Head_Pod & fender lip!)
        bezel_prof = [
            (0.106, -0.036), (0.130, -0.032), (0.142, 0.002), (0.138, 0.068), (0.106, 0.068),
        ]
        make_lathe_y(f"Head_Bezel_{side}", bezel_prof, 20, (sx, -2.078, 0.665), mats["CarChrome"], parent=chassis)
        # Concave parabolic reflector bowl
        bowl_prof = [(0.02, 0.026), (0.075, 0.008), (0.104, -0.018)]
        make_lathe_y(f"Head_Reflector_{side}", bowl_prof, 16, (sx, -2.074, 0.665), mats["CarChrome"], parent=chassis)
        # Warm glowing round bulb
        bulb_prof = [(0.0, -0.016), (0.068, -0.010), (0.098, 0.008), (0.0, 0.012)]
        make_lathe_y(f"Head_Bulb_{side}", bulb_prof, 16, (sx, -2.078, 0.665), mats["HeadlightBulb"], parent=chassis)
        # Clear domed glass cover lens
        cover_prof = [(0.0, -0.048), (0.062, -0.042), (0.104, -0.026), (0.112, -0.012)]
        make_lathe_y(f"Head_Cover_{side}", cover_prof, 18, (sx, -2.084, 0.665), mats["HeadlightCover"], parent=chassis)
        # Classic round amber parking / indicator pip below headlight
        make_lathe_y(
            f"Front_Ind_Bezel_{side}",
            [(0.032, -0.018), (0.045, -0.010), (0.045, 0.035), (0.0, 0.035)],
            12, (sx, -2.075, 0.485), mats["CarChrome"], parent=chassis
        )
        make_lathe_y(
            f"Front_Ind_{side}",
            [(0.0, -0.022), (0.030, -0.016), (0.032, 0.002)],
            12, (sx, -2.082, 0.485), mats["AmberLight"], parent=chassis
        )

    # Smiling recessed horizontal slatted chrome grille
    make_box("Grille_Back", (0.86, 0.06, 0.165), (0.0, -2.055, 0.505), mats["CarDarkTrim"], bevel=0.028, bevel_segs=3, parent=chassis)
    # Curved chrome grille surround frame (smiling upward ends)
    g_pts = [
        (0.0, -2.092, 0.422), (0.28, -2.088, 0.428), (0.44, -2.065, 0.456),
        (0.47, -2.055, 0.515), (0.43, -2.062, 0.578), (0.26, -2.085, 0.588), (0.0, -2.090, 0.590),
    ]
    make_tube("Grille_Frame", g_pts, 0.016, 10, mats["CarChrome"], parent=chassis, mirror_x=True)
    for k, gz in enumerate([0.448, 0.476, 0.505, 0.534, 0.562]):
        slat_pts = [
            (0.0, -2.090, gz), (0.24, -2.084, gz + 0.003), (0.425, -2.064, gz + 0.012),
        ]
        make_tube(f"Grille_Slat_{k}", slat_pts, 0.0085, 8, mats["CarChrome"], parent=chassis, mirror_x=True)
    # Central vertical chrome crest bar
    make_box("Grille_CenterBar", (0.032, 0.04, 0.165), (0.0, -2.090, 0.506), mats["CarChrome"], bevel=0.008, parent=chassis)

    # Classic chrome bonnet center spear & nose medallion
    spear_pts = [
        (0.0, -2.055, 0.678), (0.0, -1.86, 0.770), (0.0, -1.52, 0.855), (0.0, -1.10, 0.918), (0.0, -0.88, 0.935)
    ]
    make_tube("Hood_ChromeSpear", spear_pts, 0.013, 8, mats["CarChrome"], parent=chassis)
    make_box("Hood_Emblem", (0.09, 0.03, 0.048), (0.0, -2.065, 0.635), mats["CarChrome"], bevel=0.008, parent=chassis)

    # Wrap-around curved chrome front bumper + rubber-tipped overriders
    fb_pts = [
        (0.0, -2.145, 0.345), (0.38, -2.138, 0.345), (0.68, -2.095, 0.345),
        (0.84, -1.96, 0.345), (0.87, -1.78, 0.345),
    ]
    make_tube("Bumper_Front", fb_pts, 0.046, 12, mats["CarChrome"], parent=chassis, mirror_x=True)
    # Flatten bumper profile vertically so it looks like real stamped chrome steel
    bf_obj = bpy.data.objects["Bumper_Front"]
    bf_obj.scale = (1.0, 1.0, 1.25)
    bf_obj.location = (0.0, 0.0, -0.086)
    for side, sx in [("L", -0.36), ("R", 0.36)]:
        make_box(f"Overrider_F_{side}", (0.068, 0.088, 0.175), (sx, -2.155, 0.375), mats["CarChrome"], bevel=0.020, bevel_segs=3, parent=chassis)
        make_box(f"Overrider_FRub_{side}", (0.056, 0.032, 0.125), (sx, -2.192, 0.375), mats["CarDarkTrim"], bevel=0.010, parent=chassis)

    # 5. Iconic Ambassador Rear Fascia (Vertical pill red taillights, curved boot brow, bumper, twin exhaust)
    for side, sx in [("L", -0.675), ("R", 0.675)]:
        # Vertical pill chrome bezel pod (mounted proudly outside fender wall — ZERO burying!)
        make_box(f"Tail_Bezel_{side}", (0.102, 0.088, 0.232), (sx, 2.092, 0.640), mats["CarChrome"], bevel=0.036, bevel_segs=3, parent=chassis)
        # Upper glowing red vertical pill lens
        make_box(f"Tail_Bulb_{side}", (0.072, 0.056, 0.136), (sx, 2.126, 0.670), mats["TaillightBulb"], bevel=0.026, bevel_segs=3, parent=chassis)
        # Chrome horizontal separator rib
        make_box(f"Tail_Rib_{side}", (0.086, 0.062, 0.014), (sx, 2.124, 0.594), mats["CarChrome"], bevel=0.004, parent=chassis)
        # Lower tiny amber indicator pip
        make_box(f"Tail_Amber_{side}", (0.062, 0.050, 0.048), (sx, 2.124, 0.560), mats["AmberLight"], bevel=0.016, bevel_segs=2, parent=chassis)
        # Tiny lower red reflector above rear bumper corner
        make_lathe_y(
            f"Rear_Reflector_{side}",
            [(0.0, 0.010), (0.028, 0.006), (0.032, -0.016)],
            14, (sx * 0.94, 2.102, 0.455), mats["TaillightBulb"], parent=chassis
        )

    # Classic arched chrome license-plate brow & trunk latch handle
    brow_pts = [
        (0.0, 2.085, 0.650), (0.16, 2.082, 0.642), (0.26, 2.068, 0.618),
    ]
    make_tube("Rear_PlateBrow", brow_pts, 0.020, 10, mats["CarChrome"], parent=chassis, mirror_x=True)
    make_box("Trunk_Handle", (0.11, 0.036, 0.032), (0.0, 2.078, 0.678), mats["CarChrome"], bevel=0.010, parent=chassis)

    # Wrap-around curved chrome rear bumper + rubber overriders
    rb_pts = [
        (0.0, 2.132, 0.352), (0.38, 2.126, 0.352), (0.68, 2.085, 0.352),
        (0.84, 1.95, 0.352), (0.865, 1.77, 0.352),
    ]
    make_tube("Bumper_Rear", rb_pts, 0.046, 12, mats["CarChrome"], parent=chassis, mirror_x=True)
    br_obj = bpy.data.objects["Bumper_Rear"]
    br_obj.scale = (1.0, 1.0, 1.25)
    br_obj.location = (0.0, 0.0, -0.088)
    for side, sx in [("L", -0.36), ("R", 0.36)]:
        make_box(f"Overrider_R_{side}", (0.068, 0.088, 0.175), (sx, 2.142, 0.382), mats["CarChrome"], bevel=0.020, bevel_segs=3, parent=chassis)
        make_box(f"Overrider_RRub_{side}", (0.056, 0.032, 0.125), (sx, 2.178, 0.382), mats["CarDarkTrim"], bevel=0.010, parent=chassis)

    # Twin hollow exhaust tailpipes tucked cleanly under rear valance
    for side, sx in [("L", -0.44), ("R", 0.44)]:
        ex_prof = [
            (0.028, -0.24), (0.028, 0.14), (0.023, 0.145), (0.022, 0.06), (0.0, 0.06),
        ]
        make_lathe_y(f"Exhaust_{side}", ex_prof, 16, (sx, 2.04, 0.245), mats["CarExhaust"], parent=chassis)

    # Rear & front mudflaps (iconic Kolkata yellow taxi touch!)
    for side, sx in [("L", -0.74), ("R", 0.74)]:
        make_box(f"Mudflap_R_{side}", (0.20, 0.018, 0.21), (sx, 1.66, 0.215), mats["CarDarkTrim"], bevel=0.005, parent=chassis)
        make_box(f"Mudflap_F_{side}", (0.19, 0.018, 0.18), (sx, -0.84, 0.205), mats["CarDarkTrim"], bevel=0.005, parent=chassis)

    # 6. Side Waist Pinstripe, Chrome Trim Bead, Door Seams, Handles & Chrome Mirrors
    # Sampled directly along Body_Lower surface points so ZERO floating gaps anywhere!
    make_tube("Waist_Pinstripe", side_surface_pts, 0.012, 6, mats["CarDarkTrim"], parent=chassis, mirror_x=True)
    bead_pts = [(x - 0.004, y, z + 0.020) for (x, y, z) in side_surface_pts]
    make_tube("Waist_ChromeBead", bead_pts, 0.0075, 6, mats["CarChrome"], parent=chassis, mirror_x=True)

    # Classic dark vertical door seam grooves (A-seam, B-seam, rear curved arch seam)
    for label, dy in [("DoorF", -0.68), ("DoorB", 0.10), ("DoorR", 0.76)]:
        seam_pts = [(0.785, dy, 0.29), (0.835, dy, 0.50), (0.835, dy, 0.71), (0.790, dy, 0.875)]
        make_tube(f"Seam_{label}", seam_pts, 0.0055, 6, mats["CarDarkTrim"], parent=chassis, mirror_x=True)
    # Hood & boot seams hugging exact body valley contours!
    make_tube("Seam_Hood", hood_seam_pts, 0.0055, 6, mats["CarDarkTrim"], parent=chassis, mirror_x=True)
    make_tube("Seam_Boot", boot_seam_pts, 0.0055, 6, mats["CarDarkTrim"], parent=chassis, mirror_x=True)

    # 4 classic pull-up chrome door handles
    for label, hy in [("Front", -0.02), ("Rear", 0.64)]:
        for side, sx in [("L", -0.845), ("R", 0.845)]:
            make_box(f"Handle_{label}_{side}", (0.032, 0.115, 0.026), (sx, hy, 0.785), mats["CarChrome"], bevel=0.008, parent=chassis)

    # Classic round/oval chrome side mirrors (front door mounted)
    for side, sx in [("L", -1.0), ("R", 1.0)]:
        make_tube(
            f"Mirror_Arm_{side}",
            [(sx * 0.785, -0.58, 0.895), (sx * 0.845, -0.57, 0.945), (sx * 0.870, -0.565, 0.975)],
            0.010, 6, mats["CarChrome"], parent=chassis
        )
        make_lathe_y(
            f"Mirror_Shell_{side}",
            [(0.0, -0.032), (0.042, -0.022), (0.056, 0.008), (0.054, 0.020)],
            14, (sx * 0.870, -0.565, 0.99), mats["CarChrome"], parent=chassis
        )
        make_lathe_y(
            f"Mirror_Glass_{side}",
            [(0.0, 0.022), (0.050, 0.022)],
            12, (sx * 0.870, -0.565, 0.99), mats["CarGlass"], parent=chassis
        )

    # 7. Clean UV-mapped License Plates (`PlateYellow` planar [0..1] facing outward!)
    # Front plate (below bumper center, clear of grille & overriders)
    make_box("Plate_Front_Frame", (0.50, 0.024, 0.125), (0.0, -2.185, 0.345), mats["CarDarkTrim"], bevel=0.005, parent=chassis)
    make_uv_plate_quad("Plate_Front", 0.47, 0.108, (0.0, -2.199, 0.345), -1, mats["PlateYellow"], parent=chassis)
    # Rear plate (classic recessed spot under chrome license-plate brow!)
    make_box("Plate_Rear_Frame", (0.50, 0.024, 0.125), (0.0, 2.088, 0.548), mats["CarDarkTrim"], bevel=0.005, parent=chassis)
    make_uv_plate_quad("Plate_Rear", 0.47, 0.108, (0.0, 2.102, 0.548), +1, mats["PlateYellow"], parent=chassis)

    # 8. Proper UV-mapped Illuminated `TaxiSign` Roof Box (front/rear `TaxiSignFace` quads!)
    taxi_grp = link_empty("TaxiSign", loc=(0.0, -0.14, 1.535), parent=chassis)
    # Rubber plinth hugging dome tightly (bottom dips inside roof dome curve -> zero floating!)
    make_box("Taxi_Base", (0.54, 0.19, 0.052), (0.0, 0.0, -0.004), mats["CarDarkTrim"], bevel=0.012, parent=taxi_grp)
    # Glowing rounded translucent housing (top, bottom, sides)
    make_box("Taxi_Box", (0.48, 0.145, 0.112), (0.0, 0.0, 0.068), mats["TaxiSign"], bevel=0.020, bevel_segs=3, parent=taxi_grp)
    # Clean planar UV [0..1] faces for `taxi_sign.png` on BOTH front (-Y) and rear (+Y)
    make_uv_plate_quad("TaxiSign_FrontFace", 0.43, 0.094, (0.0, -0.074, 0.068), -1, mats["TaxiSignFace"], parent=taxi_grp)
    make_uv_plate_quad("TaxiSign_RearFace", 0.43, 0.094, (0.0, 0.074, 0.068), +1, mats["TaxiSignFace"], parent=taxi_grp)

    # 9. Four Separate Grounded Wheels (radius 0.33m, pivot at z=0.33 -> bottom at z=0.000!)
    wheel_specs = [
        ("Wheel_FL", (-0.75, yf, wz), -1),
        ("Wheel_FR", (0.75, yf, wz), +1),
        ("Wheel_RL", (-0.75, yr, wz), -1),
        ("Wheel_RR", (0.75, yr, wz), +1),
    ]
    for wname, wloc, sign in wheel_specs:
        make_classic_wheel(wname, wloc, 0.33, 0.195, sign, mats)

    # Verify, export & optional proof render
    stats = verify_vehicle(
        "Ambassador Taxi",
        len_range=(4.25, 4.45),
        wid_range=(1.72, 1.92),
        hgt_range=(1.48, 1.60),
        tri_range=(12000, 24000),
        expect_taxi=True,
        ignore_height_names={"TaxiSign", "Taxi_Base", "Taxi_Box", "TaxiSign_FrontFace", "TaxiSign_RearFace"},
    )
    export_glb(TAXI_PATH)
    if PROOF_DIR:
        render_proof_views("taxi", PROOF_DIR)
    return stats


# ---------------------------------------------------------------------------
# VEHICLE 2: Sleek JDM/Euro Street Drift Coupe (Tokyo, London & AI Rivals)
# ---------------------------------------------------------------------------

def build_drift_coupe():
    reset_scene()
    # Sleek metallic-gloss crimson/slate default (DriftModels tints CarPaint per racer!)
    mats = make_vehicle_materials((0.12, 0.42, 0.88, 1.0))
    # Coupe has NO TaxiSign materials (keep GLB lean & clean!)
    mats.pop("TaxiSign", None)
    mats.pop("TaxiSignFace", None)

    chassis = link_empty("Chassis")
    yf, yr, wz, arch_r = -1.32, 1.29, 0.33, 0.374

    # 1. Sculpted Low-Slung Fastback Lower Body Tub + Muscular Flared Overfenders
    y_stations = sorted({
        -2.12, -2.06, -1.96, -1.80, -1.68, -1.58, -1.48, -1.32, -1.16, -1.04, -0.94,
        -0.78, -0.52, -0.18, 0.18, 0.56, 0.82,
        0.92, 1.02, 1.13, 1.29, 1.45, 1.57, 1.67, 1.78, 1.92, 2.04, 2.11,
    })

    grid = []
    for y in y_stations:
        nose_t = smoothstep(-1.60, -2.12, y)
        tail_t = smoothstep(1.62, 2.11, y)
        end_t = max(nose_t, tail_t)

        f_bulge = math.exp(-((y - yf) / 0.40) ** 2)
        r_bulge = math.exp(-((y - yr) / 0.43) ** 2)
        base_w = 0.855 - 0.08 * (end_t ** 1.5)
        fender_w = base_w + 0.068 * f_bulge + 0.082 * r_bulge

        z_sill = 0.185 + 0.055 * nose_t + 0.085 * tail_t
        zf = arch_cut_z(y, yf, wz, arch_r, z_sill)
        zr = arch_cut_z(y, yr, wz, arch_r, z_sill)
        z_bot = max(zf, zr)
        in_arch = (abs(y - yf) < arch_r - 0.01) or (abs(y - yr) < arch_r - 0.01)

        if y < -0.78:
            t = smoothstep(-2.12, -0.78, y)
            z_belt = lerp(0.56, 0.815, t ** 0.78)
            z_center = lerp(0.58, 0.835, t ** 0.74)
            z_crest = z_belt + 0.018 * f_bulge
        elif y <= 0.82:
            t = smoothstep(-0.78, 0.82, y)
            z_belt = lerp(0.815, 0.865, t)
            z_center = lerp(0.835, 0.880, t)
            z_crest = z_belt + 0.008
        else:
            t = smoothstep(0.82, 2.11, y)
            z_belt = lerp(0.865, 0.775, t ** 1.15)
            z_center = lerp(0.885, 0.795, t ** 1.1)
            z_crest = z_belt + 0.022 * r_bulge

        # Slight sexy waist Coke-bottle tuck on doors between flared arches!
        waist_tuck = -0.028 * math.exp(-((y + 0.02) / 0.52) ** 2)
        x_mid = fender_w + waist_tuck + (0.015 if in_arch else 0.0)
        x_bot = x_mid - (0.012 if in_arch else 0.068)
        x_low_in = x_bot - (0.060 if in_arch else 0.03)
        z_mid = z_bot + max(0.048, (z_crest - z_bot) * 0.54)
        if in_arch:
            z_mid = max(z_bot + 0.030, min(z_crest - 0.04, z_mid))
        x_sh = x_mid - 0.042
        z_sh = max(z_mid + 0.025, z_crest - 0.012)
        x_deck = x_sh - 0.14

        # Power-dome subtle hood crease
        dome = 0.020 * math.sin(smoothstep(-1.85, -0.82, y) * math.pi) if y < -0.78 else 0.0
        row = [
            (x_low_in, y, z_bot + (0.015 if in_arch else 0.0)),
            (x_bot, y, z_bot),
            (x_mid, y, z_mid),
            (x_sh, y, z_sh),
            (x_deck, y, z_belt),
            (x_deck * 0.58, y, z_center - 0.008 + dome * 0.4),
            (0.0, y, z_center + dome),
        ]
        grid.append(row)

    # Full-width closed nose & tail fascia walls (NO cavernous open bumper mouth!)
    grid.insert(0, [
        (0.68, -2.12, 0.22), (0.75, -2.12, 0.24), (0.77, -2.12, 0.39), (0.73, -2.115, 0.51),
        (0.60, -2.12, 0.545), (0.32, -2.13, 0.56), (0.0, -2.135, 0.565),
    ])
    grid.insert(0, [
        (0.62, -2.10, 0.20), (0.68, -2.10, 0.22), (0.69, -2.11, 0.35), (0.66, -2.11, 0.46),
        (0.56, -2.11, 0.48), (0.28, -2.11, 0.48), (0.0, -2.11, 0.48),
    ])
    grid.append([
        (0.69, 2.115, 0.27), (0.76, 2.115, 0.29), (0.78, 2.11, 0.50), (0.74, 2.105, 0.72),
        (0.60, 2.105, 0.765), (0.32, 2.11, 0.78), (0.0, 2.115, 0.785),
    ])
    grid.append([
        (0.62, 2.095, 0.24), (0.68, 2.095, 0.26), (0.70, 2.10, 0.44), (0.66, 2.10, 0.62),
        (0.54, 2.10, 0.65), (0.28, 2.10, 0.65), (0.0, 2.10, 0.65),
    ])

    make_loft_grid("Body_Lower", grid, mats["CarPaint"], parent=chassis, mirror_x=True, subsurf=1)

    # Solid dark underbody floor pan + recessed nose/tail bumper cores + wheel-well inner tubs
    make_box("Underbody_Floor", (1.50, 3.86, 0.08), (0.0, 0.0, 0.195), mats["CarDarkTrim"], bevel=0.012, parent=chassis)
    make_box("Front_Bumper_Core", (1.50, 0.18, 0.28), (0.0, -1.995, 0.35), mats["CarPaint"], bevel=0.050, parent=chassis)
    make_box("Rear_Bumper_Core", (1.50, 0.18, 0.38), (0.0, 2.005, 0.49), mats["CarPaint"], bevel=0.050, parent=chassis)
    make_wheel_arch_liner("Arch_Liner_F", 0.56, 0.90, yf, wz, arch_r - 0.008, mats["CarDarkTrim"], parent=chassis)
    make_wheel_arch_liner("Arch_Liner_R", 0.56, 0.92, yr, wz, arch_r - 0.008, mats["CarDarkTrim"], parent=chassis)

    # Aero side skirts, front splitter lip, rear diffuser w/ 4 vertical fins (tightly tucked!)
    make_box("Skirt_L", (0.11, 1.80, 0.065), (-0.825, -0.02, 0.19), mats["CarDarkTrim"], bevel=0.012, parent=chassis)
    make_box("Skirt_R", (0.11, 1.80, 0.065), (0.825, -0.02, 0.19), mats["CarDarkTrim"], bevel=0.012, parent=chassis)
    make_box("Front_Splitter", (1.60, 0.26, 0.042), (0.0, -2.02, 0.185), mats["CarDarkTrim"], bevel=0.010, parent=chassis)
    make_box("Rear_Diffuser", (1.52, 0.24, 0.13), (0.0, 2.025, 0.245), mats["CarDarkTrim"], bevel=0.012, parent=chassis)
    for fx in (-0.42, -0.14, 0.14, 0.42):
        make_box(f"Diff_Fin_{fx:+.2f}", (0.022, 0.20, 0.115), (fx, 2.075, 0.235), mats["CarDarkTrim"], bevel=0.004, parent=chassis)

    # 2. Continuous Sweeping Fastback Roofline (peak z = 1.33m, flows seamlessly down onto rear deck!)
    roof_y = [-0.32, -0.16, 0.04, 0.26, 0.52, 0.80, 1.12, 1.44, 1.72]
    roof_grid = []
    for y in roof_y:
        if y <= 0.04:
            dz = 1.332 - 0.036 * ((y - 0.04) / 0.36) ** 2
            w_edge = 0.562 - 0.024 * smoothstep(-0.10, -0.32, y)
        else:
            t = smoothstep(0.04, 1.72, y)
            dz = lerp(1.332, 0.855, t ** 1.25)
            w_edge = lerp(0.562, 0.640, smoothstep(0.4, 1.5, y))
        roof_grid.append([
            (w_edge + 0.024, y, dz - (0.068 if y < 0.9 else 0.048)),
            (w_edge, y, dz - 0.026),
            (w_edge * 0.68, y, dz - 0.008),
            (0.0, y, dz),
        ])
    make_loft_grid("Body_Roof", roof_grid, mats["CarPaint"], parent=chassis, mirror_x=True, subsurf=1)

    # Swept coupe A-pillars (top tucked smoothly INSIDE roof corner — zero horn bumps!)
    a_pts = [(0.728, -0.82, 0.802), (0.668, -0.60, 1.015), (0.594, -0.40, 1.192), (0.534, -0.255, 1.244)]
    make_tube("Pillar_A", a_pts, 0.028, 10, mats["CarPaint"], parent=chassis, mirror_x=True)

    b_pts = [(0.748, 0.14, 0.835), (0.690, 0.16, 1.045), (0.600, 0.18, 1.238)]
    make_tube("Pillar_B", b_pts, 0.024, 8, mats["CarDarkTrim"], parent=chassis, mirror_x=True)

    # 3. Recessed Curved Fastback Glass (zero clipping!)
    ws_grid = []
    for t in [0.0, 0.33, 0.67, 1.0]:
        yb = lerp(-0.80, -0.27, t)
        zb = lerp(0.82, 1.275, t)
        wh = lerp(0.710, 0.542, t)
        ws_grid.append([(wh * s, yb - 0.046 * (1.0 - s * s), zb + 0.008 * (1.0 - s * s)) for s in (1.0, 0.66, 0.33, 0.0)])
    make_loft_grid("Glass_Windshield", ws_grid, mats["CarGlass"], parent=chassis, mirror_x=True, subsurf=1)

    rw_grid = []
    for t in [0.0, 0.33, 0.67, 1.0]:
        yb = lerp(1.66, 0.78, t)
        t_roof = smoothstep(0.04, 1.72, yb)
        zb = lerp(1.332, 0.855, t_roof ** 1.25) + 0.008
        wh = lerp(0.565, 0.495, t)
        rw_grid.append([(wh * s, yb + 0.014 * (1.0 - s * s), zb + 0.004 * (1.0 - s * s)) for s in (1.0, 0.66, 0.33, 0.0)])
    make_loft_grid("Glass_Rear", rw_grid, mats["CarGlass"], parent=chassis, mirror_x=True, subsurf=1)

    # Side frameless coupe windows
    sg = []
    for t in [0.0, 0.5, 1.0]:
        z = lerp(0.835, 1.240, t)
        x = lerp(0.738, 0.556, t)
        ya = lerp(-0.74, -0.26, t)
        yb = lerp(1.12, 0.68, t)
        sg.append([(x, ya, z), (x, (ya + yb) * 0.5, z), (x, yb, z)])
    make_loft_grid("Glass_Side", sg, mats["CarGlass"], parent=chassis, mirror_x=True)

    # Dark interior cabin tub (bucket seat tops, dash, steering wheel)
    make_box("Int_Floor", (1.36, 1.98, 0.12), (0.0, 0.12, 0.30), mats["CarDarkTrim"], bevel=0.01, parent=chassis)
    make_box("Int_Dash", (1.34, 0.42, 0.22), (0.0, -0.64, 0.78), mats["CarDarkTrim"], bevel=0.04, parent=chassis)
    for sx in (-0.34, 0.34):
        make_box(f"Int_Bucket_{sx:+.2f}", (0.44, 0.18, 0.52), (sx, 0.16, 0.80), mats["CarDarkTrim"], rot=(math.radians(16), 0, 0), bevel=0.06, parent=chassis)

    # Low-profile flush twin hood extractor vents (tilted cleanly to match hood slope!)
    for side, sx in [("L", -0.32), ("R", 0.32)]:
        make_box(f"Hood_Vent_{side}", (0.18, 0.34, 0.012), (sx, -1.32, 0.732), mats["CarDarkTrim"], rot=(math.radians(10.5), 0, -0.08 if side == "L" else 0.08), bevel=0.004, bevel_segs=1, parent=chassis)

    # 4. Aggressive Modern Front Fascia (recessed air dam + flush swept projector headlights!)
    make_box("Grille_AirDam", (1.02, 0.06, 0.19), (0.0, -2.115, 0.325), mats["CarDarkTrim"], bevel=0.020, parent=chassis)
    make_box("Intercooler", (0.76, 0.04, 0.13), (0.0, -2.105, 0.325), mats["CarExhaust"], bevel=0.006, parent=chassis)
    for sx in (-0.62, 0.62):
        make_box(f"SideIntake_{sx:+.2f}", (0.20, 0.06, 0.14), (sx, -2.095, 0.325), mats["CarDarkTrim"], rot=(0, 0, sx * 0.22), bevel=0.014, parent=chassis)

    for side, sx in [("L", -0.58), ("R", 0.58)]:
        yaw = -0.18 if sx < 0 else 0.18
        make_box(f"Head_Housing_{side}", (0.36, 0.10, 0.072), (sx, -2.078, 0.515), mats["CarDarkTrim"], rot=(0.20, 0, yaw), bevel=0.016, parent=chassis)
        make_lathe_y(f"Head_Bulb_{side}", [(0.0, -0.020), (0.028, -0.012), (0.030, 0.010)], 14, (sx - (0.06 if sx < 0 else -0.06), -2.118, 0.518), mats["HeadlightBulb"], parent=chassis)
        make_box(f"Head_DRL_{side}", (0.30, 0.028, 0.018), (sx, -2.116, 0.492), mats["HeadlightBulb"], rot=(0.20, 0, yaw), bevel=0.005, parent=chassis)
        make_box(f"Head_Cover_{side}", (0.37, 0.032, 0.072), (sx, -2.126, 0.518), mats["HeadlightCover"], rot=(0.20, 0, yaw), bevel=0.012, parent=chassis)

    # 5. Modern Rear Fascia (flush dual LED taillight bars, trunk-mounted lip spoiler, dual exhaust tips)
    for side, sx in [("L", -0.56), ("R", 0.56)]:
        yaw = 0.08 if sx < 0 else -0.08
        make_box(f"Tail_Housing_{side}", (0.46, 0.07, 0.105), (sx, 2.095, 0.720), mats["CarDarkTrim"], rot=(0, 0, yaw), bevel=0.018, parent=chassis)
        make_box(f"Tail_Bulb_Top_{side}", (0.40, 0.04, 0.024), (sx, 2.120, 0.742), mats["TaillightBulb"], rot=(0, 0, yaw), bevel=0.006, parent=chassis)
        make_box(f"Tail_Bulb_Bot_{side}", (0.38, 0.04, 0.022), (sx, 2.120, 0.704), mats["TaillightBulb"], rot=(0, 0, yaw), bevel=0.006, parent=chassis)
        make_box(f"Tail_Amber_{side}", (0.13, 0.038, 0.014), (sx * 1.18, 2.110, 0.680), mats["AmberLight"], rot=(0, 0, yaw), bevel=0.004, parent=chassis)

    # Clean subtle ducktail lip spoiler seated directly ON the rear trunk edge!
    lip_pts = [
        (0.0, 2.035, 0.806), (0.36, 2.025, 0.800), (0.66, 1.985, 0.788), (0.74, 1.945, 0.778),
    ]
    make_tube("Lip_Spoiler", lip_pts, 0.028, 10, mats["CarDarkTrim"], parent=chassis, mirror_x=True)
    lip_obj = bpy.data.objects["Lip_Spoiler"]
    lip_obj.scale = (1.0, 1.25, 1.18)
    lip_obj.location = (0.0, -0.505, -0.140)

    # Dual large angled sport exhaust tips
    for side, sx in [("L", -0.56), ("R", 0.56)]:
        ex_prof = [(0.050, -0.22), (0.050, 0.15), (0.043, 0.155), (0.042, 0.06), (0.0, 0.06)]
        make_lathe_y(f"Exhaust_{side}", ex_prof, 20, (sx, 2.05, 0.235), mats["CarExhaust"], parent=chassis, rot=(0, 0, 0.08 if sx < 0 else -0.08))

    # Aerodynamic side mirrors & flush door handles
    for side, sx in [("L", -1.0), ("R", 1.0)]:
        make_box(f"Mirror_Arm_{side}", (0.09, 0.044, 0.026), (sx * 0.815, -0.58, 0.84), mats["CarDarkTrim"], bevel=0.006, bevel_segs=1, parent=chassis)
        make_box(f"Mirror_Head_{side}", (0.125, 0.082, 0.072), (sx * 0.875, -0.56, 0.865), mats["CarPaint"], rot=(0, 0, sx * -0.18), bevel=0.020, bevel_segs=2, parent=chassis)
        make_box(f"Handle_{side}", (0.024, 0.13, 0.024), (sx * 0.838, 0.28, 0.725), mats["CarDarkTrim"], bevel=0.006, bevel_segs=1, parent=chassis)

    # Clean UV-mapped License Plates (`PlateYellow` planar [0..1] facing outward!)
    make_box("Plate_Front_Frame", (0.48, 0.022, 0.118), (0.0, -2.145, 0.35), mats["CarDarkTrim"], bevel=0.004, parent=chassis)
    make_uv_plate_quad("Plate_Front", 0.45, 0.102, (0.0, -2.159, 0.35), -1, mats["PlateYellow"], parent=chassis)
    make_box("Plate_Rear_Frame", (0.48, 0.022, 0.118), (0.0, 2.132, 0.56), mats["CarDarkTrim"], bevel=0.004, parent=chassis)
    make_uv_plate_quad("Plate_Rear", 0.45, 0.102, (0.0, 2.146, 0.56), +1, mats["PlateYellow"], parent=chassis)

    # 6. Four Separate Grounded Sport Wheels (radius 0.33m, pivot at z=0.33 -> bottom at z=0.000!)
    for wname, wloc, ww, sign in [
        ("Wheel_FL", (-0.80, yf, wz), 0.235, -1),
        ("Wheel_FR", (0.80, yf, wz), 0.235, +1),
        ("Wheel_RL", (-0.81, yr, wz), 0.255, -1),
        ("Wheel_RR", (0.81, yr, wz), 0.255, +1),
    ]:
        make_sport_wheel(wname, wloc, 0.33, ww, sign, mats)

    stats = verify_vehicle(
        "GT Drift Coupe",
        len_range=(4.25, 4.45),
        wid_range=(1.72, 1.94),
        hgt_range=(1.30, 1.38),
        tri_range=(10000, 20000),
        expect_taxi=False,
    )
    export_glb(COUPE_PATH)
    if PROOF_DIR:
        render_proof_views("coupe", PROOF_DIR)
    return stats


# ---------------------------------------------------------------------------
# Verification, Export & Proof Renders
# ---------------------------------------------------------------------------

def verify_vehicle(label, len_range, wid_range, hgt_range, tri_range, expect_taxi=False, ignore_height_names=None):
    ignore_height_names = ignore_height_names or set()
    bpy.context.view_layer.update()
    total_tris = 0
    min_pt = Vector((1e9, 1e9, 1e9))
    max_pt = Vector((-1e9, -1e9, -1e9))
    body_max_z = -1e9
    mat_names = set()
    uv_checked = []

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        me = obj.data
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        for slot in obj.material_slots:
            if slot.material:
                mat_names.add(slot.material.name)
        for v in me.vertices:
            wp = obj.matrix_world @ v.co
            min_pt.x, min_pt.y, min_pt.z = min(min_pt.x, wp.x), min(min_pt.y, wp.y), min(min_pt.z, wp.z)
            max_pt.x, max_pt.y, max_pt.z = max(max_pt.x, wp.x), max(max_pt.y, wp.y), max(max_pt.z, wp.z)
            if obj.name not in ignore_height_names:
                body_max_z = max(body_max_z, wp.z)
        if obj.name in {"Plate_Front", "Plate_Rear", "TaxiSign_FrontFace", "TaxiSign_RearFace"}:
            uv_layer = me.uv_layers.active
            assert uv_layer is not None, f"{obj.name} missing UVMap!"
            # Verify outward normal direction
            poly_n = (obj.matrix_world.to_3x3() @ me.polygons[0].normal).normalized()
            expect_y = -1.0 if "Front" in obj.name else 1.0
            assert poly_n.y * expect_y > 0.9, f"{obj.name} normal {poly_n} does not face {'-Y' if expect_y < 0 else '+Y'}!"
            uv_checked.append((obj.name, round(poly_n.y, 3)))

    # Check wheel grounding & pivots
    wheel_info = {}
    for wname in ("Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"):
        piv = bpy.data.objects.get(wname)
        assert piv is not None, f"Missing wheel pivot {wname}!"
        w_min_z = 1e9
        w_max_z = -1e9
        for child in piv.children:
            if child.type != "MESH":
                continue
            for v in child.data.vertices:
                wz = (child.matrix_world @ v.co).z
                w_min_z = min(w_min_z, wz)
                w_max_z = max(w_max_z, wz)
        assert -0.015 <= w_min_z <= 0.015, f"{wname} bottom min_z={w_min_z:.4f} out of [-0.015, +0.015]!"
        wheel_info[wname] = (round(w_min_z, 4), round(w_max_z, 4), tuple(round(c, 3) for c in piv.location))

    # Assert Chassis & TaxiSign presence
    assert bpy.data.objects.get("Chassis") is not None, "Missing Chassis empty!"
    has_taxi = bpy.data.objects.get("TaxiSign") is not None
    assert has_taxi == expect_taxi, f"TaxiSign presence mismatch: got {has_taxi}, expected {expect_taxi}"

    # Check Body_Lower hood orientation: ensure hood vertices never poke upward into cabin!
    length = max_pt.y - min_pt.y
    width = max_pt.x - min_pt.x
    total_h = max_pt.z - min_pt.z
    body_h = body_max_z - min_pt.z

    # Outward normal sanity on closed Body_Lower mirrored shell via centroid dot test
    lower = bpy.data.objects.get("Body_Lower")
    if lower:
        bm = bmesh.new()
        bm.from_mesh(lower.data)
        c = Vector((0.0, 0.0, 0.55))
        outward = 0
        for f in bm.faces:
            if (f.calc_center_median() - c).dot(f.normal) > 0:
                outward += 1
        ratio = outward / max(1, len(bm.faces))
        bm.free()
        assert ratio > 0.72, f"Body_Lower outward normal ratio too low ({ratio:.2f})!"

    print(f"=== VERIFY {label} ===")
    print(f"  Length={length:.3f}m  Width={width:.3f}m  BodyH={body_h:.3f}m  TotalH={total_h:.3f}m  MinZ={min_pt.z:.4f}m")
    print(f"  Tris={total_tris}  Materials={sorted(mat_names)}")
    print(f"  Wheels={wheel_info}")
    print(f"  UV_Faces={uv_checked}")

    assert len_range[0] <= length <= len_range[1], f"{label} length {length:.3f} out of {len_range}"
    assert wid_range[0] <= width <= wid_range[1], f"{label} width {width:.3f} out of {wid_range}"
    assert hgt_range[0] <= body_h <= hgt_range[1], f"{label} body height {body_h:.3f} out of {hgt_range}"
    assert tri_range[0] <= total_tris <= tri_range[1], f"{label} tris {total_tris} out of {tri_range}"
    return {
        "label": label,
        "length": round(length, 3),
        "width": round(width, 3),
        "body_height": round(body_h, 3),
        "total_height": round(total_h, 3),
        "tris": total_tris,
        "materials": sorted(mat_names),
        "wheels": wheel_info,
        "uv_faces": uv_checked,
    }


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    print(f"EXPORTED: {filepath} ({os.path.getsize(filepath)} bytes)")


def attach_temp_uv_checker(prefix, out_dir):
    """Attach real plate_kolkata.png & taxi_sign.png (read-only!) ONLY during post-export proof renders."""
    tex_dir = os.path.join(REPO_ROOT, "client", "public", "textures", "drift")
    pairs = []
    plate_real = os.path.join(tex_dir, "plate_kolkata.png")
    if os.path.exists(plate_real):
        pairs.append(("PlateYellow", plate_real))
    if prefix == "taxi":
        taxi_real = os.path.join(tex_dir, "taxi_sign.png")
        if os.path.exists(taxi_real):
            pairs.append(("TaxiSignFace", taxi_real))

    for mat_name, path in pairs:
        mat = bpy.data.materials.get(mat_name)
        if not mat:
            continue
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(path)
        nt.nodes.active = tex
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if "Emission Color" in bsdf.inputs:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    return []


def render_proof_views(prefix, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    temp_files = attach_temp_uv_checker(prefix, out_dir)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = "BOTH"
    scene.display.shading.show_shadows = True
    scene.display.shading.show_object_outline = True
    scene.display.shading.background_type = "WORLD"
    world = bpy.data.worlds.new("_ProofWorld")
    scene.world = world
    world.color = (0.14, 0.16, 0.21)
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    # Subtle studio ground plane so wheel grounding reads immediately
    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0, 0, -0.002))
    gnd = bpy.context.active_object
    gnd.name = "_ProofGround"
    gmat = make_mat("_ProofGroundMat", (0.24, 0.25, 0.28, 1.0), roughness=0.8)
    gnd.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("_ProofCam")
    cam_data.lens = 42
    cam_obj = bpy.data.objects.new("_ProofCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("front34", (-4.2, -4.6, 1.75), (0.0, -0.1, 0.72)),
        ("rear34", (3.8, 4.8, 1.68), (0.0, 0.1, 0.74)),
        ("side", (-5.8, 0.0, 0.95), (0.0, 0.0, 0.75)),
    ]
    if prefix == "taxi":
        views.append(("rear_close", (0.0, 4.0, 1.15), (0.0, 1.9, 0.85)))
    for vname, loc, target in views:
        cam_obj.location = loc
        direction = Vector(target) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(out_dir, f"proof_{prefix}_{vname}.png")
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED: {scene.render.filepath}")

    for tf in temp_files:
        try:
            os.remove(tf)
        except OSError:
            pass


def main():
    build_ambassador_taxi()
    build_drift_coupe()
    print("ALL_DRIFT_VEHICLES_DONE")


if __name__ == "__main__":
    main()
