# Blender 5.3 headless script: builds a stylized, beveled, hero drift coupe/taxi
# with 4 separate wheel nodes, clear headlight housings, panel lines, and named materials.
# Coordinate mapping (Blender Z-up, -Y forward -> glTF Y-up, +Z forward in Three.js).
# Run: blender --background --python scripts/blender/build_drift_car.py

import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

OUT_PATH = os.path.abspath("client/public/models/drift/drift-car.glb")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color=(0.8, 0.8, 0.8, 1.0), metallic=0.0, roughness=0.45, emission=None, emission_strength=0.0, alpha=1.0, coat=0.0, coat_rough=0.1):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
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


def add_bevel(obj, width=0.025, segments=2):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(28)
    mod.use_clamp_overlap = True
    for p in obj.data.polygons:
        p.use_smooth = True
    try:
        wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
    except Exception:
        pass


def make_box(name, size, loc, mat, bevel=0.02, segments=2, rot=(0, 0, 0), parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if bevel > 0:
        add_bevel(obj, bevel, segments)
    if parent:
        obj.parent = parent
    return obj


def make_cyl(name, radius, depth, segs, loc, mat, rot=(0, 0, 0), bevel=0.008, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if bevel > 0:
        add_bevel(obj, bevel, 2)
    else:
        for p in obj.data.polygons:
            p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def make_profile_extrude(name, pts_yz, half_width, mat, bevel=0.035, parent=None):
    """Extrude a 2D (y, z) side silhouette symmetrically along X."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    left = [bm.verts.new((-half_width, y, z)) for (y, z) in pts_yz]
    right = [bm.verts.new((half_width, y, z)) for (y, z) in pts_yz]
    bm.faces.new(left)
    bm.faces.new(list(reversed(right)))
    n = len(pts_yz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([left[i], right[i], right[j], left[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if bevel > 0:
        add_bevel(obj, bevel, 2)
    if parent:
        obj.parent = parent
    return obj


# Materials (Prompts 19, 20)
mat_paint = make_mat("CarPaint", (0.94, 0.56, 0.08, 1.0), metallic=0.0, roughness=0.38, coat=0.9, coat_rough=0.08)
mat_trim = make_mat("CarDarkTrim", (0.04, 0.045, 0.055, 1.0), metallic=0.1, roughness=0.58)
mat_chrome = make_mat("CarChrome", (0.86, 0.88, 0.92, 1.0), metallic=1.0, roughness=0.18)
mat_glass = make_mat("CarGlass", (0.04, 0.07, 0.11, 1.0), metallic=0.0, roughness=0.05, alpha=0.84, coat=1.0, coat_rough=0.04)
mat_tyre = make_mat("CarTyre", (0.035, 0.035, 0.04, 1.0), metallic=0.0, roughness=0.92)
mat_sidewall = make_mat("CarSidewall", (0.065, 0.063, 0.06, 1.0), metallic=0.0, roughness=0.95)
mat_rim = make_mat("CarRim", (0.76, 0.78, 0.82, 1.0), metallic=1.0, roughness=0.22)
mat_caliper = make_mat("CarCaliper", (0.85, 0.08, 0.08, 1.0), metallic=0.2, roughness=0.38)
mat_head = make_mat("HeadlightBulb", (1.0, 0.92, 0.78, 1.0), roughness=0.1, emission=(1.0, 0.89, 0.72), emission_strength=8.0)
mat_tail = make_mat("TaillightBulb", (1.0, 0.08, 0.12, 1.0), roughness=0.15, emission=(1.0, 0.09, 0.14), emission_strength=6.5)
mat_head_cover = make_mat("HeadlightCover", (0.95, 0.98, 1.0, 1.0), roughness=0.04, alpha=0.28, coat=1.0, coat_rough=0.02)
mat_plate = make_mat("PlateYellow", (0.92, 0.72, 0.08, 1.0), roughness=0.45)
mat_taxi = make_mat("TaxiSign", (1.0, 0.92, 0.75, 1.0), roughness=0.2, emission=(1.0, 0.86, 0.56), emission_strength=2.8)
mat_exhaust = make_mat("CarExhaust", (0.45, 0.46, 0.5, 1.0), metallic=1.0, roughness=0.32)

# Parent empty for chassis suspension pitch/roll animation.
chassis = bpy.data.objects.new("Chassis", None)
bpy.context.collection.objects.link(chassis)

# Main lower sculpted coupe body (front is -Y in Blender -> +Z in Three.js)
lower_profile = [
    (-2.12, 0.28),
    (-2.16, 0.52),
    (-2.06, 0.70),
    (-1.45, 0.81),
    (-0.78, 0.84),
    (0.82, 0.88),
    (1.66, 0.86),
    (2.10, 0.76),
    (2.16, 0.52),
    (2.04, 0.30),
    (1.65, 0.24),
    (-1.62, 0.24),
]
make_profile_extrude("Body_Lower", lower_profile, 0.88, mat_paint, bevel=0.045, parent=chassis)

# Hood power bulge & panel groove accent
make_box("Hood_Sculpt", (1.16, 0.08, 1.18), (0.0, -1.32, 0.825), mat_paint, bevel=0.035, rot=(math.radians(3.2), 0, 0), parent=chassis)
make_box("Hood_Seam_L", (0.014, 1.24, 0.012), (-0.61, -1.35, 0.835), mat_trim, bevel=0.0, rot=(math.radians(3.2), 0, 0), parent=chassis)
make_box("Hood_Seam_R", (0.014, 1.24, 0.012), (0.61, -1.35, 0.835), mat_trim, bevel=0.0, rot=(math.radians(3.2), 0, 0), parent=chassis)

# Wide flared wheel arches (4)
for name, x, y in [("Arch_FL", -0.90, -1.34), ("Arch_FR", 0.90, -1.34), ("Arch_RL", -0.92, 1.32), ("Arch_RR", 0.92, 1.32)]:
    make_box(name, (0.19, 0.88, 0.36), (x, y, 0.64), mat_paint, bevel=0.06, segments=2, parent=chassis)
    make_box(name + "_Lip", (0.08, 0.82, 0.14), (x * 1.07, y, 0.50), mat_trim, bevel=0.02, parent=chassis)

# Sculpted greenhouse cabin (distinct sloped windshield & fastback rear)
cabin_profile = [
    (-0.96, 0.82),
    (-0.42, 1.30),
    (0.56, 1.31),
    (1.28, 0.86),
]
make_profile_extrude("Body_Cabin", cabin_profile, 0.72, mat_paint, bevel=0.045, parent=chassis)

# Recessed glass panes (slightly inset panels so pillars read clearly!)
make_box("Glass_Windshield", (1.28, 0.03, 0.62), (0.0, -0.68, 1.08), mat_glass, bevel=0.008, rot=(math.radians(-42), 0, 0), parent=chassis)
make_box("Glass_Rear", (1.22, 0.03, 0.68), (0.0, 0.90, 1.09), mat_glass, bevel=0.008, rot=(math.radians(56), 0, 0), parent=chassis)
make_box("Glass_Side_L", (0.03, 1.48, 0.34), (-0.715, 0.14, 1.06), mat_glass, bevel=0.006, parent=chassis)
make_box("Glass_Side_R", (0.03, 1.48, 0.34), (0.715, 0.14, 1.06), mat_glass, bevel=0.006, parent=chassis)

# B-pillars and side trim stripe (classic taxi / street drift livery)
make_box("Pillar_BL", (0.04, 0.08, 0.36), (-0.725, 0.12, 1.06), mat_trim, bevel=0.006, parent=chassis)
make_box("Pillar_BR", (0.04, 0.08, 0.36), (0.725, 0.12, 1.06), mat_trim, bevel=0.006, parent=chassis)
make_box("Stripe_L", (0.025, 2.75, 0.075), (-0.89, 0.0, 0.62), mat_trim, bevel=0.008, parent=chassis)
make_box("Stripe_R", (0.025, 2.75, 0.075), (0.89, 0.0, 0.62), mat_trim, bevel=0.008, parent=chassis)

# Side skirts + front splitter + rear diffuser
make_box("Skirt_L", (0.14, 1.72, 0.09), (-0.91, 0.0, 0.23), mat_trim, bevel=0.015, parent=chassis)
make_box("Skirt_R", (0.14, 1.72, 0.09), (0.91, 0.0, 0.23), mat_trim, bevel=0.015, parent=chassis)
make_box("Front_Splitter", (1.94, 0.28, 0.06), (0.0, -2.08, 0.22), mat_trim, bevel=0.015, parent=chassis)
make_box("Rear_Diffuser", (1.84, 0.26, 0.14), (0.0, 2.08, 0.26), mat_trim, bevel=0.015, parent=chassis)

# Chrome front & rear bumpers + classic grille
make_box("Bumper_Front", (1.86, 0.16, 0.13), (0.0, -2.14, 0.36), mat_chrome, bevel=0.028, parent=chassis)
make_box("Bumper_Rear", (1.84, 0.16, 0.13), (0.0, 2.14, 0.36), mat_chrome, bevel=0.028, parent=chassis)
make_box("Grille", (0.94, 0.08, 0.24), (0.0, -2.12, 0.50), mat_trim, bevel=0.015, parent=chassis)
for gx in [-0.36, -0.18, 0.0, 0.18, 0.36]:
    make_box(f"Grille_Slat_{gx:.2f}", (0.02, 0.03, 0.20), (gx, -2.15, 0.50), mat_chrome, bevel=0.004, parent=chassis)

# Headlights: reflector bezel + emissive bulb + clear cover (Prompt 20)
for side, sx in [("L", -0.66), ("R", 0.66)]:
    make_cyl(f"Head_Bezel_{side}", 0.145, 0.10, 20, (sx, -2.10, 0.59), mat_chrome, rot=(math.pi / 2, 0, 0), bevel=0.012, parent=chassis)
    make_cyl(f"Head_Bulb_{side}", 0.11, 0.05, 18, (sx, -2.125, 0.59), mat_head, rot=(math.pi / 2, 0, 0), bevel=0.01, parent=chassis)
    make_cyl(f"Head_Cover_{side}", 0.132, 0.02, 20, (sx, -2.155, 0.59), mat_head_cover, rot=(math.pi / 2, 0, 0), bevel=0.005, parent=chassis)

# Taillights: housing + glowing lens
for side, sx in [("L", -0.68), ("R", 0.68)]:
    make_box(f"Tail_Housing_{side}", (0.38, 0.08, 0.16), (sx, 2.12, 0.62), mat_trim, bevel=0.015, parent=chassis)
    make_box(f"Tail_Bulb_{side}", (0.32, 0.04, 0.11), (sx, 2.155, 0.62), mat_tail, bevel=0.01, parent=chassis)

# Number plates (front & rear)
make_box("Plate_Front", (0.48, 0.02, 0.12), (0.0, -2.19, 0.35), mat_plate, bevel=0.004, parent=chassis)
make_box("Plate_Rear", (0.48, 0.02, 0.12), (0.0, 2.19, 0.51), mat_plate, bevel=0.004, parent=chassis)

# Side mirrors
for side, sx in [("L", -0.84), ("R", 0.84)]:
    make_box(f"Mirror_Arm_{side}", (0.14, 0.05, 0.04), (sx, -0.56, 0.90), mat_trim, bevel=0.006, parent=chassis)
    make_box(f"Mirror_Head_{side}", (0.14, 0.10, 0.10), (sx * 1.12, -0.54, 0.92), mat_paint, bevel=0.02, parent=chassis)

# Rear GT drift wing + uprights (strong silhouette!)
make_box("Spoiler_Blade", (1.82, 0.30, 0.055), (0.0, 1.98, 1.12), mat_trim, bevel=0.014, rot=(math.radians(-8), 0, 0), parent=chassis)
make_box("Spoiler_End_L", (0.035, 0.38, 0.20), (-0.91, 1.99, 1.12), mat_trim, bevel=0.008, parent=chassis)
make_box("Spoiler_End_R", (0.035, 0.38, 0.20), (0.91, 1.99, 1.12), mat_trim, bevel=0.008, parent=chassis)
make_box("Spoiler_Strut_L", (0.05, 0.18, 0.30), (-0.48, 1.92, 0.98), mat_trim, bevel=0.008, rot=(math.radians(12), 0, 0), parent=chassis)
make_box("Spoiler_Strut_R", (0.05, 0.18, 0.30), (0.48, 1.92, 0.98), mat_trim, bevel=0.008, rot=(math.radians(12), 0, 0), parent=chassis)

# Twin exhaust pipes
for side, sx in [("L", -0.52), ("R", 0.52)]:
    make_cyl(f"Exhaust_{side}", 0.055, 0.24, 14, (sx, 2.15, 0.24), mat_exhaust, rot=(math.pi / 2, 0, 0), bevel=0.005, parent=chassis)

# Optional glowing TAXI roof sign node (toggled visible on Kolkata hero car!)
taxi_grp = bpy.data.objects.new("TaxiSign", None)
taxi_grp.location = (0.0, 0.05, 1.37)
bpy.context.collection.objects.link(taxi_grp)
taxi_grp.parent = chassis
make_box("Taxi_Base", (0.58, 0.22, 0.05), (0, 0, -0.02), mat_trim, bevel=0.008, parent=taxi_grp)
make_box("Taxi_Box", (0.50, 0.16, 0.14), (0, 0, 0.07), mat_taxi, bevel=0.02, parent=taxi_grp)

# Door handles
for side, sx in [("L", -0.895), ("R", 0.895)]:
    make_box(f"Handle_{side}", (0.035, 0.16, 0.04), (sx, 0.20, 0.72), mat_chrome, bevel=0.008, parent=chassis)

# 4 separate wheel pivot nodes (radius = 0.36m, centered at z = 0.36 so tyre rests exactly on ground!)
wheel_specs = [
    ("Wheel_FL", -0.91, -1.34, 0.36, -1),
    ("Wheel_FR", 0.91, -1.34, 0.36, 1),
    ("Wheel_RL", -0.93, 1.32, 0.36, -1),
    ("Wheel_RR", 0.93, 1.32, 0.36, 1),
]
for wname, wx, wy, wz, sign in wheel_specs:
    pivot = bpy.data.objects.new(wname, None)
    pivot.location = (wx, wy, wz)
    bpy.context.collection.objects.link(pivot)
    # Tyre tread
    make_cyl(f"{wname}_Tyre", 0.36, 0.27, 28, (0, 0, 0), mat_tyre, rot=(0, math.pi / 2, 0), bevel=0.022, parent=pivot)
    # Dusty sidewall accent ring
    make_cyl(f"{wname}_Side", 0.31, 0.276, 28, (0, 0, 0), mat_sidewall, rot=(0, math.pi / 2, 0), bevel=0.012, parent=pivot)
    # Rim barrel
    make_cyl(f"{wname}_Rim", 0.23, 0.285, 22, (0, 0, 0), mat_rim, rot=(0, math.pi / 2, 0), bevel=0.01, parent=pivot)
    # 5 alloy spokes
    for k in range(5):
        ang = (k / 5.0) * math.pi * 2
        sy = math.cos(ang) * 0.11
        sz = math.sin(ang) * 0.11
        make_box(
            f"{wname}_Spoke_{k}",
            (0.05, 0.05, 0.20),
            (sign * 0.125, sy, sz),
            mat_rim,
            bevel=0.006,
            rot=(ang + math.pi / 2, 0, 0),
            parent=pivot,
        )
    # Brake caliper
    make_box(f"{wname}_Caliper", (0.06, 0.10, 0.14), (sign * 0.08, 0.13, 0.0), mat_caliper, bevel=0.01, parent=pivot)

bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format="GLB",
    export_yup=True,
    export_apply=False,
    export_materials="EXPORT",
)
print("EXPORTED_CAR:", OUT_PATH)
