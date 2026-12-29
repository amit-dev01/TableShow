# Blender 5.3 headless script: builds modular street facade props & regional lamp kits
# for Kolkata, Tokyo, and London (Prompts 1, 10, 11, 13, 36).
# Run: blender --background --python scripts/blender/build_street_assets.py

import math
import os
import bpy
import bmesh

OUT_DIR = os.path.abspath("client/public/models/drift")
os.makedirs(OUT_DIR, exist_ok=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, metallic=0.0, roughness=0.75, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_bevel(obj, width=0.02, segments=2):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)
    mod.use_clamp_overlap = True
    for p in obj.data.polygons:
        p.use_smooth = True


def box(name, size, loc, mat, bevel=0.02, rot=(0, 0, 0), parent=None):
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
        add_bevel(obj, bevel, 2)
    if parent:
        obj.parent = parent
    return obj


def cyl(name, r1, r2, depth, segs, loc, mat, rot=(0, 0, 0), parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_yup=True, export_materials="EXPORT")
    print("EXPORTED:", path)


def build_props():
    clear()
    mat_iron = make_mat("PropIron", (0.11, 0.12, 0.15), metallic=0.88, roughness=0.38)
    mat_conc = make_mat("PropConcrete", (0.34, 0.34, 0.33), roughness=0.9)
    mat_cone = make_mat("PropOrange", (0.95, 0.25, 0.04), roughness=0.45)
    mat_white = make_mat("PropWhite", (0.9, 0.9, 0.92), roughness=0.5)
    mat_amber_glow = make_mat("LampGlowAmber", (1.0, 0.72, 0.42), roughness=0.1, emission=(1.0, 0.65, 0.32), emission_strength=9.0)
    mat_cool_glow = make_mat("LampGlowCool", (0.78, 0.88, 1.0), roughness=0.1, emission=(0.75, 0.88, 1.0), emission_strength=9.0)
    mat_wood = make_mat("PropWood", (0.28, 0.18, 0.10), roughness=0.78)
    mat_awning = make_mat("PropAwning", (0.08, 0.42, 0.36), roughness=0.8)

    # Kolkata heritage streetlamp (pivot at origin, arm reaches -X)
    g_k = bpy.data.objects.new("Lamp_Kolkata", None)
    bpy.context.collection.objects.link(g_k)
    cyl("KL_Base", 0.28, 0.19, 1.0, 12, (0, 0, 0.5), mat_iron, parent=g_k)
    cyl("KL_Pole", 0.12, 0.075, 5.8, 12, (0, 0, 3.8), mat_iron, parent=g_k)
    box("KL_Arm", (1.75, 0.10, 0.12), (-0.82, 0, 6.72), mat_iron, bevel=0.015, rot=(0, math.radians(-8), 0), parent=g_k)
    box("KL_Brace", (0.9, 0.05, 0.06), (-0.42, 0, 6.40), mat_iron, bevel=0.008, rot=(0, math.radians(32), 0), parent=g_k)
    box("KL_Hood", (0.58, 0.34, 0.18), (-1.58, 0, 6.84), mat_iron, bevel=0.025, parent=g_k)
    box("KL_Bulb", (0.44, 0.24, 0.10), (-1.58, 0, 6.72), mat_amber_glow, bevel=0.015, parent=g_k)

    # Tokyo sleek expressway lamp
    g_t = bpy.data.objects.new("Lamp_Tokyo", None)
    g_t.location = (6, 0, 0)
    bpy.context.collection.objects.link(g_t)
    box("TK_Base", (0.40, 0.40, 0.7), (0, 0, 0.35), mat_conc, bevel=0.02, parent=g_t)
    cyl("TK_Pole", 0.11, 0.08, 6.8, 10, (0, 0, 4.1), mat_iron, parent=g_t)
    box("TK_Arm", (2.1, 0.10, 0.10), (-1.0, 0, 7.42), mat_iron, bevel=0.015, parent=g_t)
    box("TK_Head", (0.72, 0.26, 0.09), (-1.85, 0, 7.35), mat_iron, bevel=0.015, parent=g_t)
    box("TK_LED", (0.62, 0.18, 0.04), (-1.85, 0, 7.29), mat_cool_glow, bevel=0.005, parent=g_t)

    # London Victorian wrought-iron lamp
    g_l = bpy.data.objects.new("Lamp_London", None)
    g_l.location = (12, 0, 0)
    bpy.context.collection.objects.link(g_l)
    cyl("LD_Plinth", 0.32, 0.22, 1.25, 8, (0, 0, 0.625), mat_iron, parent=g_l)
    cyl("LD_Shaft", 0.11, 0.07, 4.6, 8, (0, 0, 3.55), mat_iron, parent=g_l)
    cyl("LD_Collar", 0.18, 0.14, 0.18, 8, (0, 0, 5.85), mat_iron, parent=g_l)
    box("LD_Bar", (0.55, 0.08, 0.08), (0, 0, 5.65), mat_iron, bevel=0.01, parent=g_l)
    cyl("LD_Lantern", 0.22, 0.32, 0.56, 6, (0, 0, 6.24), mat_amber_glow, parent=g_l)
    cyl("LD_Cap", 0.38, 0.04, 0.26, 6, (0, 0, 6.62), mat_iron, parent=g_l)

    # Beveled jersey concrete barrier
    g_b = bpy.data.objects.new("Barrier", None)
    g_b.location = (18, 0, 0)
    bpy.context.collection.objects.link(g_b)
    box("Bar_Foot", (0.62, 3.2, 0.22), (0, 0, 0.11), mat_conc, bevel=0.02, parent=g_b)
    box("Bar_Body", (0.34, 3.2, 0.66), (0, 0, 0.55), mat_conc, bevel=0.03, parent=g_b)

    # Traffic cone
    g_c = bpy.data.objects.new("Cone", None)
    g_c.location = (22, 0, 0)
    bpy.context.collection.objects.link(g_c)
    box("Cone_Base", (0.44, 0.44, 0.05), (0, 0, 0.025), mat_iron, bevel=0.01, parent=g_c)
    cyl("Cone_Body", 0.16, 0.045, 0.72, 12, (0, 0, 0.40), mat_cone, parent=g_c)
    cyl("Cone_Band", 0.105, 0.085, 0.14, 12, (0, 0, 0.46), mat_white, parent=g_c)

    # Bollard
    g_bo = bpy.data.objects.new("Bollard", None)
    g_bo.location = (25, 0, 0)
    bpy.context.collection.objects.link(g_bo)
    cyl("Bol_Post", 0.10, 0.09, 0.92, 12, (0, 0, 0.46), mat_iron, parent=g_bo)
    cyl("Bol_Top", 0.10, 0.06, 0.12, 12, (0, 0, 0.96), mat_amber_glow, parent=g_bo)

    # AC outdoor box (wall clutter)
    g_ac = bpy.data.objects.new("ACUnit", None)
    g_ac.location = (28, 0, 0)
    bpy.context.collection.objects.link(g_ac)
    box("AC_Body", (0.42, 0.92, 0.64), (0, 0, 0.32), mat_white, bevel=0.025, parent=g_ac)
    cyl("AC_Fan", 0.24, 0.24, 0.04, 16, (-0.21, -0.10, 0.32), mat_iron, rot=(0, math.pi / 2, 0), parent=g_ac)

    # Tea stall / kiosk prop (adds strong storytelling cluster per Prompt 34)
    g_st = bpy.data.objects.new("StreetStall", None)
    g_st.location = (32, 0, 0)
    bpy.context.collection.objects.link(g_st)
    box("Stall_Base", (1.6, 3.0, 1.05), (0, 0, 0.525), mat_wood, bevel=0.025, parent=g_st)
    box("Stall_Post1", (0.09, 0.09, 2.35), (-0.7, -1.4, 1.175), mat_iron, bevel=0.01, parent=g_st)
    box("Stall_Post2", (0.09, 0.09, 2.35), (-0.7, 1.4, 1.175), mat_iron, bevel=0.01, parent=g_st)
    box("Stall_Awning", (2.1, 3.25, 0.14), (-0.15, 0, 2.38), mat_awning, bevel=0.03, rot=(0, math.radians(-11), 0), parent=g_st)
    box("Stall_Sign", (0.14, 2.4, 0.42), (-0.84, 0, 2.74), mat_amber_glow, bevel=0.015, parent=g_st)

    export_glb("street-props.glb")


def build_facade_kit(city_name, base_rgb, trim_rgb, win_rgb, style="kolkata"):
    """Exports a richly sculpted modular facade block (10m wide x 14m tall x 8m deep) per city."""
    clear()
    mat_wall = make_mat("Wall", base_rgb, roughness=0.86)
    mat_trim = make_mat("Trim", trim_rgb, roughness=0.72)
    mat_win = make_mat("WindowGlow", win_rgb, roughness=0.1, emission=win_rgb, emission_strength=2.2)
    mat_dark_win = make_mat("WindowDark", (0.04, 0.06, 0.09), roughness=0.08, metallic=0.15)
    mat_shutter = make_mat("Shutter", (0.28, 0.30, 0.33), metallic=0.65, roughness=0.45)
    mat_awning = make_mat("Awning", (0.55, 0.14, 0.10) if style == "kolkata" else (0.08, 0.28, 0.45) if style == "tokyo" else (0.10, 0.26, 0.22), roughness=0.8)

    w = 9.0
    d = 7.0
    floors = 4 if style != "tokyo" else 6
    fh = 3.2
    total_h = floors * fh + 0.8

    # Core mass facing -Y (Three.js +Z)
    box("Core", (w, d, total_h), (0, 0, total_h * 0.5), mat_wall, bevel=0.04)

    # Cornice ledges on every floor (strong rim highlights!)
    for f in range(floors + 1):
        z = f * fh + 0.2
        proj = 0.38 if f == floors else 0.18
        box(f"Cornice_{f}", (w + proj, d + proj, 0.22), (0, -proj * 0.35, z), mat_trim, bevel=0.025)

    # Vertical pilasters on edges
    for sx in [-w * 0.48, w * 0.48]:
        box(f"Pilaster_{sx:.1f}", (0.42, d + 0.22, total_h), (sx, -0.06, total_h * 0.5), mat_trim, bevel=0.025)

    # Ground floor shopfront & awning
    for bay_x in [-2.6, 0.0, 2.6]:
        box(f"ShopFrame_{bay_x:.1f}", (2.15, 0.30, 2.75), (bay_x, -d * 0.5 - 0.05, 1.45), mat_trim, bevel=0.02)
        if bay_x == 0.0:
            box("ShopGlow", (1.85, 0.12, 2.35), (bay_x, -d * 0.5 - 0.04, 1.38), mat_win, bevel=0.01)
        else:
            box(f"ShopShutter_{bay_x:.1f}", (1.85, 0.14, 2.35), (bay_x, -d * 0.5 - 0.03, 1.38), mat_shutter, bevel=0.01)
    box("Awning", (w - 0.6, 1.35, 0.12), (0, -d * 0.5 - 0.62, 2.86), mat_awning, bevel=0.025, rot=(math.radians(16), 0, 0))

    # Upper floor windows + regional shutters/balconies
    for f in range(1, floors):
        z = f * fh + 1.65
        for bi, bay_x in enumerate([-2.7, 0.0, 2.7]):
            lit = (f + bi) % 2 == 0 or (style == "tokyo" and (f * 3 + bi) % 3 != 0)
            box(f"WinFrame_{f}_{bi}", (1.42, 0.24, 1.72), (bay_x, -d * 0.5 - 0.04, z), mat_trim, bevel=0.02)
            box(f"WinPane_{f}_{bi}", (1.16, 0.10, 1.46), (bay_x, -d * 0.5 - 0.03, z), mat_win if lit else mat_dark_win, bevel=0.008)
            if style == "kolkata":
                # Louvered shutters flanking window
                box(f"ShutL_{f}_{bi}", (0.34, 0.12, 1.50), (bay_x - 0.80, -d * 0.5 - 0.10, z), mat_awning, bevel=0.015)
                box(f"ShutR_{f}_{bi}", (0.34, 0.12, 1.50), (bay_x + 0.80, -d * 0.5 - 0.10, z), mat_awning, bevel=0.015)
            if style == "kolkata" and f == 2 and bay_x == 0.0:
                # Heritage balcony
                box("Balcony_Slab", (3.6, 1.10, 0.16), (0, -d * 0.5 - 0.55, z - 0.88), mat_trim, bevel=0.02)
                box("Balcony_Rail", (3.6, 0.08, 0.08), (0, -d * 0.5 - 1.05, z - 0.15), mat_trim, bevel=0.01)
                for rx in [-1.6, -0.8, 0.0, 0.8, 1.6]:
                    box(f"BalPost_{rx:.1f}", (0.07, 0.07, 0.72), (rx, -d * 0.5 - 1.05, z - 0.50), mat_trim, bevel=0.008)
            if style == "london":
                # White sash cross mullions & arched lintel bar
                box(f"MullH_{f}_{bi}", (1.18, 0.08, 0.06), (bay_x, -d * 0.5 - 0.08, z), mat_trim, bevel=0.005)
                box(f"MullV_{f}_{bi}", (0.06, 0.08, 1.48), (bay_x, -d * 0.5 - 0.08, z), mat_trim, bevel=0.005)
                box(f"Lintel_{f}_{bi}", (1.60, 0.28, 0.18), (bay_x, -d * 0.5 - 0.08, z + 0.90), mat_trim, bevel=0.02)
            if style == "tokyo" and bi == 1:
                # Vertical neon sign bracket
                box(f"NeonFrame_{f}", (0.28, 1.05, 2.2), (w * 0.5 + 0.35, -d * 0.5 - 0.45, z + 0.4), mat_win, bevel=0.02)

    # Rooftop water tank / AC box for skyline silhouette
    box("Roof_Parapet", (w + 0.16, d + 0.16, 0.72), (0, 0, total_h + 0.36), mat_trim, bevel=0.03)
    cyl("Roof_Tank", 0.95, 0.95, 1.7, 14, (1.8, 0.6, total_h + 0.95), mat_shutter)

    export_glb(f"building-{city_name}.glb")


build_props()
build_facade_kit("kolkata", (0.56, 0.30, 0.22), (0.22, 0.16, 0.13), (1.0, 0.72, 0.36), style="kolkata")
build_facade_kit("tokyo", (0.16, 0.18, 0.25), (0.09, 0.10, 0.14), (0.48, 0.85, 1.0), style="tokyo")
build_facade_kit("london", (0.34, 0.23, 0.19), (0.68, 0.66, 0.62), (1.0, 0.80, 0.50), style="london")
print("ALL_STREET_ASSETS_DONE")
