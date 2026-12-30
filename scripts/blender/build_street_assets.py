# Blender 5.3 headless script: builds modular multi-story heritage building kits
# (3 distinct variants per city: Kolkata, Tokyo, London) and detailed street-props.glb.
#
# Coordinate convention (Blender Z-up -> glTF/Three.js Y-up with export_yup=True):
#   Blender (x, y, z) -> Three.js (x, z, -y)
#   - Building width along X = 10.0m (centered X=0)
#   - Building depth along Y = 7.5m (centered Y=0)
#   - Front facade faces -Y in Blender -> +Z in Three.js
#   - Base grounded at Z = 0.0
#   - Streetlamp bracket arms extend toward -X in Blender -> -X in Three.js
#
# Run:
#   "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/blender/build_street_assets.py

import math
import os
import random
import bpy
import bmesh
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "client", "public", "models", "drift")
os.makedirs(OUT_DIR, exist_ok=True)

# Optional proof render directory (set via env var DRIFT_CITY_PROOF_DIR)
PROOF_DIR = os.environ.get("DRIFT_CITY_PROOF_DIR", "")

# UV scale: 1 UV unit = 2.0m world space
UV_SCALE = 0.5


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_striped_image(name, col_a, col_b, stripe_px=16, size=128):
    """Creates a packed in-memory striped PNG texture (never touches client/public/textures/)."""
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    pixels = []
    for y in range(size):
        # Subtle fabric weft/weathering modulation
        v_shade = 0.90 + 0.10 * (y / max(1, size - 1))
        for x in range(size):
            band = (x // stripe_px) % 2
            c = col_a if band == 0 else col_b
            pixels.extend((c[0] * v_shade, c[1] * v_shade, c[2] * v_shade, 1.0))
    img.pixels.foreach_set(pixels)
    img.pack()
    return img


def make_mat(name, base_color, metallic=0.0, roughness=0.75, emission=None, emission_strength=0.0, image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def create_city_materials(city):
    """Clean, consistent 12-material set across all variants and cities."""
    if city == "kolkata":
        awning_img = make_striped_image(
            "KolkataAwningStripes",
            (0.62, 0.14, 0.10),  # heritage oxide crimson
            (0.84, 0.77, 0.62),  # faded warm cream
            stripe_px=16,
        )
        return {
            "Wall": make_mat("Wall", (0.58, 0.34, 0.24), roughness=0.86),
            "WallAlt": make_mat("WallAlt", (0.64, 0.50, 0.34), roughness=0.88),
            "Trim": make_mat("Trim", (0.28, 0.22, 0.18), roughness=0.74),
            "WindowGlow": make_mat(
                "WindowGlow", (1.0, 0.76, 0.42), roughness=0.12,
                emission=(1.0, 0.68, 0.30), emission_strength=3.6,
            ),
            "WindowDark": make_mat("WindowDark", (0.04, 0.06, 0.09), metallic=0.18, roughness=0.08),
            "Shutter": make_mat("Shutter", (0.11, 0.34, 0.27), metallic=0.12, roughness=0.62),
            "Awning": make_mat("Awning", (0.62, 0.14, 0.10), roughness=0.78, image=awning_img),
            "Iron": make_mat("Iron", (0.09, 0.10, 0.12), metallic=0.88, roughness=0.40),
            "Pipe": make_mat("Pipe", (0.20, 0.22, 0.24), metallic=0.62, roughness=0.48),
            "AC": make_mat("AC", (0.66, 0.67, 0.64), metallic=0.22, roughness=0.60),
            "Roof": make_mat("Roof", (0.30, 0.26, 0.24), roughness=0.92),
            "LampGlass": make_mat(
                "LampGlass", (1.0, 0.80, 0.48), roughness=0.10,
                emission=(1.0, 0.68, 0.32), emission_strength=9.5,
            ),
        }
    elif city == "tokyo":
        awning_img = make_striped_image(
            "TokyoAwningStripes",
            (0.08, 0.24, 0.42),  # deep indigo blue
            (0.76, 0.82, 0.88),  # crisp cool white
            stripe_px=16,
        )
        return {
            "Wall": make_mat("Wall", (0.20, 0.22, 0.27), roughness=0.78),
            "WallAlt": make_mat("WallAlt", (0.30, 0.32, 0.36), roughness=0.82),
            "Trim": make_mat("Trim", (0.11, 0.12, 0.15), metallic=0.30, roughness=0.58),
            "WindowGlow": make_mat(
                "WindowGlow", (0.72, 0.90, 1.0), roughness=0.10,
                emission=(0.68, 0.88, 1.0), emission_strength=3.8,
            ),
            "WindowDark": make_mat("WindowDark", (0.04, 0.06, 0.11), metallic=0.25, roughness=0.07),
            "Shutter": make_mat("Shutter", (0.34, 0.37, 0.41), metallic=0.72, roughness=0.40),
            "Awning": make_mat("Awning", (0.08, 0.24, 0.42), roughness=0.70, image=awning_img),
            "Iron": make_mat("Iron", (0.12, 0.13, 0.16), metallic=0.88, roughness=0.36),
            "Pipe": make_mat("Pipe", (0.24, 0.26, 0.30), metallic=0.70, roughness=0.44),
            "AC": make_mat("AC", (0.70, 0.72, 0.74), metallic=0.24, roughness=0.55),
            "Roof": make_mat("Roof", (0.18, 0.19, 0.22), roughness=0.86),
            "LampGlass": make_mat(
                "LampGlass", (0.85, 0.94, 1.0), roughness=0.08,
                emission=(0.76, 0.90, 1.0), emission_strength=9.5,
            ),
        }
    else:  # london
        awning_img = make_striped_image(
            "LondonAwningStripes",
            (0.46, 0.08, 0.12),  # Victorian pub crimson
            (0.86, 0.82, 0.72),  # parchment cream
            stripe_px=16,
        )
        return {
            "Wall": make_mat("Wall", (0.36, 0.22, 0.18), roughness=0.86),
            "WallAlt": make_mat("WallAlt", (0.64, 0.61, 0.55), roughness=0.84),
            "Trim": make_mat("Trim", (0.72, 0.69, 0.62), roughness=0.72),
            "WindowGlow": make_mat(
                "WindowGlow", (1.0, 0.82, 0.52), roughness=0.12,
                emission=(1.0, 0.76, 0.40), emission_strength=3.4,
            ),
            "WindowDark": make_mat("WindowDark", (0.04, 0.06, 0.08), metallic=0.22, roughness=0.08),
            "Shutter": make_mat("Shutter", (0.12, 0.20, 0.16), metallic=0.10, roughness=0.64),
            "Awning": make_mat("Awning", (0.46, 0.08, 0.12), roughness=0.78, image=awning_img),
            "Iron": make_mat("Iron", (0.08, 0.09, 0.11), metallic=0.90, roughness=0.36),
            "Pipe": make_mat("Pipe", (0.14, 0.15, 0.17), metallic=0.78, roughness=0.42),
            "AC": make_mat("AC", (0.58, 0.60, 0.58), metallic=0.22, roughness=0.58),
            "Roof": make_mat("Roof", (0.14, 0.16, 0.20), metallic=0.12, roughness=0.74),
            "LampGlass": make_mat(
                "LampGlass", (1.0, 0.86, 0.58), roughness=0.12,
                emission=(1.0, 0.78, 0.42), emission_strength=9.0,
            ),
        }


# ---------------------------------------------------------------------------
# Fast multi-material BMesh builder (merges parts cleanly by material inside
# each variant -> ultra-low object overhead, crisp box-projected UVs, ~2-3.8k tris!)
# ---------------------------------------------------------------------------

class KitBuilder:
    def __init__(self, name, mats, uv_scale=UV_SCALE):
        self.name = name
        self.mats = mats
        self.uv_scale = uv_scale
        self.parent = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(self.parent)
        self.buckets = {}  # mat_name -> (bmesh, uv_layer)

    def _get_bm(self, mat_name):
        if mat_name not in self.buckets:
            bm = bmesh.new()
            uv = bm.loops.layers.uv.new("UVMap")
            self.buckets[mat_name] = (bm, uv)
        return self.buckets[mat_name]

    def _apply_box_uv(self, faces, uv_layer, scale=None):
        s = self.uv_scale if scale is None else scale
        for f in faces:
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                co = loop.vert.co
                if ax >= ay and ax >= az:
                    u, v = co.y * s, co.z * s
                elif ay >= ax and ay >= az:
                    u, v = co.x * s, co.z * s
                else:
                    u, v = co.x * s, co.y * s
                loop[uv_layer].uv = (u, v)

    def _xform(self, loc, rot=(0.0, 0.0, 0.0)):
        return Matrix.Translation(loc) @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X")

    def add_box(self, mat_name, size, loc, rot=(0.0, 0.0, 0.0), uv_scale=None, stripe_uv=False):
        bm, uv = self._get_bm(mat_name)
        mat = self._xform(loc, rot) @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
        verts = res["verts"]
        vset = set(verts)
        faces = [f for f in {f for v in verts for f in v.link_faces} if all(v in vset for v in f.verts)]
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        if stripe_uv:
            # Map stripes crisply along local X (width across awning)
            inv = mat.inverted()
            for f in faces:
                for loop in f.loops:
                    lc = inv @ loop.vert.co
                    loop[uv].uv = ((lc.x + 0.5) * max(1.0, size[0] * 0.6), lc.y + 0.5)
        else:
            self._apply_box_uv(faces, uv, uv_scale)
        return faces

    def add_cyl(self, mat_name, r1, r2, depth, segs, loc, rot=(0.0, 0.0, 0.0), cap=True, smooth=True):
        bm, uv = self._get_bm(mat_name)
        mat = self._xform(loc, rot)
        res = bmesh.ops.create_cone(
            bm, cap_ends=cap, cap_tris=False, segments=segs,
            radius1=r1, radius2=r2, depth=depth, matrix=mat,
        )
        verts = res["verts"]
        vset = set(verts)
        faces = [f for f in {f for v in verts for f in v.link_faces} if all(v in vset for v in f.verts)]
        for f in faces:
            f.smooth = smooth
        self._apply_box_uv(faces, uv)
        return faces

    def add_fluted_cyl(self, mat_name, r_base, r_top, depth, flutes, loc, cap=True):
        """Creates a real fluted cast-iron column shaft."""
        bm, uv = self._get_bm(mat_name)
        segs = flutes * 2
        rings = []
        z0 = loc[2] - depth * 0.5
        z1 = loc[2] + depth * 0.5
        for zi, (z, r) in enumerate([(z0, r_base), (z1, r_top)]):
            ring = []
            for i in range(segs):
                a = 2.0 * math.pi * i / segs
                flute_r = r * (1.0 if i % 2 == 0 else 0.84)
                ring.append(bm.verts.new((loc[0] + math.cos(a) * flute_r, loc[1] + math.sin(a) * flute_r, z)))
            rings.append(ring)
        faces = []
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((rings[0][i], rings[0][ni], rings[1][ni], rings[1][i]))
            f.smooth = False
            faces.append(f)
        if cap:
            f_bot = bm.faces.new(list(reversed(rings[0])))
            f_top = bm.faces.new(rings[1])
            faces.extend((f_bot, f_top))
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        self._apply_box_uv(faces, uv)
        return faces

    def add_tube(self, mat_name, points, radius, segs=6, cap=True, smooth=True):
        """Sweeps a circular cross-section along a polyline (for scrolled iron brackets & goosenecks)."""
        bm, uv = self._get_bm(mat_name)
        rings = []
        n = len(points)
        pts = [Vector(p) for p in points]
        for i, p in enumerate(pts):
            if i == 0:
                t = (pts[1] - pts[0]).normalized()
            elif i == n - 1:
                t = (pts[-1] - pts[-2]).normalized()
            else:
                t = (pts[i + 1] - pts[i - 1]).normalized()
            ref = Vector((0, 1, 0)) if abs(t.y) < 0.92 else Vector((1, 0, 0))
            u = t.cross(ref).normalized()
            v = t.cross(u).normalized()
            rad = radius[i] if isinstance(radius, (list, tuple)) else radius
            ring = []
            for s in range(segs):
                a = 2.0 * math.pi * s / segs
                ring.append(bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * rad))
            rings.append(ring)
        faces = []
        for i in range(n - 1):
            for s in range(segs):
                ns = (s + 1) % segs
                f = bm.faces.new((rings[i][s], rings[i][ns], rings[i + 1][ns], rings[i + 1][s]))
                f.smooth = smooth
                faces.append(f)
        if cap:
            faces.append(bm.faces.new(list(reversed(rings[0]))))
            faces.append(bm.faces.new(rings[-1]))
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        self._apply_box_uv(faces, uv)
        return faces

    def add_prism_roof(self, mat_name, x_half_bot, y_half_bot, x_half_top, y_half_top, z_bot, z_top):
        """Creates a frustum/mansard roof shell with clean world-scale box UVs."""
        bm, uv = self._get_bm(mat_name)
        b = [
            bm.verts.new((-x_half_bot, -y_half_bot, z_bot)),
            bm.verts.new((x_half_bot, -y_half_bot, z_bot)),
            bm.verts.new((x_half_bot, y_half_bot, z_bot)),
            bm.verts.new((-x_half_bot, y_half_bot, z_bot)),
        ]
        t = [
            bm.verts.new((-x_half_top, -y_half_top, z_top)),
            bm.verts.new((x_half_top, -y_half_top, z_top)),
            bm.verts.new((x_half_top, y_half_top, z_top)),
            bm.verts.new((-x_half_top, y_half_top, z_top)),
        ]
        faces = [
            bm.faces.new((b[0], b[1], t[1], t[0])),
            bm.faces.new((b[1], b[2], t[2], t[1])),
            bm.faces.new((b[2], b[3], t[3], t[2])),
            bm.faces.new((b[3], b[0], t[0], t[3])),
            bm.faces.new((t[0], t[1], t[2], t[3])),
            bm.faces.new((b[3], b[2], b[1], b[0])),
        ]
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        self._apply_box_uv(faces, uv)
        return faces

    def add_gable_pediment(self, mat_name, width, depth, z_bot, height, y_center):
        bm, uv = self._get_bm(mat_name)
        hw = width * 0.5
        hd = depth * 0.5
        yf = y_center - hd
        yb = y_center + hd
        v0 = bm.verts.new((-hw, yf, z_bot))
        v1 = bm.verts.new((hw, yf, z_bot))
        v2 = bm.verts.new((0.0, yf, z_bot + height))
        v3 = bm.verts.new((-hw, yb, z_bot))
        v4 = bm.verts.new((hw, yb, z_bot))
        v5 = bm.verts.new((0.0, yb, z_bot + height))
        faces = [
            bm.faces.new((v0, v1, v2)),
            bm.faces.new((v4, v3, v5)),
            bm.faces.new((v0, v2, v5, v3)),
            bm.faces.new((v1, v4, v5, v2)),
            bm.faces.new((v0, v3, v4, v1)),
        ]
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        self._apply_box_uv(faces, uv)
        return faces

    def add_arch_lintel(self, mat_name, x_c, y_front, z_spring, inner_r, outer_r, depth, segs=5):
        """Creates a segmented curved masonry arch lintel + central keystone."""
        bm, uv = self._get_bm(mat_name)
        yf = y_front - depth * 0.5
        yb = y_front + depth * 0.5
        faces = []
        for i in range(segs):
            a0 = math.pi * (i / segs)
            a1 = math.pi * ((i + 1) / segs)
            or0 = outer_r * (1.14 if i == segs // 2 else 1.0)
            p0i = (x_c + math.cos(a0) * inner_r, z_spring + math.sin(a0) * inner_r * 0.65)
            p1i = (x_c + math.cos(a1) * inner_r, z_spring + math.sin(a1) * inner_r * 0.65)
            p1o = (x_c + math.cos(a1) * or0, z_spring + math.sin(a1) * or0 * 0.65)
            p0o = (x_c + math.cos(a0) * or0, z_spring + math.sin(a0) * or0 * 0.65)
            vf = [bm.verts.new((p[0], yf, p[1])) for p in (p0i, p1i, p1o, p0o)]
            vb = [bm.verts.new((p[0], yb, p[1])) for p in (p0i, p1i, p1o, p0o)]
            faces.extend((
                bm.faces.new((vf[0], vf[1], vf[2], vf[3])),
                bm.faces.new((vb[3], vb[2], vb[1], vb[0])),
                bm.faces.new((vf[0], vb[0], vb[1], vf[1])),
                bm.faces.new((vf[2], vf[1], vb[1], vb[2])),
                bm.faces.new((vf[3], vf[2], vb[2], vb[3])),
                bm.faces.new((vf[0], vf[3], vb[3], vb[0])),
            ))
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        self._apply_box_uv(faces, uv)
        return faces

    def finalize(self):
        created = []
        for mat_name, (bm, _uv) in self.buckets.items():
            if len(bm.faces) == 0:
                bm.free()
                continue
            mesh = bpy.data.meshes.new(f"{self.name}_{mat_name}")
            bm.to_mesh(mesh)
            bm.free()
            obj = bpy.data.objects.new(f"{self.name}_{mat_name}", mesh)
            obj.data.materials.append(self.mats[mat_name])
            obj.parent = self.parent
            bpy.context.collection.objects.link(obj)
            created.append(obj)
        return self.parent, created


# ---------------------------------------------------------------------------
# Reusable Architectural Helpers
# ---------------------------------------------------------------------------

def add_striped_awning(kb, x_c, y_wall, z_mount, width, depth=1.30, angle_deg=18.0, add_brackets=True):
    """Sloped corrugated striped awning with ribs, scalloped front valance & thin steel brackets."""
    ang = math.radians(angle_deg)
    cy = y_wall - math.cos(ang) * depth * 0.5
    cz = z_mount - math.sin(ang) * depth * 0.5
    # Main awning deck (striped UV mapped!)
    kb.add_box("Awning", (width, depth, 0.06), (x_c, cy, cz), rot=(ang, 0, 0), stripe_uv=True)
    # Sculpted corrugation ribs along slope so streetlamps catch crisp ridges
    rib_count = max(4, int(width * 1.45))
    for i in range(rib_count):
        rx = x_c - width * 0.46 + (width * 0.92) * (i / max(1, rib_count - 1))
        kb.add_box("Awning", (0.048, depth * 0.98, 0.036), (rx, cy, cz + 0.04), rot=(ang, 0, 0), stripe_uv=True)
    # Front valance drop lip
    fy = y_wall - math.cos(ang) * depth
    fz = z_mount - math.sin(ang) * depth - 0.09
    kb.add_box("Awning", (width + 0.02, 0.04, 0.19), (x_c, fy, fz), stripe_uv=True)
    kb.add_box("Trim", (width + 0.04, 0.055, 0.04), (x_c, fy, fz - 0.09))
    if add_brackets:
        for sx in (-width * 0.42, width * 0.42):
            p_wall = (x_c + sx, y_wall - 0.02, z_mount - 0.58)
            p_tip = (x_c + sx, y_wall - math.cos(ang) * (depth * 0.86), z_mount - math.sin(ang) * (depth * 0.86) - 0.03)
            kb.add_tube("Iron", [p_wall, p_tip], 0.024, segs=4)


def add_rolled_shutter(kb, x_c, y_recess, z_bot, bay_w, bay_h, open_frac=0.0):
    """Rolled corrugated metal shop shutter (open_frac=0 closed, 0.5 half-open, 1.0 fully open)."""
    # Rounded shutter roll housing at top of bay
    kb.add_cyl("Pipe", 0.16, 0.16, bay_w - 0.06, 6, (x_c, y_recess - 0.06, z_bot + bay_h - 0.15), rot=(0, math.pi * 0.5, 0))
    sh_h = (bay_h - 0.20) * (1.0 - open_frac)
    if sh_h > 0.18:
        zc = z_bot + bay_h - 0.22 - sh_h * 0.5
        kb.add_box("Shutter", (bay_w - 0.10, 0.07, sh_h), (x_c, y_recess - 0.02, zc))
        # Horizontal corrugation slats
        slats = max(2, int(sh_h / 0.44))
        for i in range(slats):
            sz = zc - sh_h * 0.42 + sh_h * 0.84 * (i / max(1, slats - 1))
            kb.add_box("Shutter", (bay_w - 0.10, 0.038, 0.055), (x_c, y_recess - 0.065, sz))
        # Bottom lock bar
        kb.add_box("Iron", (bay_w - 0.08, 0.085, 0.07), (x_c, y_recess - 0.04, zc - sh_h * 0.5 + 0.035))


def add_louvered_shutter_leaf(kb, hinge_x, y_front, z_c, width, height, angle_rad, side):
    """Angled Old Kolkata louvered wooden shutter leaf (side=-1 left hinge, +1 right hinge)."""
    dx = side * width * 0.5
    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    cx = hinge_x + dx * ca
    cy = y_front - abs(dx * sa)
    rot_z = -side * angle_rad
    kb.add_box("Shutter", (width, 0.05, height), (cx, cy, z_c), rot=(0, 0, rot_z))
    # Twin bold angled louver bands (catches dramatic specular rhythm within tri budget)
    for lz_off in (-height * 0.22, height * 0.22):
        kb.add_box("Shutter", (width * 0.80, 0.075, 0.065), (cx, cy - 0.012, z_c + lz_off), rot=(0.35, 0, rot_z))


def add_recessed_window(kb, x_c, y_front, z_c, w, h, lit=True, shutters=False, arch=False,
                        mullions=True, recess=0.26, seed=0, sill_corbels=True):
    """Deeply recessed architectural window sitting cleanly in front of backing wall at y_front + recess."""
    y_pane = y_front + recess - 0.03
    # Side jamb reveals spanning from backing wall (y_front + recess) to outer facade (y_front)
    kb.add_box("Trim", (0.12, recess + 0.08, h + 0.08), (x_c - w * 0.5 - 0.04, y_front + recess * 0.5, z_c))
    kb.add_box("Trim", (0.12, recess + 0.08, h + 0.08), (x_c + w * 0.5 + 0.04, y_front + recess * 0.5, z_c))
    # Sill ledge + optional corbels
    kb.add_box("Trim", (w + 0.34, recess + 0.24, 0.11), (x_c, y_front + recess * 0.5 - 0.10, z_c - h * 0.5 - 0.05))
    if sill_corbels:
        for sx in (-w * 0.36, w * 0.36):
            kb.add_box("Trim", (0.10, 0.14, 0.14), (x_c + sx, y_front - 0.03, z_c - h * 0.5 - 0.16))
    # Header / arch lintel
    if arch:
        kb.add_arch_lintel("Trim", x_c, y_front - 0.04, z_c + h * 0.5 - 0.02, w * 0.5, w * 0.5 + 0.16, 0.22, segs=3)
    else:
        kb.add_box("Trim", (w + 0.28, recess + 0.14, 0.16), (x_c, y_front + recess * 0.5 - 0.05, z_c + h * 0.5 + 0.08))
    # Recessed glass pane (strictly in front of y_front + recess backing wall!)
    mat_pane = "WindowGlow" if lit else "WindowDark"
    kb.add_box(mat_pane, (w, 0.05, h), (x_c, y_pane, z_c))
    if mullions:
        kb.add_box("Trim", (w, 0.07, 0.05), (x_c, y_pane - 0.035, z_c + h * 0.08))
        kb.add_box("Trim", (0.045, 0.07, h), (x_c, y_pane - 0.035, z_c))
    if shutters:
        rng = random.Random(seed)
        ang_l = math.radians(16 + rng.uniform(0, 14))
        ang_r = math.radians(16 + rng.uniform(0, 14))
        sw = min(0.46, w * 0.42)
        add_louvered_shutter_leaf(kb, x_c - w * 0.5 - 0.08, y_front - 0.04, z_c, sw, h * 0.98, ang_l, -1)
        add_louvered_shutter_leaf(kb, x_c + w * 0.5 + 0.08, y_front - 0.04, z_c, sw, h * 0.98, ang_r, 1)


def add_iron_balcony(kb, x_c, y_front, z_floor, width, depth=1.05, rail_h=0.92, corbels=True):
    """Projecting stone balcony slab with molded edge, corbel brackets & wrought-iron vertical balusters."""
    cy = y_front - depth * 0.5
    kb.add_box("Trim", (width, depth, 0.16), (x_c, cy, z_floor - 0.08))
    kb.add_box("Trim", (width + 0.08, depth + 0.06, 0.06), (x_c, cy - 0.01, z_floor - 0.17))
    if corbels:
        c_count = max(2, int(width / 1.45) + 1)
        for i in range(c_count):
            cx = x_c - width * 0.42 + (width * 0.84) * (i / max(1, c_count - 1))
            kb.add_box("Trim", (0.14, depth * 0.62, 0.24), (cx, y_front - depth * 0.30, z_floor - 0.30))
    # Iron rails (front + sides)
    fy = y_front - depth + 0.06
    kb.add_box("Iron", (width - 0.06, 0.055, 0.055), (x_c, fy, z_floor + rail_h))
    kb.add_box("Iron", (width - 0.06, 0.045, 0.04), (x_c, fy, z_floor + rail_h - 0.14))
    kb.add_box("Iron", (width - 0.06, 0.05, 0.04), (x_c, fy, z_floor + 0.08))
    for sx in (-1, 1):
        px = x_c + sx * (width * 0.5 - 0.05)
        kb.add_box("Iron", (0.05, depth - 0.06, 0.055), (px, cy + 0.02, z_floor + rail_h))
        kb.add_box("Iron", (0.045, depth - 0.06, 0.04), (px, cy + 0.02, z_floor + 0.08))
        # Corner newel post
        kb.add_box("Iron", (0.065, 0.065, rail_h + 0.06), (px, fy, z_floor + rail_h * 0.5))
    # Vertical balusters (spaced crisply at ~0.60m for clean silhouette within 4k tri budget)
    b_count = max(5, int(width / 0.60))
    for i in range(1, b_count):
        bx = x_c - (width * 0.5 - 0.05) + (width - 0.10) * (i / b_count)
        kb.add_box("Iron", (0.034, 0.034, rail_h - 0.06), (bx, fy, z_floor + rail_h * 0.5))
    # Side balusters (1 centered per side)
    for sx in (-1, 1):
        px = x_c + sx * (width * 0.5 - 0.05)
        kb.add_box("Iron", (0.028, 0.028, rail_h - 0.06), (px, y_front - depth * 0.5, z_floor + rail_h * 0.5))


def add_drainpipe(kb, x, y_wall, h_top, floors):
    """External cast-iron vertical drainpipe with rain hopper & floor collar clamps."""
    py = y_wall - 0.10
    kb.add_cyl("Pipe", 0.065, 0.065, h_top - 0.15, 6, (x, py, (h_top + 0.15) * 0.5))
    # Top rain hopper funnel
    kb.add_cyl("Pipe", 0.08, 0.16, 0.24, 6, (x, py - 0.02, h_top - 0.22))
    # Bottom street discharge elbow shoe
    kb.add_box("Pipe", (0.13, 0.24, 0.16), (x, py - 0.08, 0.12))
    for f in range(1, floors + 1):
        z = min(h_top - 0.6, f * 3.0)
        kb.add_box("Iron", (0.19, 0.16, 0.07), (x, y_wall - 0.07, z))


def add_ac_unit(kb, x, y_wall, z, facing_dir=-1, rot_z=0.0):
    """Wall-mounted outdoor AC condenser unit on steel L-brackets."""
    depth = 0.36
    cy = y_wall + facing_dir * (depth * 0.5 + 0.06)
    kb.add_box("AC", (0.86, depth, 0.58), (x, cy, z), rot=(0, 0, rot_z))
    kb.add_cyl("Iron", 0.20, 0.20, 0.05, 8, (x - 0.14, cy + facing_dir * (depth * 0.5), z), rot=(math.pi * 0.5, 0, rot_z))
    # Vent grille side bar
    kb.add_box("Pipe", (0.24, 0.03, 0.28), (x + 0.25, cy + facing_dir * (depth * 0.51), z), rot=(0, 0, rot_z))
    # Steel mounting L-brackets
    for bx in (-0.30, 0.30):
        kb.add_box("Iron", (0.05, depth + 0.10, 0.05), (x + bx, y_wall + facing_dir * (depth * 0.5), z - 0.31))


def add_cornice_with_dentils(kb, w, d, z_top, proj=0.34, dentil_step=0.72):
    """Stepped classical roof cornice with projecting dentil blocks."""
    kb.add_box("Trim", (w + proj * 0.7, d + proj * 0.7, 0.18), (0, -proj * 0.15, z_top - 0.22))
    kb.add_box("Trim", (w + proj * 1.4, d + proj * 1.4, 0.20), (0, -proj * 0.32, z_top))
    count = int(w / max(0.85, dentil_step))
    for i in range(count):
        dx = -w * 0.47 + (w * 0.94) * (i / max(1, count - 1))
        kb.add_box("Trim", (0.14, 0.16, 0.14), (dx, -d * 0.5 - proj * 0.36, z_top - 0.16))


def add_rooftop_tank_and_turret(kb, z_roof, add_turret=True, tank_x=2.3, turret_x=-2.1, roof_mat="Roof", tank_mat="Pipe"):
    """Authentic Kolkata/Tokyo stairwell mumty turret + elevated water tank on steel legs."""
    if add_turret:
        kb.add_box("WallAlt", (2.6, 2.4, 1.95), (turret_x, 0.85, z_roof + 0.975))
        kb.add_box("Trim", (2.82, 2.62, 0.16), (turret_x, 0.85, z_roof + 1.98))
        kb.add_box("Shutter", (0.85, 0.10, 1.55), (turret_x, -0.37, z_roof + 0.78))
    # Overhead cylindrical water tank on braced steel stand
    leg_h = 0.58
    for lx in (-0.52, 0.52):
        for ly in (-0.52, 0.52):
            kb.add_box("Iron", (0.08, 0.08, leg_h), (tank_x + lx, 0.75 + ly, z_roof + leg_h * 0.5))
    kb.add_box("Iron", (1.20, 1.20, 0.08), (tank_x, 0.75, z_roof + leg_h))
    kb.add_cyl(tank_mat, 0.72, 0.72, 1.15, 10, (tank_x, 0.75, z_roof + leg_h + 0.61))
    kb.add_cyl("Iron", 0.75, 0.70, 0.10, 10, (tank_x, 0.75, z_roof + leg_h + 1.22))
    # Small feeder pipe down to roof
    kb.add_cyl("Pipe", 0.04, 0.04, leg_h + 0.5, 5, (tank_x - 0.62, 0.35, z_roof + (leg_h + 0.5) * 0.5))


def add_side_articulation(kb, w, d, z_base, floors, floor_h, wall_mat="Wall"):
    """Prevents side/rear walls from looking like blank flat boxes during curved drifts."""
    for sx in (-1, 1):
        xw = sx * (w * 0.5)
        for y_off in (-1.9, 1.4):
            kb.add_box("Trim", (0.14, 0.34, z_base + floors * floor_h), (xw + sx * 0.04, y_off, (z_base + floors * floor_h) * 0.5))
        for f in range(1, floors):
            zc = z_base + (f - 0.5) * floor_h + 0.1
            kb.add_box("Trim", (0.16, 1.15, 0.12), (xw + sx * 0.05, -0.25, zc + 0.72))
            kb.add_box("WindowDark", (0.06, 0.92, 1.25), (xw + sx * 0.03, -0.25, zc))
            kb.add_box("Trim", (0.18, 1.20, 0.09), (xw + sx * 0.06, -0.25, zc - 0.66))


# ---------------------------------------------------------------------------
# KOLKATA (THE HERO BENCHMARK — 3 variants, heights 11.5m to 17.5m)
# ---------------------------------------------------------------------------

def build_kolkata():
    clear_scene()
    mats = create_city_materials("kolkata")
    W, D = 10.0, 7.5
    variants = [
        # (name, upper_floors, floor_h, gf_h, parapet_h, awning_bays, balcony_floors, turret, tank, pediment, seed)
        ("Bld_Var0", 2, 3.45, 3.70, 0.92, [0, 1, 2], [1], False, False, False, 101),       # ~11.6m classic low veranda block
        ("Bld_Var1", 3, 3.20, 3.60, 0.92, [0, 2], [1, 2], True, True, False, 202),          # ~15.3m incl tank/turret
        ("Bld_Var2", 4, 3.00, 3.70, 0.95, [0, 1, 2], [1, 3], True, False, True, 303),       # ~17.4m grand pediment block
    ]

    for v_idx, (vname, u_floors, fh, gf_h, par_h, awn_bays, bal_floors, has_turret, has_tank, has_ped, seed) in enumerate(variants):
        rng = random.Random(seed)
        kb = KitBuilder(vname, mats)
        roof_z = gf_h + u_floors * fh
        recess = 0.50

        # Recessed core mass so ground shop bays & upper windows sit genuinely inside!
        kb.add_box("Wall", (W, D - recess, roof_z), (0, recess * 0.5, roof_z * 0.5))
        # Side & rear outer skin flush at ±5m and +3.75m
        kb.add_box("WallAlt", (W + 0.08, D + 0.08, 0.42), (0, 0, 0.21))
        # Roof flat slab
        kb.add_box("Roof", (W - 0.30, D - 0.30, 0.16), (0, 0, roof_z + 0.04))

        # Ground floor: deep recessed shop bays framed by projecting masonry pilasters
        bays_x = [-3.15, 0.0, 3.15]
        bay_w = 2.45
        pier_xs = [-4.68, -1.58, 1.58, 4.68]
        for px in pier_xs:
            pw = 0.64 if abs(px) > 4.0 else 0.72
            kb.add_box("WallAlt", (pw, recess + 0.12, gf_h), (px, -D * 0.5 + (recess + 0.12) * 0.5, gf_h * 0.5))
            # Pilaster stone base & capital molding
            kb.add_box("Trim", (pw + 0.14, 0.26, 0.42), (px, -D * 0.5 - 0.04, 0.21))
            kb.add_box("Trim", (pw + 0.16, 0.24, 0.22), (px, -D * 0.5 - 0.05, gf_h - 0.22))

        for bi, bx in enumerate(bays_x):
            open_frac = 0.92 if bi == 1 else (0.48 if (bi + v_idx) % 2 == 0 else 0.08)
            lit = open_frac > 0.3
            # Recessed shop interior wall + glowing pane behind columns
            kb.add_box("WindowGlow" if lit else "WindowDark", (bay_w - 0.18, 0.08, gf_h - 1.10), (bx, -D * 0.5 + recess - 0.05, (gf_h - 0.85) * 0.5))
            # Wooden fascia board frame above bay
            kb.add_box("Trim", (bay_w + 0.12, 0.16, 0.52), (bx, -D * 0.5 - 0.01, gf_h - 0.36))
            kb.add_box("WallAlt", (bay_w - 0.08, 0.06, 0.34), (bx, -D * 0.5 - 0.07, gf_h - 0.36))
            # Rolled corrugated shutter (closed / half-open / open!)
            add_rolled_shutter(kb, bx, -D * 0.5 + 0.18, 0.0, bay_w, gf_h - 0.68, open_frac=open_frac)
            if bi in awn_bays:
                add_striped_awning(kb, bx, -D * 0.5 - 0.02, gf_h - 0.62, width=bay_w + 0.16, depth=1.32, angle_deg=18.0)

        # Ground floor upper lintel & thick belt stringcourse
        kb.add_box("Trim", (W + 0.36, D + 0.36, 0.24), (0, -0.06, gf_h + 0.04))

        # Upper facade uses recessed backing wall at y = -D/2 + 0.26 so window panes sit inside genuine 0.26m shadow recesses!
        upper_h = u_floors * fh
        win_recess = 0.26
        # Backing wall layer closing gap between core (0.50m recess) and window recess (0.26m)
        kb.add_box("Wall", (W, recess - win_recess, upper_h), (0, -D * 0.5 + win_recess + (recess - win_recess) * 0.5, gf_h + upper_h * 0.5))

        # Projecting solid front piers between window bays (spanning from win_recess to outer face -D/2)
        for px in pier_xs:
            pw = 1.48 if abs(px) > 4.0 else 1.18
            kb.add_box("Wall", (pw, win_recess + 0.02, upper_h), (px, -D * 0.5 + win_recess * 0.5, gf_h + upper_h * 0.5))
        # Upper floor pilasters spanning all upper stories
        for px in (-4.72, -1.62, 1.62, 4.72):
            kb.add_box("Trim", (0.36, 0.20, upper_h), (px, -D * 0.5 - 0.05, gf_h + upper_h * 0.5))

        for f in range(u_floors):
            zf = gf_h + f * fh
            zc = zf + fh * 0.52
            # Stringcourse belt between every floor
            if f > 0:
                kb.add_box("Trim", (W + 0.30, D + 0.28, 0.18), (0, -0.05, zf))
            # Solid spandrel dado band beneath window sills flush with outer face
            kb.add_box("WallAlt", (W + 0.02, win_recess + 0.04, 0.58), (0, -D * 0.5 + win_recess * 0.5 - 0.01, zf + 0.29))
            # Solid header spandrel band above windows flush with outer face
            kb.add_box("Wall", (W, win_recess + 0.02, 0.48), (0, -D * 0.5 + win_recess * 0.5, zf + fh - 0.24))

            for bi, bx in enumerate(bays_x):
                lit = rng.random() < (0.62 if f == 0 else 0.50)
                is_bal_door = (f + 1) in bal_floors and (v_idx == 0 or bi == 1 or (v_idx == 2 and f == 0))
                wh = 2.05 if is_bal_door else 1.72
                ww = 1.24 if v_idx != 1 else 1.18
                wz = zf + 1.18 if is_bal_door else zc
                add_recessed_window(
                    kb, bx, -D * 0.5 - 0.02, wz, ww, wh,
                    lit=lit, shutters=True, arch=(f == u_floors - 1),
                    recess=win_recess + 0.02, seed=seed + f * 31 + bi * 7, sill_corbels=not is_bal_door and (bi == 1) and (f == 0),
                )

            # Iconic projecting stone balconies with wrought-iron balusters
            if (f + 1) in bal_floors:
                if v_idx == 0:
                    add_iron_balcony(kb, 0.0, -D * 0.5, zf + 0.16, width=8.6, depth=1.08, rail_h=0.92)
                elif v_idx == 1 and f == 0:
                    add_iron_balcony(kb, 0.0, -D * 0.5, zf + 0.16, width=8.8, depth=1.02, rail_h=0.90)
                else:
                    add_iron_balcony(kb, 0.0, -D * 0.5, zf + 0.16, width=3.45, depth=1.05, rail_h=0.92)

            # Wall-mounted AC units (cleanly tucked below window sills on non-balcony bays, zero shutter/rail overlap!)
            if (f + v_idx) % 2 == 0 and not (v_idx == 0 and f == 0):
                ac_x = -3.15 if f % 2 == 0 else 3.15
                add_ac_unit(kb, ac_x, -D * 0.5 - 0.02, zf + 0.44)
            if v_idx >= 1 and f == 1:
                add_ac_unit(kb, 3.15, -D * 0.5 - 0.02, zf + 0.44)

        # Side articulation so curves don't show bare boxes
        add_side_articulation(kb, W, D, gf_h, u_floors, fh)

        # External cast-iron drainpipes on both flanks
        add_drainpipe(kb, -4.42, -D * 0.5, roof_z, u_floors + 1)
        if v_idx >= 1:
            add_drainpipe(kb, 4.42, -D * 0.5, roof_z, u_floors + 1)

        # Deep molded cornice with dentils + parapet balustrade
        add_cornice_with_dentils(kb, W, D, roof_z, proj=0.38, dentil_step=0.72)
        kb.add_box("WallAlt", (W + 0.10, 0.34, par_h), (0, -D * 0.5 + 0.17, roof_z + par_h * 0.5))
        kb.add_box("WallAlt", (W + 0.10, 0.34, par_h), (0, D * 0.5 - 0.17, roof_z + par_h * 0.5))
        kb.add_box("WallAlt", (0.34, D - 0.68, par_h), (-W * 0.5 + 0.17, 0, roof_z + par_h * 0.5))
        kb.add_box("WallAlt", (0.34, D - 0.68, par_h), (W * 0.5 - 0.17, 0, roof_z + par_h * 0.5))
        kb.add_box("Trim", (W + 0.22, 0.44, 0.12), (0, -D * 0.5 + 0.17, roof_z + par_h + 0.05))
        # Central ornamental balustrade rail panels projecting cleanly in front of parapet (zero z-fighting!)
        for bx in (-3.15, 0.0, 3.15):
            kb.add_box("Iron", (1.68, 0.06, par_h * 0.52), (bx, -D * 0.5 - 0.04, roof_z + par_h * 0.52))
            kb.add_box("Trim", (1.84, 0.10, 0.07), (bx, -D * 0.5 - 0.04, roof_z + par_h * 0.80))
            kb.add_box("Trim", (1.84, 0.10, 0.07), (bx, -D * 0.5 - 0.04, roof_z + par_h * 0.24))

        if has_ped:
            # Keep peak strictly under 17.5m (roof_z=15.7, pediment adds 1.55m -> 17.25m!)
            add_gable_pediment_z = roof_z + par_h
            kb.add_gable_pediment("Trim", 4.10, 0.52, add_gable_pediment_z - 0.1, 0.85, -D * 0.5 + 0.22)
        if has_turret or has_tank:
            # For Var2 (roof_z=15.7), lower turret slightly so max_z stays ~17.45m
            if has_turret and not has_tank:
                kb.add_box("WallAlt", (2.4, 2.2, 1.55), (-1.9, 1.0, roof_z + 0.775))
                kb.add_box("Trim", (2.6, 2.4, 0.15), (-1.9, 1.0, roof_z + 1.58))
                kb.add_box("Shutter", (0.80, 0.08, 1.25), (-1.9, -0.11, roof_z + 0.63))
            else:
                add_rooftop_tank_and_turret(kb, roof_z, add_turret=has_turret)

        parent, _ = kb.finalize()
        parent.location = (0, 0, 0)

    verify_scene_assets("building-kolkata.glb", min_h=11.4, max_h=17.6, max_tris=4700, require_variants=True)
    if PROOF_DIR:
        render_kolkata_proof(os.path.join(PROOF_DIR, "kolkata_buildings_proof.png"))
    export_glb("building-kolkata.glb")


# ---------------------------------------------------------------------------
# TOKYO (3 distinct stepped neo-alley variants, 12.0m to 21.0m)
# ---------------------------------------------------------------------------

def build_tokyo():
    clear_scene()
    mats = create_city_materials("tokyo")
    W, D = 10.0, 7.5
    variants = [
        # (name, lower_floors, setback_floors, floor_h, gf_h, has_stairs, has_billboard, seed)
        ("Bld_Var0", 3, 0, 2.85, 3.30, False, True, 401),   # ~12.4m compact izakaya corner
        ("Bld_Var1", 3, 1, 2.95, 3.35, True, True, 502),    # ~16.8m stepped zakkyo + zigzag stairs
        ("Bld_Var2", 4, 2, 2.72, 3.35, True, True, 603),    # ~20.6m tall stepped neo-alley tower
    ]

    for v_idx, (vname, l_floors, s_floors, fh, gf_h, has_stairs, has_bb, seed) in enumerate(variants):
        rng = random.Random(seed)
        kb = KitBuilder(vname, mats)
        low_top = gf_h + l_floors * fh
        full_top = low_top + s_floors * fh
        recess = 0.45

        # Lower main mass + tiled pilasters (backing recessed 0.22m behind upper outer plane!)
        win_recess = 0.22
        kb.add_box("Wall", (W, D - recess, low_top), (0, recess * 0.5, low_top * 0.5))
        kb.add_box("Wall", (W, recess - win_recess, l_floors * fh), (0, -D * 0.5 + win_recess + (recess - win_recess) * 0.5, gf_h + l_floors * fh * 0.5))
        kb.add_box("Roof", (W - 0.25, D - 0.25, 0.14), (0, 0, low_top + 0.02))

        # Recessed izakaya / konbini ground storefront
        for px in (-4.70, -1.60, 1.60, 4.70):
            kb.add_box("Trim", (0.58, recess + 0.14, gf_h), (px, -D * 0.5 + (recess + 0.14) * 0.5, gf_h * 0.5))
        for bi, bx in enumerate((-3.15, 0.0, 3.15)):
            lit = (bi != 2 or v_idx == 2)
            kb.add_box("WindowGlow" if lit else "WindowDark", (2.40, 0.08, gf_h - 0.90), (bx, -D * 0.5 + recess - 0.04, (gf_h - 0.72) * 0.5))
            kb.add_box("Trim", (2.52, 0.16, 0.48), (bx, -D * 0.5 - 0.02, gf_h - 0.30))
            if bi == 0:
                add_rolled_shutter(kb, bx, -D * 0.5 + 0.18, 0.0, 2.40, gf_h - 0.62, open_frac=0.55 if v_idx != 1 else 0.15)
            else:
                add_striped_awning(kb, bx, -D * 0.5 - 0.02, gf_h - 0.56, width=2.48, depth=1.05, angle_deg=14.0)

        kb.add_box("Trim", (W + 0.24, D + 0.22, 0.18), (0, -0.04, gf_h))

        # Dark tiled concrete pilasters projecting out past outer facade + recessed upper windows
        for px in (-4.75, -2.38, 0.0, 2.38, 4.75):
            kb.add_box("Wall", (0.54, win_recess + 0.02, l_floors * fh), (px, -D * 0.5 + win_recess * 0.5, gf_h + l_floors * fh * 0.5))
            kb.add_box("Trim", (0.28, 0.18, l_floors * fh), (px, -D * 0.5 - 0.05, gf_h + l_floors * fh * 0.5))

        for f in range(l_floors):
            zf = gf_h + f * fh
            kb.add_box("WallAlt", (W, win_recess + 0.02, 0.58), (0, -D * 0.5 + win_recess * 0.5, zf + 0.29))
            kb.add_box("Trim", (W + 0.20, D + 0.18, 0.14), (0, -0.03, zf + fh - 0.05))
            for bi, bx in enumerate((-3.56, -1.18, 1.18, 3.56)):
                if has_stairs and bx > 2.5 and f >= 0:
                    continue  # leave clear wall for exterior zigzag fire stairs
                lit = rng.random() < 0.68
                add_recessed_window(kb, bx, -D * 0.5 - 0.02, zf + fh * 0.52, 1.68, fh * 0.56,
                                    lit=lit, shutters=False, arch=False, recess=win_recess + 0.02, sill_corbels=False)
            # Dense AC condenser banks
            add_ac_unit(kb, -4.02, -D * 0.5 - 0.02, zf + 0.62)
            if f % 2 == 1:
                add_ac_unit(kb, -2.98, -D * 0.5 - 0.02, zf + 0.62)

        # Exterior vertical sign-mount steel brackets projecting forward toward road!
        for z_s in (gf_h + 1.6, gf_h + 4.4):
            if z_s < low_top - 0.4:
                sx = -4.92 if v_idx != 1 else 4.92
                kb.add_box("Iron", (0.10, 0.95, 0.08), (sx, -D * 0.5 - 0.48, z_s))
                kb.add_box("Iron", (0.10, 0.95, 0.08), (sx, -D * 0.5 - 0.48, z_s + 1.25))
                kb.add_box("Trim", (0.12, 0.85, 1.65), (sx, -D * 0.5 - 0.68, z_s + 0.62))

        # Exterior zigzag steel fire stairs/balconies on Var1 & Var2!
        if has_stairs:
            sx = 3.55
            for f in range(l_floors):
                zf = gf_h + f * fh
                add_iron_balcony(kb, sx, -D * 0.5, zf + 0.12, width=2.45, depth=0.95, rail_h=0.92, corbels=False)
                if f < l_floors - 1:
                    # Angled diagonal stair stringer connecting landings
                    p0 = (sx - 0.85, -D * 0.5 - 0.72, zf + 0.14)
                    p1 = (sx + 0.85, -D * 0.5 - 0.72, zf + fh + 0.14)
                    kb.add_tube("Iron", [p0, p1], 0.055, segs=4)
                    kb.add_tube("Iron", [(p0[0], p0[1] - 0.05, p0[2] + 0.85), (p1[0], p1[1] - 0.05, p1[2] + 0.85)], 0.025, segs=4)

        # Stepped upper setback stories on Var1 & Var2
        if s_floors > 0:
            sb_w = W - 1.3
            sb_d = D - 1.4
            sb_y = 0.62
            kb.add_box("WallAlt", (sb_w, sb_d, s_floors * fh), (0, sb_y, low_top + s_floors * fh * 0.5))
            kb.add_box("Roof", (sb_w - 0.18, sb_d - 0.18, 0.14), (0, sb_y, full_top + 0.02))
            for f in range(s_floors):
                zf = low_top + f * fh
                kb.add_box("Trim", (sb_w + 0.18, sb_d + 0.18, 0.14), (0, sb_y, zf + fh - 0.04))
                for bx in (-2.5, 0.0, 2.5):
                    add_recessed_window(kb, bx, sb_y - sb_d * 0.5 - 0.14, zf + fh * 0.52, 1.55, fh * 0.58,
                                        lit=(rng.random() < 0.72), shutters=False, arch=False, recess=0.12, sill_corbels=False)
            # Terrace guardrail on setback edge
            kb.add_box("Iron", (W - 0.2, 0.05, 0.05), (0, -D * 0.5 + 0.08, low_top + 1.0))
            for bx in (-4.4, -2.2, 0.0, 2.2, 4.4):
                kb.add_box("Iron", (0.04, 0.04, 0.98), (bx, -D * 0.5 + 0.08, low_top + 0.5))

        # Rooftop guardrails + billboard steel gantry + drainpipe
        add_drainpipe(kb, -4.55, -D * 0.5, low_top, l_floors + 1)
        add_side_articulation(kb, W, D, gf_h, l_floors, fh)
        top_w = W - 1.3 if s_floors > 0 else W
        top_d = D - 1.4 if s_floors > 0 else D
        top_y = 0.62 if s_floors > 0 else 0.0
        kb.add_box("Iron", (top_w - 0.16, 0.05, 0.05), (0, top_y - top_d * 0.5 + 0.08, full_top + 0.95))
        for bx in (-top_w * 0.42, -top_w * 0.14, top_w * 0.14, top_w * 0.42):
            kb.add_box("Iron", (0.04, 0.04, 0.95), (bx, top_y - top_d * 0.5 + 0.08, full_top + 0.48))

        if has_bb:
            bb_h = 0.58 if v_idx == 0 else (1.35 if v_idx == 1 else 1.12)
            # Rooftop steel billboard frame
            for bx in (-2.0, 2.0):
                kb.add_box("Iron", (0.10, 0.10, bb_h), (bx, top_y - top_d * 0.5 + 0.85, full_top + bb_h * 0.5))
            kb.add_box("WindowGlow" if v_idx == 2 else "Trim", (4.9, 0.18, bb_h * 0.80), (0, top_y - top_d * 0.5 + 0.72, full_top + bb_h * 0.58))
            kb.add_box("Iron", (5.1, 0.24, 0.08), (0, top_y - top_d * 0.5 + 0.72, full_top + bb_h))
            kb.add_box("AC", (1.25, 0.95, min(0.85, bb_h * 0.7)), (3.0, top_y + 1.0, full_top + min(0.85, bb_h * 0.7) * 0.5))

        parent, _ = kb.finalize()
        parent.location = (0, 0, 0)

    verify_scene_assets("building-tokyo.glb", min_h=11.8, max_h=21.2, max_tris=4600, require_variants=True)
    export_glb("building-tokyo.glb")


# ---------------------------------------------------------------------------
# LONDON (3 distinct Victorian mansion-block variants, 12.0m to 16.5m)
# ---------------------------------------------------------------------------

def build_london():
    clear_scene()
    mats = create_city_materials("london")
    W, D = 10.0, 7.5
    variants = [
        # (name, u_floors, fh, gf_h, roof_h, bay_win, pub_awn, seed)
        ("Bld_Var0", 2, 3.00, 3.45, 2.25, True, True, 701),    # ~12.4m corner pub & mansard
        ("Bld_Var1", 3, 2.75, 3.55, 2.15, True, False, 802),   # ~14.6m Victorian mansion block
        ("Bld_Var2", 3, 3.15, 3.65, 2.45, False, True, 903),   # ~16.4m grand Edwardian terrace
    ]

    for v_idx, (vname, u_floors, fh, gf_h, roof_h, has_bays, has_pub_awn, seed) in enumerate(variants):
        rng = random.Random(seed)
        kb = KitBuilder(vname, mats)
        wall_top = gf_h + u_floors * fh
        recess = 0.44

        # Rusticated stone base + brick upper mass (front recessed 0.22m so upper windows sit cleanly visible!)
        win_recess = 0.22
        kb.add_box("WallAlt", (W + 0.08, D + 0.08, gf_h), (0, 0, gf_h * 0.5))
        kb.add_box("Wall", (W, D - win_recess, u_floors * fh), (0, win_recess * 0.5, gf_h + u_floors * fh * 0.5))
        # Outer front masonry piers framing each sash window bay
        for px in (-4.55, -1.50, 1.50, 4.55):
            pw = 1.05 if abs(px) > 4.0 else 1.25
            kb.add_box("Wall", (pw, win_recess + 0.02, u_floors * fh), (px, -D * 0.5 + win_recess * 0.5, gf_h + u_floors * fh * 0.5))

        # Corner quoins (alternating long/short stone blocks along left & right edges!)
        q_count = int((gf_h + u_floors * fh) / 0.55)
        for qi in range(q_count):
            qz = 0.28 + qi * 0.55
            qw = 0.52 if qi % 2 == 0 else 0.34
            for sx in (-1, 1):
                kb.add_box("Trim", (qw, 0.14, 0.40), (sx * (W * 0.5 - qw * 0.42), -D * 0.5 - 0.04, qz))

        # Ground floor pub/shop bays
        for bi, bx in enumerate((-3.0, 0.0, 3.0)):
            lit = (bi != 2 or v_idx == 1)
            kb.add_box("WindowGlow" if lit else "WindowDark", (2.10, 0.08, gf_h - 0.96), (bx, -D * 0.5 - 0.02, (gf_h - 0.58) * 0.5))
            kb.add_box("Trim", (2.28, 0.20, 0.26), (bx, -D * 0.5 - 0.06, gf_h - 0.38))
            kb.add_box("Trim", (0.20, 0.22, gf_h - 0.45), (bx - 1.12, -D * 0.5 - 0.04, (gf_h - 0.45) * 0.5))
            kb.add_box("Trim", (0.20, 0.22, gf_h - 0.45), (bx + 1.12, -D * 0.5 - 0.04, (gf_h - 0.45) * 0.5))
            if has_pub_awn and bi in (0, 1):
                add_striped_awning(kb, bx, -D * 0.5 - 0.04, gf_h - 0.56, width=2.24, depth=1.18, angle_deg=17.0)

        kb.add_box("Trim", (W + 0.32, D + 0.30, 0.22), (0, -0.05, gf_h))

        # Upper floors: projecting Victorian bay windows + arched sash windows + cast-iron balconies
        for f in range(u_floors):
            zf = gf_h + f * fh
            zc = zf + fh * 0.52
            kb.add_box("Wall", (W, win_recess + 0.02, 0.52), (0, -D * 0.5 + win_recess * 0.5, zf + 0.26))
            kb.add_box("Wall", (W, win_recess + 0.02, 0.44), (0, -D * 0.5 + win_recess * 0.5, zf + fh - 0.22))
            if f > 0:
                kb.add_box("Trim", (W + 0.24, D + 0.22, 0.16), (0, -0.04, zf))

            for bi, bx in enumerate((-3.0, 0.0, 3.0)):
                if has_bays and bi in (0, 2) and f == 0:
                    # Projecting Victorian bay window volume!
                    kb.add_box("WallAlt", (2.15, 0.92, fh - 0.14), (bx, -D * 0.5 - 0.46, zf + (fh - 0.14) * 0.5))
                    kb.add_box("Trim", (2.30, 1.04, 0.16), (bx, -D * 0.5 - 0.50, zf + fh - 0.12))
                    kb.add_box("WindowGlow" if rng.random() < 0.7 else "WindowDark", (1.52, 0.08, 1.56), (bx, -D * 0.5 - 0.91, zc))
                    kb.add_box("Trim", (1.60, 0.10, 0.06), (bx, -D * 0.5 - 0.94, zc + 0.1))
                    kb.add_box("Trim", (0.05, 0.10, 1.56), (bx, -D * 0.5 - 0.94, zc))
                else:
                    lit = rng.random() < 0.58
                    add_recessed_window(kb, bx, -D * 0.5 - 0.02, zc, 1.24, min(1.80, fh * 0.62),
                                        lit=lit, shutters=(v_idx == 2), arch=(f == u_floors - 1),
                                        recess=win_recess + 0.02, seed=seed + f * 17 + bi * 5)

            if f == 0 and not has_bays:
                add_iron_balcony(kb, 0.0, -D * 0.5, zf + 0.12, width=8.6, depth=0.98, rail_h=0.90)
            elif f == 1:
                add_iron_balcony(kb, 0.0, -D * 0.5, zf + 0.12, width=3.15, depth=0.92, rail_h=0.88)

        add_side_articulation(kb, W, D, gf_h, u_floors, fh)
        add_drainpipe(kb, -4.40, -D * 0.5, wall_top, u_floors + 1)
        add_cornice_with_dentils(kb, W, D, wall_top, proj=0.34, dentil_step=0.74)

        # Pitched slate mansard roof + dormer windows + brick chimneys!
        kb.add_prism_roof("Roof", W * 0.5 + 0.05, D * 0.5 + 0.05, W * 0.5 - 0.95, D * 0.5 - 1.15, wall_top + 0.05, wall_top + roof_h)
        # Lead ridge crest trim
        kb.add_box("Trim", (W - 1.85, D - 2.25, 0.12), (0, 0, wall_top + roof_h + 0.02))
        for dx in (-2.85, 0.0, 2.85):
            # Dormer box projecting through mansard slope
            dz = wall_top + roof_h * 0.44
            kb.add_box("WallAlt", (1.28, 1.35, 1.42), (dx, -D * 0.5 + 0.72, dz))
            kb.add_gable_pediment("Roof", 1.48, 1.50, dz + 0.71, 0.48, -D * 0.5 + 0.72)
            kb.add_box("WindowGlow" if rng.random() < 0.65 else "WindowDark", (0.86, 0.08, 1.02), (dx, -D * 0.5 + 0.04, dz - 0.04))
            kb.add_box("Trim", (0.98, 0.14, 0.09), (dx, -D * 0.5 + 0.01, dz - 0.58))

        # Twin brick chimney stacks with terracotta pots (clipped cleanly inside height ceiling)
        chim_h = min(0.88, max(0.42, 16.3 - (wall_top + roof_h)))
        for cx in (-3.6, 3.6):
            kb.add_box("Wall", (1.05, 0.78, chim_h), (cx, 0.35, wall_top + roof_h + chim_h * 0.5))
            kb.add_box("Trim", (1.18, 0.90, 0.10), (cx, 0.35, wall_top + roof_h + chim_h))
            for px in (-0.25, 0.25):
                kb.add_cyl("WallAlt", 0.11, 0.09, 0.30, 7, (cx + px, 0.35, wall_top + roof_h + chim_h + 0.18))

        parent, _ = kb.finalize()
        parent.location = (0, 0, 0)

    verify_scene_assets("building-london.glb", min_h=11.8, max_h=16.8, max_tris=4600, require_variants=True)
    export_glb("building-london.glb")


# ---------------------------------------------------------------------------
# STREET PROPS (street-props.glb — every top-level node centered & grounded Z=0)
# ---------------------------------------------------------------------------

def build_props():
    clear_scene()
    mats = {
        "Iron": make_mat("Iron", (0.09, 0.10, 0.12), metallic=0.88, roughness=0.38),
        "Pipe": make_mat("Pipe", (0.36, 0.37, 0.35), metallic=0.10, roughness=0.86),  # concrete pole / grey steel
        "AC": make_mat("AC", (0.28, 0.31, 0.34), metallic=0.65, roughness=0.45),      # transformer drum
        "Trim": make_mat("Trim", (0.32, 0.21, 0.12), roughness=0.76),                 # timber counter / crossarms
        "WallAlt": make_mat("WallAlt", (0.48, 0.34, 0.20), roughness=0.82),           # wooden crates
        "Roof": make_mat("Roof", (0.22, 0.24, 0.27), metallic=0.55, roughness=0.52),  # corrugated stall roof
        "Awning": make_mat("Awning", (0.10, 0.44, 0.37), roughness=0.78,
                           image=make_striped_image("StallAwningStripes", (0.09, 0.42, 0.35), (0.86, 0.78, 0.62), stripe_px=16)),
        "LampGlass": make_mat("LampGlass", (1.0, 0.80, 0.48), roughness=0.10,
                              emission=(1.0, 0.68, 0.32), emission_strength=9.5),
        "LampGlassCool": make_mat("LampGlassCool", (0.84, 0.94, 1.0), roughness=0.08,
                                  emission=(0.76, 0.90, 1.0), emission_strength=9.5),
        "ConeOrange": make_mat("ConeOrange", (0.95, 0.26, 0.04), roughness=0.42),
        "ConeWhite": make_mat("ConeWhite", (0.92, 0.92, 0.94), roughness=0.35),
        "StoolRed": make_mat("StoolRed", (0.78, 0.12, 0.14), roughness=0.38),
        "StoolBlue": make_mat("StoolBlue", (0.10, 0.36, 0.76), roughness=0.38),
    }

    bulb_offsets = {}

    # 1. Lamp_Kolkata (6.6m ornate fluted heritage cast-iron lamp, scrolled bracket -> -X)
    lk = KitBuilder("Lamp_Kolkata", mats)
    lk.add_cyl("Iron", 0.28, 0.24, 0.34, 8, (0, 0, 0.17), smooth=False)
    lk.add_cyl("Iron", 0.22, 0.16, 0.68, 8, (0, 0, 0.68), smooth=False)
    lk.add_cyl("Iron", 0.20, 0.20, 0.10, 10, (0, 0, 1.04))
    lk.add_fluted_cyl("Iron", 0.115, 0.072, 4.35, 10, (0, 0, 3.22))
    lk.add_cyl("Iron", 0.13, 0.13, 0.10, 10, (0, 0, 2.55))
    lk.add_cyl("Iron", 0.12, 0.09, 0.16, 10, (0, 0, 5.42))
    # Finial atop shaft
    lk.add_cyl("Iron", 0.075, 0.015, 0.26, 8, (0, 0, 5.65))
    # Ornate arched bracket arm extending toward -X
    arm_pts = [
        (0.0, 0.0, 5.18),
        (-0.32, 0.0, 5.56),
        (-0.74, 0.0, 6.02),
        (-1.18, 0.0, 6.32),
        (-1.55, 0.0, 6.46),
    ]
    lk.add_tube("Iron", arm_pts, 0.042, segs=6)
    # Decorative lower S-scroll brace
    scroll_pts = [
        (0.0, 0.0, 4.46),
        (-0.28, 0.0, 4.72),
        (-0.46, 0.0, 5.12),
        (-0.70, 0.0, 5.44),
        (-1.05, 0.0, 5.72),
        (-1.26, 0.0, 6.02),
    ]
    lk.add_tube("Iron", scroll_pts, 0.025, segs=5)
    # Upper C-scroll curl
    curl_pts = [
        (-0.38, 0.0, 5.68),
        (-0.52, 0.0, 5.96),
        (-0.72, 0.0, 5.98),
        (-0.80, 0.0, 5.78),
        (-0.68, 0.0, 5.64),
    ]
    lk.add_tube("Iron", curl_pts, 0.020, segs=5)
    # Hanging hexagonal glass lantern head (peaking at 6.60m!)
    kx, ky, kz = -1.55, 0.0, 6.04
    lk.add_cyl("Iron", 0.03, 0.03, 0.16, 6, (kx, ky, 6.40))
    lk.add_cyl("Iron", 0.30, 0.05, 0.24, 6, (kx, ky, 6.32), smooth=False)
    lk.add_cyl("Iron", 0.035, 0.01, 0.16, 6, (kx, ky, 6.52))  # peak = 6.60m
    lk.add_cyl("LampGlass", 0.16, 0.23, 0.36, 6, (kx, ky, kz), smooth=False)
    lk.add_cyl("Iron", 0.17, 0.12, 0.08, 6, (kx, ky, 5.82), smooth=False)
    for s in range(6):
        a = 2.0 * math.pi * s / 6
        p0 = (kx + math.cos(a) * 0.165, ky + math.sin(a) * 0.165, 5.85)
        p1 = (kx + math.cos(a) * 0.24, ky + math.sin(a) * 0.24, 6.21)
        lk.add_tube("Iron", [p0, p1], 0.014, segs=4)
    lk.finalize()
    bulb_offsets["Lamp_Kolkata"] = (kx, ky, kz)

    # 2. Lamp_London (6.4m Victorian double-scroll iron lamppost)
    ll = KitBuilder("Lamp_London", mats)
    ll.add_cyl("Iron", 0.30, 0.25, 0.36, 8, (0, 0, 0.18), smooth=False)
    ll.add_cyl("Iron", 0.23, 0.15, 0.88, 8, (0, 0, 0.80), smooth=False)
    ll.add_cyl("Iron", 0.18, 0.18, 0.10, 10, (0, 0, 1.28))
    ll.add_fluted_cyl("Iron", 0.11, 0.072, 3.85, 10, (0, 0, 3.22))
    ll.add_cyl("Iron", 0.16, 0.12, 0.20, 8, (0, 0, 5.20), smooth=False)
    # Ladder bar + Victorian double-scroll side brackets
    ll.add_box("Iron", (0.76, 0.06, 0.06), (0, 0, 4.96))
    for sx in (-1, 1):
        sc = [
            (sx * 0.10, 0.0, 4.55),
            (sx * 0.26, 0.0, 4.72),
            (sx * 0.34, 0.0, 4.98),
            (sx * 0.26, 0.0, 5.22),
            (sx * 0.14, 0.0, 5.34),
        ]
        ll.add_tube("Iron", sc, 0.024, segs=5)
        ll.add_cyl("Iron", 0.045, 0.015, 0.14, 6, (sx * 0.38, 0.0, 5.05))
    # Hexagonal crown lantern
    lz = 5.72
    ll.add_cyl("Iron", 0.16, 0.22, 0.14, 6, (0, 0, 5.37), smooth=False)
    ll.add_cyl("LampGlass", 0.20, 0.28, 0.56, 6, (0, 0, lz), smooth=False)
    ll.add_cyl("Iron", 0.34, 0.10, 0.24, 6, (0, 0, 6.12), smooth=False)
    ll.add_cyl("Iron", 0.06, 0.015, 0.18, 6, (0, 0, 6.31))  # peak = 6.40m
    for s in range(6):
        a = 2.0 * math.pi * s / 6
        ll.add_tube("Iron", [(math.cos(a) * 0.21, math.sin(a) * 0.21, 5.44),
                             (math.cos(a) * 0.29, math.sin(a) * 0.29, 6.00)], 0.015, segs=4)
    ll.finalize()
    bulb_offsets["Lamp_London"] = (0.0, 0.0, lz)

    # 3. Lamp_Tokyo (7.4m sleek curved steel gooseneck LED streetlamp)
    lt = KitBuilder("Lamp_Tokyo", mats)
    lt.add_box("Pipe", (0.42, 0.42, 0.62), (0, 0, 0.31))
    lt.add_cyl("Iron", 0.16, 0.16, 0.06, 8, (0, 0, 0.65))
    gooseneck = [
        (0.0, 0.0, 0.65),
        (0.0, 0.0, 5.45),
        (-0.08, 0.0, 6.20),
        (-0.34, 0.0, 6.82),
        (-0.84, 0.0, 7.22),
        (-1.46, 0.0, 7.34),
        (-1.98, 0.0, 7.30),
    ]
    lt.add_tube("Iron", gooseneck, [0.105, 0.082, 0.078, 0.072, 0.064, 0.056, 0.048], segs=8)
    # Sleek flat LED head (top ~7.40m)
    lt.add_box("Iron", (0.68, 0.28, 0.11), (-2.12, 0.0, 7.29), rot=(0, math.radians(-5), 0))
    lt.add_box("LampGlassCool", (0.56, 0.18, 0.04), (-2.12, 0.0, 7.23), rot=(0, math.radians(-5), 0))
    lt.finalize()
    bulb_offsets["Lamp_Tokyo"] = (-2.12, 0.0, 7.22)

    # 4. StreetStall (detailed covered tea/noodle stall facing -X)
    ls = KitBuilder("StreetStall", mats)
    # Base wooden counter body + recessed kick skirt + serving top
    ls.add_box("Trim", (1.28, 2.72, 0.92), (0.05, 0.0, 0.46))
    ls.add_box("WallAlt", (1.46, 2.92, 0.08), (0.0, 0.0, 0.96))
    # Rear modesty board & kettle shelf
    ls.add_box("Trim", (0.10, 2.72, 1.35), (0.66, 0.0, 1.62))
    ls.add_box("WallAlt", (0.34, 2.55, 0.06), (0.48, 0.0, 1.48))
    # Tiny aluminum tea kettle & jars on shelf/counter
    ls.add_cyl("Pipe", 0.13, 0.11, 0.20, 8, (-0.18, 0.55, 1.10))
    ls.add_cyl("Pipe", 0.08, 0.08, 0.22, 7, (0.44, -0.45, 1.62))
    ls.add_cyl("Pipe", 0.07, 0.07, 0.18, 7, (0.44, 0.20, 1.60))
    # 4 iron frame posts
    for px in (-0.64, 0.64):
        for py in (-1.34, 1.34):
            h = 2.28 if px < 0 else 2.56
            ls.add_box("Iron", (0.075, 0.075, h), (px, py, h * 0.5))
    # Sloped corrugated striped awning roof
    ls.add_box("Awning", (2.05, 3.24, 0.08), (-0.12, 0.0, 2.42), rot=(0, math.radians(-10), 0), stripe_uv=True)
    for ri in range(11):
        ry = -1.52 + 3.04 * (ri / 10.0)
        ls.add_box("Roof", (2.02, 0.055, 0.04), (-0.12, ry, 2.47), rot=(0, math.radians(-10), 0))
    # Hanging warm Edison bulbs under front eaves
    for by in (-1.10, -0.36, 0.36, 1.10):
        ls.add_cyl("Iron", 0.012, 0.012, 0.16, 5, (-0.90, by, 2.18))
        ls.add_cyl("LampGlass", 0.055, 0.04, 0.11, 7, (-0.90, by, 2.06))
    # 2 wooden crates beside stall
    for (cx, cy, cz, sz) in [(-0.42, 1.80, 0.22, 0.44), (-0.36, 1.78, 0.62, 0.36)]:
        ls.add_box("WallAlt", (sz, sz * 1.15, sz), (cx, cy, cz))
        ls.add_box("Trim", (sz + 0.03, sz * 1.15 + 0.03, 0.06), (cx, cy, cz + sz * 0.32))
        ls.add_box("Trim", (sz + 0.03, sz * 1.15 + 0.03, 0.06), (cx, cy, cz - sz * 0.32))
    # 2 colorful molded plastic stools in front of counter
    for (sx, sy, smat) in [(-1.05, -0.62, "StoolRed"), (-1.08, 0.48, "StoolBlue")]:
        ls.add_box(smat, (0.32, 0.32, 0.05), (sx, sy, 0.46))
        for lx in (-0.13, 0.13):
            for ly in (-0.13, 0.13):
                ls.add_box(smat, (0.045, 0.045, 0.44), (sx + lx, sy + ly, 0.22))
        ls.add_box(smat, (0.28, 0.03, 0.035), (sx, sy - 0.13, 0.14))
        ls.add_box(smat, (0.28, 0.03, 0.035), (sx, sy + 0.13, 0.14))
    ls.finalize()

    # 5. Cone (striped reflective traffic cone, grounded Z=0)
    lc = KitBuilder("Cone", mats)
    lc.add_box("Iron", (0.44, 0.44, 0.055), (0, 0, 0.0275))
    lc.add_cyl("ConeOrange", 0.17, 0.048, 0.72, 12, (0, 0, 0.415))
    lc.add_cyl("ConeWhite", 0.136, 0.114, 0.12, 12, (0, 0, 0.36))
    lc.add_cyl("ConeWhite", 0.098, 0.080, 0.10, 12, (0, 0, 0.56))
    lc.finalize()

    # 6. Bollard (cast-iron street bollard with reflective collar, grounded Z=0)
    lbo = KitBuilder("Bollard", mats)
    lbo.add_cyl("Iron", 0.15, 0.13, 0.14, 12, (0, 0, 0.07))
    lbo.add_fluted_cyl("Iron", 0.105, 0.092, 0.64, 10, (0, 0, 0.46))
    lbo.add_cyl("ConeWhite", 0.106, 0.106, 0.09, 12, (0, 0, 0.74))
    lbo.add_cyl("Iron", 0.112, 0.095, 0.06, 12, (0, 0, 0.82))
    lbo.add_cyl("Iron", 0.095, 0.03, 0.10, 12, (0, 0, 0.90))
    lbo.finalize()

    # 7. UtilityPole (authentic Kolkata/Tokyo concrete power pole + crossarms + transformer drum)
    lu = KitBuilder("UtilityPole", mats)
    lu.add_cyl("Pipe", 0.19, 0.115, 8.60, 8, (0, 0, 4.30), smooth=False)
    # Climbing steel step pegs alternating sides
    for pi in range(8):
        pz = 2.4 + pi * 0.65
        sx = 1 if pi % 2 == 0 else -1
        lu.add_box("Iron", (0.04, 0.20, 0.03), (0.0, sx * 0.20, pz))
    # Twin timber/steel crossarms (perpendicular to road = along Y so wires run down street!)
    for az in (7.45, 8.20):
        lu.add_box("Iron", (0.28, 0.28, 0.12), (0, 0, az))
        lu.add_box("Trim", (0.14, 2.35, 0.13), (-0.14, 0.0, az))
        # Diagonal steel V-braces
        for sy in (-1, 1):
            lu.add_tube("Iron", [(-0.14, 0.0, az - 0.56), (-0.14, sy * 0.72, az - 0.04)], 0.022, segs=4)
        # Ribbed ceramic pin insulators
        for iy in (-1.02, -0.52, 0.52, 1.02):
            lu.add_cyl("ConeWhite", 0.055, 0.035, 0.18, 8, (-0.14, iy, az + 0.14))
            lu.add_cyl("ConeWhite", 0.070, 0.070, 0.04, 8, (-0.14, iy, az + 0.11))
    # Pole-mounted transformer drum + cooling fins + HV bushings
    tx, ty, tz = -0.50, 0.0, 5.75
    lu.add_box("Iron", (0.42, 0.22, 0.08), (-0.25, 0.0, tz + 0.34))
    lu.add_box("Iron", (0.42, 0.22, 0.08), (-0.25, 0.0, tz - 0.34))
    lu.add_cyl("AC", 0.34, 0.34, 1.08, 12, (tx, ty, tz))
    lu.add_cyl("Iron", 0.36, 0.36, 0.07, 12, (tx, ty, tz + 0.56))
    for fy in (-0.22, 0.0, 0.22):
        lu.add_box("AC", (0.16, 0.04, 0.86), (tx - 0.33, fy, tz))
    for by in (-0.14, 0.14):
        lu.add_cyl("ConeWhite", 0.045, 0.025, 0.26, 7, (tx, by, tz + 0.72))
    lu.finalize()

    print("=== LAMP BULB OFFSETS ===")
    for name, (bx, by, bz) in bulb_offsets.items():
        # Three.js (x, z, -y) under export_yup=True
        print(f"BULB {name}: blender=[{bx:.3f}, {by:.3f}, {bz:.3f}]  threejs=[{bx:.3f}, {bz:.3f}, {-by:.3f}]")

    verify_scene_assets("street-props.glb", min_h=0.65, max_h=8.85, max_tris=2500, require_variants=False)
    export_glb("street-props.glb")


# ---------------------------------------------------------------------------
# Verification & Proof Rendering
# ---------------------------------------------------------------------------

def verify_scene_assets(label, min_h, max_h, max_tris, require_variants=True):
    tops = [o for o in bpy.data.objects if o.parent is None and o.type == "EMPTY"]
    if require_variants:
        names = sorted(o.name for o in tops)
        assert names == ["Bld_Var0", "Bld_Var1", "Bld_Var2"], f"{label}: unexpected variants {names}"

    deps = bpy.context.evaluated_depsgraph_get()
    print(f"=== VERIFY {label} ===")
    errors = []
    for top in sorted(tops, key=lambda o: o.name):
        children = [o for o in top.children_recursive if o.type == "MESH"]
        assert children, f"{label}/{top.name}: no mesh children!"
        min_x = min_y = min_z = 1e9
        max_x = max_y = max_z = -1e9
        tris = 0
        uv_ok = True
        front_win_y = []
        for ch in children:
            me = ch.data
            me.calc_loop_triangles()
            tris += len(me.loop_triangles)
            mat_name = ch.data.materials[0].name if ch.data.materials else ""
            if mat_name in ("Wall", "WallAlt", "Roof") and len(me.uv_layers) == 0:
                uv_ok = False
            mw = ch.matrix_world
            for corner in ch.bound_box:
                wc = mw @ Vector(corner)
                min_x = min(min_x, wc.x); max_x = max(max_x, wc.x)
                min_y = min(min_y, wc.y); max_y = max(max_y, wc.y)
                min_z = min(min_z, wc.z); max_z = max(max_z, wc.z)
            if mat_name == "Awning":
                front_win_y.append(sum((mw @ Vector(c)).y for c in ch.bound_box) / 8.0)

        h = max_z - min_z
        print(f"  {top.name:12s} | tris={tris:4d} | x=[{min_x:5.2f},{max_x:5.2f}] y=[{min_y:5.2f},{max_y:5.2f}] z=[{min_z:5.2f},{max_z:5.2f}] | h={h:5.2f}m | uv={uv_ok}")
        if abs(min_z) >= 0.08:
            errors.append(f"{label}/{top.name}: not grounded (min_z={min_z:.3f})")
        if not uv_ok:
            errors.append(f"{label}/{top.name}: missing UVs on Wall/WallAlt/Roof!")
        if not (min_h <= h <= max_h):
            errors.append(f"{label}/{top.name}: height {h:.2f} outside [{min_h},{max_h}]")
        if tris > max_tris:
            errors.append(f"{label}/{top.name}: tris {tris} exceeds budget {max_tris}")
        if require_variants and front_win_y:
            avg_awn_y = sum(front_win_y) / len(front_win_y)
            if avg_awn_y >= -2.5:
                errors.append(f"{label}/{top.name}: awning not facing -Y (avg_y={avg_awn_y:.2f})")
    if errors:
        raise AssertionError(" | ".join(errors))


def render_kolkata_proof(out_path):
    """Side-by-side Workbench/EEVEE proof render of Kolkata Bld_Var0, Bld_Var1, Bld_Var2."""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    # Temporarily spread the 3 variants along X for visual inspection
    saved_locs = {}
    for i, name in enumerate(("Bld_Var0", "Bld_Var1", "Bld_Var2")):
        obj = bpy.data.objects.get(name)
        if obj:
            saved_locs[name] = obj.location.copy()
            obj.location = ((i - 1) * 12.2, 0.0, 0.0)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 640
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 16
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = out_path

    # Moody warm-night-ish sky so emissive windows pop while shadows stay crisp
    world = bpy.data.worlds.new("ProofWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.045, 0.065, 0.125, 1.0)
        bg.inputs[1].default_value = 1.0
    scene.world = world

    # Ground plane (removed after render)
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, -0.01))
    ground = bpy.context.active_object
    ground.data.materials.append(make_mat("ProofGround", (0.10, 0.11, 0.13), roughness=0.55))

    # Warm key + cool rim lights
    l1_data = bpy.data.lights.new("Key", type="SUN")
    l1_data.energy = 2.6
    l1_data.color = (1.0, 0.80, 0.58)
    l1 = bpy.data.objects.new("Key", l1_data)
    l1.rotation_euler = (math.radians(52), math.radians(15), math.radians(-38))
    scene.collection.objects.link(l1)

    l2_data = bpy.data.lights.new("Fill", type="AREA")
    l2_data.energy = 1600.0
    l2_data.size = 18.0
    l2_data.color = (0.55, 0.70, 1.0)
    l2 = bpy.data.objects.new("Fill", l2_data)
    l2.location = (18, -22, 16)
    l2.rotation_euler = (math.radians(58), 0, math.radians(38))
    scene.collection.objects.link(l2)

    cam_data = bpy.data.cameras.new("ProofCam")
    cam_data.lens = 30
    cam = bpy.data.objects.new("ProofCam", cam_data)
    cam.location = (8.0, -47.0, 11.2)
    direction = Vector((0.0, 0.0, 8.2)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam

    bpy.ops.render.render(write_still=True)
    print("PROOF_RENDERED:", out_path)

    # Clean up proof helpers & restore variant positions to (0, 0, 0) before export!
    for tmp in (ground, l1, l2, cam):
        bpy.data.objects.remove(tmp, do_unlink=True)
    for name, loc in saved_locs.items():
        bpy.data.objects[name].location = loc
    bpy.context.view_layer.update()


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_texcoords=True,
        export_normals=True,
    )
    size_kb = os.path.getsize(path) / 1024.0
    print(f"EXPORTED: {path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    build_props()
    build_kolkata()
    build_tokyo()
    build_london()
    print("ALL_STREET_ASSETS_DONE")
