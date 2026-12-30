#!/usr/bin/env python3
"""
Download verified CC0 assets from Poly Haven (live API) and generate high-res
authentic signage, taxi lightbox, license plate, seamless puddle mask,
2x2 road decal atlas, and warm multi-room interiors for Nightline Drift.

Outputs (all owned by @assets-cc0):
  - client/public/env/{kolkata_night,tokyo_night,golden,overcast}.hdr (keeps night.hdr)
  - client/public/textures/drift/{kolkata_road,tokyo_road,london_cobble,sidewalk,
      kolkata_wall,london_wall,tokyo_wall}_{albedo,normal,rough,ao}.jpg
  - client/public/textures/drift/puddle_noise.png (512x512 seamless)
  - client/public/textures/drift/decal_atlas.png (1024x1024 2x2 RGBA)
  - client/public/textures/drift/sign_{kolkata,tokyo,london}_{0..3}.png (1024x256)
  - client/public/textures/drift/taxi_sign.png (512x160)
  - client/public/textures/drift/plate_kolkata.png (512x128)
  - client/public/textures/drift/interior_{kolkata,tokyo,london}.png (512x512)
  - client/public/models/drift/cc0/{street_lamp_01,metal_trash_can,fire_hydrant,
      barrel_03,cardboard_box_01}.glb
  - CREDITS.txt
"""

from __future__ import annotations

import concurrent.futures
import io
import json
import os
import struct
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageFilter

REPO_ROOT = Path(__file__).resolve().parent.parent
ENV_DIR = REPO_ROOT / "client" / "public" / "env"
TEX_DIR = REPO_ROOT / "client" / "public" / "textures" / "drift"
MOD_DIR = REPO_ROOT / "client" / "public" / "models" / "drift" / "cc0"
CREDITS_PATH = REPO_ROOT / "CREDITS.txt"

CHROMIUM_PATH = Path(
    r"C:\Users\AMIT\AppData\Local\ms-playwright\chromium-1228\chrome-win64\chrome.exe"
)
UA = {"User-Agent": "TableShow-NightlineDrift-CC0Fetcher/1.0"}

# ---------------------------------------------------------------------------
# Poly Haven CC0 manifests
# ---------------------------------------------------------------------------
HDRI_MANIFEST: List[Tuple[str, str]] = [
    ("cobblestone_street_night", "kolkata_night.hdr"),
    ("dresden_station_night", "tokyo_night.hdr"),
    ("belfast_sunset", "golden.hdr"),
    ("bloem_train_track_cloudy", "overcast.hdr"),
]

# All verified to ship 1k JPG Diffuse + nor_gl (OpenGL Y+) + Rough + AO on Poly Haven
PBR_MANIFEST: List[Tuple[str, str]] = [
    ("asphalt_02", "kolkata_road"),
    ("asphalt_04", "tokyo_road"),
    ("cobblestone_floor_08", "london_cobble"),
    ("brick_pavement_02", "sidewalk"),
    ("worn_plaster_wall", "kolkata_wall"),
    ("brick_wall_001", "london_wall"),
    ("concrete_wall_008", "tokyo_wall"),
]

MODEL_MANIFEST: List[str] = [
    "street_lamp_01",
    "metal_trash_can",
    "fire_hydrant",
    "barrel_03",
    "cardboard_box_01",
]

SESSION = requests.Session()
SESSION.headers.update(UA)


def fetch_json(url: str, timeout: int = 20) -> dict:
    r = SESSION.get(url, timeout=timeout)
    r.raise_for_status()
    return r.json()


def fetch_bytes(url: str, timeout: int = 60) -> bytes:
    r = SESSION.get(url, timeout=timeout)
    r.raise_for_status()
    return r.content


def get_asset_authors(asset_id: str) -> str:
    try:
        info = fetch_json(f"https://api.polyhaven.com/info/{asset_id}", timeout=15)
        authors = info.get("authors", {})
        if isinstance(authors, dict) and authors:
            return ", ".join(authors.keys())
        if isinstance(authors, list) and authors:
            return ", ".join(str(a) for a in authors)
    except Exception as exc:
        print(f"  [warn] authors lookup failed for {asset_id}: {exc}")
    return "Poly Haven contributors"


# ---------------------------------------------------------------------------
# 1. Download HDRIs
# ---------------------------------------------------------------------------
def download_hdris() -> List[dict]:
    ENV_DIR.mkdir(parents=True, exist_ok=True)
    credits = []
    print("\n[1/5] Downloading Poly Haven CC0 1K HDRIs...")
    for asset_id, out_name in HDRI_MANIFEST:
        files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
        h1k = files.get("hdri", {}).get("1k", {}).get("hdr")
        if not h1k or "url" not in h1k:
            raise RuntimeError(f"HDRI {asset_id} missing 1k.hdr in Poly Haven API")
        out_path = ENV_DIR / out_name
        data = fetch_bytes(h1k["url"])
        out_path.write_bytes(data)
        authors = get_asset_authors(asset_id)
        print(f"  OK {out_name} <- {asset_id} ({len(data)/1e6:.2f} MB) by {authors}")
        credits.append({
            "file": f"client/public/env/{out_name}",
            "id": asset_id,
            "authors": authors,
            "url": f"https://polyhaven.com/a/{asset_id}",
            "kind": "HDRI (1k.hdr)",
        })
    return credits


# ---------------------------------------------------------------------------
# 2. Download PBR 1K JPG Sets (verify OpenGL Y+ normal map)
# ---------------------------------------------------------------------------
def pick_map_entry(files: dict, keys: List[str]) -> Tuple[str, str, dict]:
    """Return (api_key, fmt, entry) preferring 1k jpg then png."""
    for key in keys:
        if key not in files:
            continue
        k1 = files[key].get("1k", {})
        for fmt in ("jpg", "png"):
            if fmt in k1 and "url" in k1[fmt]:
                return key, fmt, k1[fmt]
    raise RuntimeError(f"Missing keys {keys} in Poly Haven files JSON (have {list(files.keys())})")


def download_pbr_sets() -> List[dict]:
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    credits = []
    print("\n[2/5] Downloading Poly Haven CC0 1K PBR Texture Sets (.jpg)...")

    map_specs = [
        ("albedo", ["Diffuse", "Color", "albedo"]),
        ("normal", ["nor_gl", "nor_dx"]),
        ("rough", ["Rough", "roughness"]),
        ("ao", ["AO", "ao"]),
    ]

    for asset_id, prefix in PBR_MANIFEST:
        files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
        total = 0
        used_keys = []
        for suffix, candidates in map_specs:
            api_key, fmt, entry = pick_map_entry(files, candidates)
            raw = fetch_bytes(entry["url"])
            out_path = TEX_DIR / f"{prefix}_{suffix}.jpg"
            # Re-save as high-quality JPG only if source wasn't already JPG or if nor_dx -> nor_gl flip needed
            if fmt != "jpg" or api_key == "nor_dx":
                img = Image.open(io.BytesIO(raw)).convert("RGB")
                if api_key == "nor_dx":
                    arr = np.asarray(img, dtype=np.uint8).copy()
                    arr[:, :, 1] = 255 - arr[:, :, 1]  # flip green channel DX -> GL Y+
                    img = Image.fromarray(arr, mode="RGB")
                img.save(out_path, format="JPEG", quality=92, subsampling=0)
                used_keys.append(f"{api_key}->gl")
            else:
                out_path.write_bytes(raw)
                used_keys.append(api_key)
            total += out_path.stat().st_size

            # Measure albedo mean RGB so @drift-world can calibrate tinting
            if suffix == "albedo":
                arr = np.asarray(Image.open(out_path).convert("RGB"), dtype=np.float32)
                mean_rgb = tuple(int(round(v)) for v in arr.mean(axis=(0, 1)))

        # Remove superseded procedural .png maps once .jpg set is safely written
        for suffix in ("albedo", "normal", "rough", "ao"):
            old_png = TEX_DIR / f"{prefix}_{suffix}.png"
            if old_png.exists():
                old_png.unlink()

        authors = get_asset_authors(asset_id)
        print(
            f"  OK {prefix}_*.jpg <- {asset_id} ({total/1e6:.2f} MB) "
            f"maps={used_keys} meanRGB={mean_rgb} by {authors}"
        )
        credits.append({
            "file": f"client/public/textures/drift/{prefix}_{{albedo,normal,rough,ao}}.jpg",
            "id": asset_id,
            "authors": authors,
            "url": f"https://polyhaven.com/a/{asset_id}",
            "kind": "PBR texture (1K JPG, nor_gl)",
        })
    return credits


# ---------------------------------------------------------------------------
# 3. Download CC0 Prop Models & pack lean self-contained GLB v2 (<10 MB total)
# ---------------------------------------------------------------------------
def pad4(data: bytes, pad_byte: bytes) -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + pad_byte * (4 - rem)


def recompress_image_to_jpg(raw: bytes, max_dim: int = 512, quality: int = 82) -> bytes:
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def pack_gltf_to_glb(gltf_json: dict, bin_bytes: bytes, image_blobs: Dict[str, bytes]) -> bytes:
    """
    Pack a Poly Haven GLTF 2.0 + single .bin buffer + deduplicated JPEG images
    into a single self-contained binary GLB v2 file.
    """
    gj = json.loads(json.dumps(gltf_json))
    buf_data = bytearray(bin_bytes)
    buffer_views = gj.setdefault("bufferViews", [])

    # Deduplicate image URIs so repeated images share one bufferView
    uri_to_bv: Dict[str, int] = {}
    for im in gj.get("images", []):
        uri = im.get("uri")
        if not uri:
            continue
        if uri not in uri_to_bv:
            # Align to 4 bytes
            while len(buf_data) % 4 != 0:
                buf_data.append(0)
            blob = image_blobs[uri]
            offset = len(buf_data)
            buf_data.extend(blob)
            bv_idx = len(buffer_views)
            buffer_views.append({
                "buffer": 0,
                "byteOffset": offset,
                "byteLength": len(blob),
            })
            uri_to_bv[uri] = bv_idx
        im.pop("uri", None)
        im["bufferView"] = uri_to_bv[uri]
        im["mimeType"] = "image/jpeg"

    # Update primary buffer (drop external URI)
    buffers = gj.get("buffers", [])
    if not buffers:
        buffers.append({})
    buffers[0].pop("uri", None)
    buffers[0]["byteLength"] = len(buf_data)
    gj["buffers"] = [buffers[0]]

    json_bytes = pad4(json.dumps(gj, separators=(",", ":")).encode("utf-8"), b" ")
    bin_chunk = pad4(bytes(buf_data), b"\x00")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_chunk)

    out = io.BytesIO()
    out.write(struct.pack("<III", 0x46546C67, 2, total_len))  # 'glTF', v2, length
    out.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))  # 'JSON'
    out.write(json_bytes)
    out.write(struct.pack("<II", len(bin_chunk), 0x004E4942))  # 'BIN\0'
    out.write(bin_chunk)
    return out.getvalue()


def inspect_glb_bounds(glb_bytes: bytes) -> Tuple[List[str], Tuple[float, float, float], Tuple[float, float, float]]:
    magic, version, length = struct.unpack_from("<III", glb_bytes, 0)
    assert magic == 0x46546C67 and version == 2 and length == len(glb_bytes), "Invalid GLB header"
    jlen, jtype = struct.unpack_from("<II", glb_bytes, 12)
    assert jtype == 0x4E4F534A
    gj = json.loads(glb_bytes[20:20 + jlen].decode("utf-8"))
    nodes = [n.get("name", "?") for n in gj.get("nodes", [])]
    # Compute rough vertex POSITION min/max across mesh accessors
    mins, maxs = [1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]
    for m in gj.get("meshes", []):
        for p in m.get("primitives", []):
            ai = p.get("attributes", {}).get("POSITION")
            if ai is None:
                continue
            acc = gj["accessors"][ai]
            if "min" in acc and "max" in acc:
                for k in range(3):
                    mins[k] = min(mins[k], acc["min"][k])
                    maxs[k] = max(maxs[k], acc["max"][k])
    return nodes, tuple(round(v, 3) for v in mins), tuple(round(v, 3) for v in maxs)


def download_cc0_models() -> List[dict]:
    MOD_DIR.mkdir(parents=True, exist_ok=True)
    credits = []
    total_bytes = 0
    print("\n[3/5] Downloading & packing Poly Haven CC0 prop GLBs (lean 512px embedded JPG)...")

    for asset_id in MODEL_MANIFEST:
        files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
        g1k = files.get("gltf", {}).get("1k", {}).get("gltf")
        if not g1k:
            print(f"  [skip] {asset_id}: no 1k gltf")
            continue
        gltf_json = json.loads(fetch_bytes(g1k["url"]).decode("utf-8"))
        inc = g1k.get("include", {})

        # Fetch primary .bin buffer
        buf_uri = gltf_json["buffers"][0]["uri"]
        if buf_uri not in inc:
            print(f"  [skip] {asset_id}: missing buffer {buf_uri}")
            continue
        bin_bytes = fetch_bytes(inc[buf_uri]["url"])

        # Fetch and compress only referenced unique images (512px JPG keeps total GLBs ~4-5 MB)
        # Normal maps get slightly higher quality to prevent tangent artifacts.
        unique_uris = sorted({im["uri"] for im in gltf_json.get("images", []) if "uri" in im})
        image_blobs: Dict[str, bytes] = {}
        for uri in unique_uris:
            if uri not in inc:
                raise RuntimeError(f"{asset_id} missing included image {uri}")
            raw_img = fetch_bytes(inc[uri]["url"])
            q = 88 if "nor_" in uri else 80
            dim = 512 if asset_id != "street_lamp_01" else 512
            image_blobs[uri] = recompress_image_to_jpg(raw_img, max_dim=dim, quality=q)

        glb_bytes = pack_gltf_to_glb(gltf_json, bin_bytes, image_blobs)
        out_path = MOD_DIR / f"{asset_id}.glb"
        out_path.write_bytes(glb_bytes)
        nodes, bmin, bmax = inspect_glb_bounds(glb_bytes)
        authors = get_asset_authors(asset_id)
        total_bytes += len(glb_bytes)
        print(
            f"  OK {asset_id}.glb ({len(glb_bytes)/1e6:.2f} MB) nodes={nodes[:6]} "
            f"min={bmin} max={bmax} by {authors}"
        )
        credits.append({
            "file": f"client/public/models/drift/cc0/{asset_id}.glb",
            "id": asset_id,
            "authors": authors,
            "url": f"https://polyhaven.com/a/{asset_id}",
            "kind": "3D model (1K GLTF packed to GLB, 512px JPG textures)",
        })

    print(f"  TOTAL CC0 GLBs: {total_bytes/1e6:.2f} MB")
    return credits


# ---------------------------------------------------------------------------
# 4. Seamless fBM puddle mask & crisp 1024x1024 2x2 road decal atlas
# ---------------------------------------------------------------------------
def generate_seamless_puddle_mask(size: int = 512) -> None:
    """
    Generate a truly tileable (periodic FFT) multi-octave fBM puddle roughness mask:
      - Dark ~0.03 = broad mirror puddles (~35% surface area)
      - Bright ~0.78 = damp rough stone/asphalt (~65% surface area)
    """
    rng = np.random.default_rng(1957)
    # Periodic frequency-domain pink/fBM synthesis -> guaranteed zero edge seam!
    fy = np.fft.fftfreq(size)[:, None] * size
    fx = np.fft.fftfreq(size)[None, :] * size
    freq = np.sqrt(fx * fx + fy * fy)

    # Combine low-frequency broad puddles + medium shoreline undulation + fine grit
    spectrum = (rng.normal(size=(size, size)) + 1j * rng.normal(size=(size, size)))
    safe_freq = np.where(freq > 0, freq, 1.0)
    weights = np.where(freq > 0, (safe_freq ** -2.05) * np.exp(-(freq / 48.0) ** 2), 0.0)
    # Emphasize puddles around 2-5 cycles per tile so road stretches nicely
    weights *= np.where((freq >= 1.5) & (freq <= 64.0), 1.0, 0.25)
    base = np.fft.ifft2(spectrum * weights).real
    base = (base - base.min()) / (base.max() - base.min() + 1e-8)

    # Add fine damp-asphalt micro-variation (also periodic)
    hi_spec = (rng.normal(size=(size, size)) + 1j * rng.normal(size=(size, size)))
    hi_w = np.where((freq >= 12.0) & (freq <= 120.0), safe_freq ** -1.2, 0.0)
    micro = np.fft.ifft2(hi_spec * hi_w).real
    micro = (micro - micro.min()) / (micro.max() - micro.min() + 1e-8)

    # Smoothstep shaping: values below ~0.44 plunge cleanly toward 0.03 mirror puddles;
    # values above ~0.58 rise smoothly to ~0.78 damp asphalt with subtle micro-roughness.
    t = np.clip((base - 0.36) / 0.24, 0.0, 1.0)
    puddle_curve = t * t * (3.0 - 2.0 * t)
    val = 0.03 + puddle_curve * (0.75 - 0.0) + (micro - 0.5) * 0.08 * puddle_curve
    val = np.clip(val, 0.025, 0.84)

    img = Image.fromarray((val * 255.0).astype(np.uint8), mode="L")
    out = TEX_DIR / "puddle_noise.png"
    img.save(out, optimize=True)
    frac_mirror = float((val < 0.12).mean() * 100.0)
    print(f"  OK puddle_noise.png (512x512, min={val.min():.3f}, max={val.max():.3f}, mirror={frac_mirror:.1f}%)")


def generate_decal_atlas(size: int = 1024) -> None:
    """
    2x2 RGBA road decal atlas matching DriftModels.jsx UVs (flipY=true):
      Top-left  (q=0): Organic wet oil slick with subtle iridescent sheen
      Top-right (q=1): Branching asphalt cracks & dark tar seams
      Bot-left  (q=2): Cast-iron circular manhole cover (waffle grid, bolts, KMC detail)
      Bot-right (q=3): Weathered white faded zebra / road stripe markings
    """
    atlas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    half = size // 2
    rng = np.random.default_rng(2026)

    # --- Q0 (Top-Left): Iridescent wet oil slick ---
    yy, xx = np.mgrid[0:half, 0:half].astype(np.float32)
    nx = (xx - half * 0.5) / (half * 0.42)
    ny = (yy - half * 0.5) / (half * 0.36)
    ang = np.arctan2(ny, nx)
    r_wobble = 1.0 + 0.18 * np.sin(3 * ang + 0.7) + 0.11 * np.cos(5 * ang - 1.2) + 0.06 * np.sin(8 * ang)
    dist = np.sqrt(nx * nx + ny * ny) / r_wobble
    # Smooth multi-band rainbow sheen inside a dark oily core
    core = np.clip(1.0 - dist, 0.0, 1.0)
    alpha_oil = np.clip((core ** 1.35) * 235.0, 0, 235)
    phase = dist * 7.5 + 0.8 * np.sin(2.5 * nx + 1.9 * ny)
    r_ch = 26 + 52 * np.clip(np.sin(phase) * 0.5 + 0.5, 0, 1) * np.clip(dist * 1.4, 0.25, 1.0)
    g_ch = 24 + 58 * np.clip(np.sin(phase + 2.1) * 0.5 + 0.5, 0, 1) * np.clip(dist * 1.4, 0.25, 1.0)
    b_ch = 30 + 68 * np.clip(np.sin(phase + 4.2) * 0.5 + 0.5, 0, 1) * np.clip(dist * 1.4, 0.25, 1.0)
    # Feather edge cleanly to 0
    edge_fade = np.clip((1.02 - dist) * 5.0, 0.0, 1.0)
    oil = np.stack([
        r_ch.astype(np.uint8),
        g_ch.astype(np.uint8),
        b_ch.astype(np.uint8),
        (alpha_oil * edge_fade).astype(np.uint8),
    ], axis=-1)
    q0 = Image.fromarray(oil, mode="RGBA").filter(ImageFilter.GaussianBlur(radius=1.2))
    atlas.paste(q0, (0, 0))

    # --- Q1 (Top-Right): Branching asphalt cracks & tar patches ---
    q1 = Image.new("RGBA", (half, half), (0, 0, 0, 0))
    d1 = ImageDraw.Draw(q1)

    def draw_crack(x0, y0, theta, length, width, depth):
        pts = [(x0, y0)]
        x, y, a = x0, y0, theta
        steps = max(4, int(length / 7))
        for _ in range(steps):
            a += float(rng.normal(0.0, 0.28))
            step = 7.0 + float(rng.uniform(-1.5, 2.5))
            x += np.cos(a) * step
            y += np.sin(a) * step
            if x < 18 or x > half - 18 or y < 18 or y > half - 18:
                break
            pts.append((x, y))
            if depth > 0 and rng.random() < 0.14:
                branch_dir = a + float(rng.choice([-1, 1])) * float(rng.uniform(0.45, 1.05))
                draw_crack(x, y, branch_dir, length * 0.52, max(1.0, width * 0.65), depth - 1)
        if len(pts) >= 2:
            # Faint pale worn bevel edge + deep dark fissure
            d1.line(pts, fill=(105, 102, 98, 70), width=max(2, int(width + 3)), joint="curve")
            d1.line(pts, fill=(12, 12, 14, 235), width=max(1, int(width)), joint="curve")

    # Main diagonal seam + cross alligator fissures
    draw_crack(55, 65, 0.72, 420, 4.5, 2)
    draw_crack(110, 420, -0.68, 380, 3.8, 2)
    draw_crack(240, 210, 1.52, 220, 2.8, 1)
    # Subtle tar patch smear along main crack
    tar = q1.filter(ImageFilter.GaussianBlur(radius=3.5))
    tar_arr = np.asarray(tar, dtype=np.uint8).copy()
    tar_arr[:, :, 3] = (tar_arr[:, :, 3] * 0.35).astype(np.uint8)
    q1 = Image.alpha_composite(Image.fromarray(tar_arr, "RGBA"), q1)
    atlas.paste(q1, (half, 0))

    # --- Q2 (Bottom-Left): Cast-iron circular manhole cover ---
    q2 = Image.new("RGBA", (half, half), (0, 0, 0, 0))
    d2 = ImageDraw.Draw(q2)
    cx, cy = half // 2, half // 2
    rad = int(half * 0.41)
    # Outer asphalt collar & damp rust halo
    d2.ellipse([cx - rad - 16, cy - rad - 16, cx + rad + 16, cy + rad + 16], fill=(20, 20, 22, 185))
    d2.ellipse([cx - rad - 6, cy - rad - 6, cx + rad + 6, cy + rad + 6], fill=(44, 38, 34, 245))
    d2.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=(38, 39, 43, 255), outline=(66, 62, 58, 255), width=5)
    # Concentric machined rings
    for rr, col, w in [
        (rad - 14, (24, 25, 28, 255), 5),
        (rad - 24, (58, 56, 54, 255), 3),
        (int(rad * 0.64), (24, 25, 28, 255), 4),
        (int(rad * 0.62), (62, 59, 55, 255), 2),
        (int(rad * 0.25), (26, 26, 29, 255), 4),
        (int(rad * 0.23), (58, 55, 52, 255), 2),
    ]:
        d2.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=col, width=w)
    # Raised cast-iron waffle grip lugs inside disk
    for gx in range(cx - rad + 28, cx + rad - 24, 22):
        for gy in range(cy - rad + 28, cy + rad - 24, 22):
            dist_c = ((gx - cx) ** 2 + (gy - cy) ** 2) ** 0.5
            if int(rad * 0.29) < dist_c < rad - 30:
                d2.rectangle([gx - 5, gy - 5, gx + 5, gy + 5], fill=(54, 52, 49, 255), outline=(22, 22, 24, 255))
    # Radial ribs + perimeter bolt rivets + lift slots
    for k in range(8):
        a = k * (np.pi / 4.0)
        x1, y1 = cx + np.cos(a) * (rad * 0.25), cy + np.sin(a) * (rad * 0.25)
        x2, y2 = cx + np.cos(a) * (rad - 18), cy + np.sin(a) * (rad - 18)
        d2.line([(x1, y1), (x2, y2)], fill=(28, 28, 30, 230), width=5)
        bx, by = cx + np.cos(a + 0.2) * (rad - 9), cy + np.sin(a + 0.2) * (rad - 9)
        d2.ellipse([bx - 4, by - 4, bx + 4, by + 4], fill=(70, 64, 58, 255))
    # Keyhole lift slots
    d2.rounded_rectangle([cx - 28, cy - 8, cx - 10, cy + 8], radius=3, fill=(10, 10, 12, 255))
    d2.rounded_rectangle([cx + 10, cy - 8, cx + 28, cy + 8], radius=3, fill=(10, 10, 12, 255))
    # Subtle rust & wet sheen noise across cover
    mh = np.asarray(q2, dtype=np.float32)
    grime = rng.normal(0.0, 9.0, (half, half, 1))
    mask = mh[:, :, 3:4] > 0
    mh[:, :, :3] = np.clip(np.where(mask, mh[:, :, :3] + grime, mh[:, :, :3]), 0, 255)
    # Warm rust tint patches
    rust = np.clip(np.sin(xx * 0.04) * np.cos(yy * 0.035), 0, 1) * mask[:, :, 0]
    mh[:, :, 0] = np.clip(mh[:, :, 0] + rust * 24.0, 0, 255)
    mh[:, :, 1] = np.clip(mh[:, :, 1] + rust * 8.0, 0, 255)
    atlas.paste(Image.fromarray(mh.astype(np.uint8), "RGBA"), (0, half))

    # --- Q3 (Bottom-Right): Weathered white zebra / road markings ---
    q3 = Image.new("RGBA", (half, half), (0, 0, 0, 0))
    d3 = ImageDraw.Draw(q3)
    # Four bold weathered thermoplastic zebra bars + thin curb warning ticks
    bar_w = 64
    gap = 42
    start_x = (half - (4 * bar_w + 3 * gap)) // 2
    for i in range(4):
        x0 = start_x + i * (bar_w + gap)
        d3.rounded_rectangle([x0, 52, x0 + bar_w, half - 52], radius=4, fill=(236, 232, 222, 230))
    # Chip away realistic asphalt wear & longitudinal tire scuff tracks
    z_arr = np.asarray(q3, dtype=np.float32).copy()
    speck = rng.random((half, half))
    scuff = 0.5 + 0.5 * np.sin((xx / half) * 14.0 + 0.6)
    coarse_wear = Image.fromarray((rng.uniform(0, 255, (64, 64))).astype(np.uint8)).resize(
        (half, half), Image.Resampling.BILINEAR
    )
    wear_f = np.asarray(coarse_wear, dtype=np.float32) / 255.0
    chip_mask = (wear_f < 0.28) | ((wear_f < 0.44) & (speck < 0.45))
    z_arr[:, :, 3] = np.where(chip_mask, z_arr[:, :, 3] * 0.14, z_arr[:, :, 3])
    # Tire grime darkens central tracks slightly
    tire = np.exp(-(((xx - half * 0.34) / 36.0) ** 2)) + np.exp(-(((xx - half * 0.66) / 36.0) ** 2))
    z_arr[:, :, 0:3] = np.clip(z_arr[:, :, 0:3] * (1.0 - 0.32 * tire[:, :, None] * (0.6 + 0.4 * scuff[:, :, None])), 0, 255)
    z_arr[:, :, 3] = np.clip(z_arr[:, :, 3] * (1.0 - 0.24 * tire), 0, 255)
    atlas.paste(Image.fromarray(z_arr.astype(np.uint8), "RGBA"), (half, half))

    out = TEX_DIR / "decal_atlas.png"
    atlas.save(out, optimize=True)
    print(f"  OK decal_atlas.png (1024x1024 RGBA, {out.stat().st_size/1024:.0f} KB)")


# ---------------------------------------------------------------------------
# 5. Authentic Signage, Taxi Box, Plate & Multi-Room Interiors via Chromium
#    (HarfBuzz + DirectWrite gives museum-grade Bengali & Japanese shaping!)
# ---------------------------------------------------------------------------
def add_weathering(img: Image.Image, strength: float = 0.08, streaks: bool = True, seed: int = 7) -> Image.Image:
    """Apply subtle painted-wood grain, monsoon rain streaks, and edge wear."""
    rng = np.random.default_rng(seed)
    arr = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape
    noise = rng.normal(0.0, 255.0 * strength * 0.45, (h, w, 1))
    arr += noise
    if streaks:
        col_noise = rng.uniform(0.0, 1.0, (1, w))
        streak_img = Image.fromarray((col_noise * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR)
        s = np.asarray(streak_img, dtype=np.float32) / 255.0
        v_grad = np.linspace(1.0, 0.25, h)[:, None]
        dark = (s > 0.72).astype(np.float32) * (s - 0.72) * 3.5 * v_grad
        arr *= (1.0 - dark[:, :, None] * strength * 2.2)
    # Soft corner vignette
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    rx = (xx / w - 0.5) * 2.0
    ry = (yy / h - 0.5) * 2.0
    vig = 1.0 - np.clip((rx * rx * 0.5 + ry * ry * 0.7) - 0.4, 0.0, 1.0) * 0.28
    arr *= vig[:, :, None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")


def build_sign_html_specs() -> List[Tuple[str, int, int, str, bool]]:
    """Return list of (filename, width, height, html_body, apply_weathering)."""
    specs: List[Tuple[str, int, int, str, bool]] = []

    base_reset = """
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; }
    """

    # --- KOLKATA (4 vintage hand-painted Bengali wooden fascia signboards) ---
    kolkata_signs = [
        ("sign_kolkata_0.png", "চা ঘর", "HOOGHLY CHAI HOUSE  ·  EST. 1954", "#6e1711", "#490d0a", "#f5d796", "#f0c869", "#f8e8c0"),
        ("sign_kolkata_1.png", "মিষ্টান্ন ভাণ্ডার", "COLLEGE ST. ROYAL SWEETS", "#0f4e52", "#083033", "#f0c869", "#d9a23b", "#fff1cb"),
        ("sign_kolkata_2.png", "দর্জি", "PARK ST. TAILORS & DRAPERS", "#b87c18", "#8f5c0c", "#3a130b", "#4e1a0e", "#2b0d07"),
        ("sign_kolkata_3.png", "বই ঘর", "NEW MARKET BOOK EMPORIUM", "#16294a", "#0d1a30", "#f3dfb0", "#d4b064", "#faf0d4"),
    ]
    for fn, bn, en, bg1, bg2, border_c, accent_c, text_c in kolkata_signs:
        html = f"""<!doctype html><html lang="bn"><head><meta charset="utf-8"><style>{base_reset}
        .board {{
            width: 1024px; height: 256px;
            background:
              repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0px, rgba(255,255,255,0.025) 2px, transparent 2px, transparent 9px),
              radial-gradient(ellipse at 50% 35%, {bg1} 0%, {bg2} 100%);
            border: 10px solid {bg2};
            position: relative;
            display: flex; flex-direction: column; align-items: center; justify-content: center;
            box-shadow: inset 0 0 42px rgba(0,0,0,0.45);
        }}
        .frame {{
            position: absolute; inset: 14px;
            border: 5px solid {border_c};
            box-shadow: inset 0 0 0 4px rgba(0,0,0,0.22);
        }}
        .frame2 {{
            position: absolute; inset: 24px;
            border: 2px solid {accent_c};
            opacity: 0.72;
        }}
        .screw {{
            position: absolute; width: 14px; height: 14px; border-radius: 50%;
            background: radial-gradient(circle at 35% 35%, #d6b97a, #4d3a1a);
            box-shadow: 0 1px 2px rgba(0,0,0,0.7);
        }}
        .s1 {{ top: 32px; left: 32px; }} .s2 {{ top: 32px; right: 32px; }}
        .s3 {{ bottom: 32px; left: 32px; }} .s4 {{ bottom: 32px; right: 32px; }}
        .bn {{
            font-family: 'Nirmala UI', 'Vrinda', sans-serif;
            font-weight: 700;
            font-size: 96px;
            line-height: 1.15;
            color: {text_c};
            text-shadow: 3px 4px 0 rgba(0,0,0,0.42), 0 0 2px rgba(0,0,0,0.35);
            letter-spacing: 2px;
            margin-top: -10px;
        }}
        .divider {{
            width: 540px; height: 2px;
            background: linear-gradient(90deg, transparent, {border_c}, transparent);
            margin: 6px 0 8px 0;
        }}
        .en {{
            font-family: 'Georgia', serif;
            font-weight: 700;
            font-size: 21px;
            letter-spacing: 4.5px;
            color: {accent_c};
            text-shadow: 1px 2px 0 rgba(0,0,0,0.4);
        }}
        </style></head><body><div class="board">
          <div class="frame"></div><div class="frame2"></div>
          <div class="screw s1"></div><div class="screw s2"></div>
          <div class="screw s3"></div><div class="screw s4"></div>
          <div class="bn">{bn}</div>
          <div class="divider"></div>
          <div class="en">{en}</div>
        </div></body></html>"""
        specs.append((fn, 1024, 256, html, True))

    # --- TOKYO (4 authentic glowing Japanese neon/lightbox signs) ---
    tokyo_signs = [
        ("sign_tokyo_0.png", "ラーメン 深夜", "MIDNIGHT RAMEN · OPEN 24H", "#0a0d1c", "#42f0ff", "#ff3b9a", "#e8feff"),
        ("sign_tokyo_1.png", "湾岸モータース", "WANGAN MOTORS · TUNING", "#121017", "#ffb830", "#ff5e2b", "#fff3d1"),
        ("sign_tokyo_2.png", "喫茶・珈琲", "KISSA COFFEE · SHOWA 1972", "#1c0910", "#ff5c7c", "#ffd6a0", "#fff0f3"),
        ("sign_tokyo_3.png", "ネオン整備", "NEON GARAGE · DRIFT SPEC", "#091522", "#5bffb0", "#45d4ff", "#e8fff4"),
    ]
    for fn, jp, en, bg, c1, c2, text_c in tokyo_signs:
        html = f"""<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>{base_reset}
        .box {{
            width: 1024px; height: 256px;
            background: radial-gradient(ellipse at 50% 50%, {bg} 40%, #030408 100%);
            border: 12px solid #161820;
            position: relative;
            display: flex; flex-direction: column; align-items: center; justify-content: center;
        }}
        .tube {{
            position: absolute; inset: 14px;
            border: 5px solid {c1};
            border-radius: 14px;
            box-shadow: 0 0 18px {c1}, inset 0 0 16px {c1}, 0 0 36px {c2};
        }}
        .tube2 {{
            position: absolute; inset: 27px;
            border: 2px solid {c2};
            border-radius: 8px;
            box-shadow: 0 0 10px {c2}, inset 0 0 8px {c2};
            opacity: 0.9;
        }}
        .jp {{
            font-family: 'Yu Gothic', 'Meiryo', 'MS Gothic', sans-serif;
            font-weight: 700;
            font-size: 86px;
            letter-spacing: 8px;
            color: {text_c};
            text-shadow: 0 0 10px {c1}, 0 0 24px {c1}, 0 0 42px {c2};
            line-height: 1.1;
        }}
        .en {{
            font-family: 'Bahnschrift', 'Segoe UI', sans-serif;
            font-weight: 600;
            font-size: 22px;
            letter-spacing: 7px;
            color: {c2};
            text-shadow: 0 0 10px {c2};
            margin-top: 8px;
        }}
        </style></head><body><div class="box">
          <div class="tube"></div><div class="tube2"></div>
          <div class="jp">{jp}</div>
          <div class="en">{en}</div>
        </div></body></html>"""
        specs.append((fn, 1024, 256, html, False))

    # --- LONDON (4 heritage Victorian pub & shop fascia boards) ---
    london_signs = [
        ("sign_london_0.png", "THAMES PUB", "ALES  ·  WINES  ·  SPIRITS", "#0f2f23", "#071a13", "#d8b45c", "#f4de9e"),
        ("sign_london_1.png", "CROWN BOOKS", "FINE & RARE VOLUMES · EST. 1884", "#471317", "#2a090c", "#d6b267", "#f8e8c0"),
        ("sign_london_2.png", "CITY MOTORS", "REPAIRS  &  COACHWORK", "#13213a", "#0a1222", "#e0be6f", "#f7e5b4"),
        ("sign_london_3.png", "BRIDGE CAFE", "TEA  ·  COFFEE  ·  PASTRIES", "#1d2228", "#0f1216", "#cf9d49", "#f4dfb0"),
    ]
    for fn, title, sub, bg1, bg2, gold, text_c in london_signs:
        html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><style>{base_reset}
        .fascia {{
            width: 1024px; height: 256px;
            background: linear-gradient(180deg, {bg1} 0%, {bg2} 100%);
            border: 10px solid {bg2};
            position: relative;
            display: flex; flex-direction: column; align-items: center; justify-content: center;
            box-shadow: inset 0 0 50px rgba(0,0,0,0.55);
        }}
        .gilt {{
            position: absolute; inset: 15px;
            border: 4px solid {gold};
            box-shadow: inset 0 0 0 4px {bg2}, inset 0 0 0 6px {gold};
        }}
        .orn {{
            position: absolute; width: 22px; height: 22px;
            border: 3px solid {gold}; transform: rotate(45deg);
            background: {bg1};
        }}
        .o1 {{ top: 9px; left: 9px; }} .o2 {{ top: 9px; right: 9px; }}
        .o3 {{ bottom: 9px; left: 9px; }} .o4 {{ bottom: 9px; right: 9px; }}
        .title {{
            font-family: 'Georgia', 'Times New Roman', serif;
            font-weight: 700;
            font-size: 82px;
            letter-spacing: 6px;
            color: {text_c};
            text-shadow: 0 3px 0 rgba(0,0,0,0.6), 0 0 12px rgba(216,180,92,0.22);
        }}
        .rule {{
            width: 610px; height: 2px;
            background: linear-gradient(90deg, transparent, {gold}, transparent);
            margin: 6px 0 10px 0;
        }}
        .sub {{
            font-family: 'Georgia', 'Times New Roman', serif;
            font-weight: 400;
            font-size: 21px;
            letter-spacing: 5.5px;
            color: {gold};
            text-shadow: 0 2px 0 rgba(0,0,0,0.5);
        }}
        </style></head><body><div class="fascia">
          <div class="gilt"></div>
          <div class="orn o1"></div><div class="orn o2"></div>
          <div class="orn o3"></div><div class="orn o4"></div>
          <div class="title">{title}</div>
          <div class="rule"></div>
          <div class="sub">{sub}</div>
        </div></body></html>"""
        specs.append((fn, 1024, 256, html, True))

    # --- TAXI lightbox sign (512x160) ---
    taxi_html = f"""<!doctype html><html><head><meta charset="utf-8"><style>{base_reset}
    .panel {{
        width: 512px; height: 160px;
        background: radial-gradient(ellipse at 50% 48%, #fff4cf 0%, #ffd470 58%, #d98c24 100%);
        border: 10px solid #1e1812;
        border-radius: 14px;
        box-shadow: inset 0 0 28px rgba(120,60,10,0.55);
        display: flex; align-items: center; justify-content: center;
        position: relative;
    }}
    .inner {{
        position: absolute; inset: 7px; border-radius: 8px;
        border: 2px solid rgba(90,45,10,0.35);
    }}
    .txt {{
        font-family: 'Bahnschrift', 'Impact', 'Arial Black', sans-serif;
        font-weight: 900;
        font-size: 112px;
        letter-spacing: 14px;
        color: #14110e;
        text-indent: 14px;
        line-height: 1;
        text-shadow: 0 1px 0 rgba(255,245,200,0.5);
    }}
    </style></head><body><div class="panel"><div class="inner"></div><div class="txt">TAXI</div></div></body></html>"""
    specs.append(("taxi_sign.png", 512, 160, taxi_html, False))

    # --- West Bengal Ambassador Taxi License Plate: WB 04 E 1957 (512x128) ---
    plate_html = f"""<!doctype html><html><head><meta charset="utf-8"><style>{base_reset}
    .plate {{
        width: 512px; height: 128px;
        background: linear-gradient(180deg, #f8c92a 0%, #ebae14 60%, #d4960d 100%);
        border: 7px solid #171410;
        border-radius: 10px;
        box-shadow: inset 0 0 0 3px #f6d55c, inset 0 0 16px rgba(80,45,0,0.28);
        display: flex; align-items: center; justify-content: center;
        position: relative;
    }}
    .bolt {{
        position: absolute; width: 12px; height: 12px; border-radius: 50%;
        background: radial-gradient(circle at 35% 35%, #c9ccd1, #383b40);
        border: 1px solid #1a1a1a;
    }}
    .b1 {{ left: 16px; top: 50%; transform: translateY(-50%); }}
    .b2 {{ right: 16px; top: 50%; transform: translateY(-50%); }}
    .ind {{
        position: absolute; left: 36px; bottom: 12px;
        font-family: 'Segoe UI', sans-serif; font-weight: 800; font-size: 13px;
        letter-spacing: 1px; color: #193b78;
    }}
    .num {{
        font-family: 'Bahnschrift', 'Impact', 'Arial', sans-serif;
        font-weight: 800;
        font-size: 62px;
        letter-spacing: 3.5px;
        color: #141210;
        text-shadow: 0 2px 0 rgba(255,235,140,0.55);
        margin-left: 16px;
    }}
    </style></head><body><div class="plate">
      <div class="bolt b1"></div><div class="bolt b2"></div>
      <div class="ind">IND</div>
      <div class="num">WB 04 E 1957</div>
    </div></body></html>"""
    specs.append(("plate_kolkata.png", 512, 128, plate_html, True))

    # --- Warm Multi-Room Window Interiors (512x512) ---
    interiors = {
        "interior_kolkata.png": (
            "#ffbd63", "#c96e26", "#5e2b12", "#261209",
            ["#9e2d24", "#1b6b63", "#e6c37a", "#c95b2a", "#3d5e49"],
            "warm_kolkata"
        ),
        "interior_tokyo.png": (
            "#8cc8e6", "#396185", "#1c2d45", "#0c1421",
            ["#ff5892", "#47ecff", "#ffcf54", "#b58cff", "#7dffc5"],
            "neon_tokyo"
        ),
        "interior_london.png": (
            "#ffbe73", "#ba702c", "#542f16", "#231209",
            ["#7a2020", "#224a38", "#d4b46b", "#5c3824", "#8c522b"],
            "pub_london"
        ),
    }
    rng = np.random.default_rng(99)
    for fn, wall_top, wall_mid, wood, frame_dark, palette, mode in [
        (k, *v[:5], v[5]) for k, v in interiors.items()
    ]:
        # Build 6 glowing room panes with curtains, shelves, pendant lamps, and silhouettes
        panes_html = []
        for row in range(2):
            for col in range(3):
                lamp_x = 28 + col * 20
                glow_color = wall_top if mode != "neon_tokyo" else ("#ffd27a" if (row + col) % 2 == 0 else "#62ecff")
                shade_color = "#2e1608" if mode != "neon_tokyo" else "#162030"
                # Random cozy shelf items
                books = []
                for s_idx in range(7):
                    bw = int(rng.integers(10, 22))
                    bh = int(rng.integers(22, 48))
                    bc = palette[int(rng.integers(0, len(palette)))]
                    books.append(f'<span style="width:{bw}px;height:{bh}px;background:{bc};"></span>')
                books2 = []
                for s_idx in range(7):
                    bw = int(rng.integers(10, 22))
                    bh = int(rng.integers(20, 44))
                    bc = palette[int(rng.integers(0, len(palette)))]
                    books2.append(f'<span style="width:{bw}px;height:{bh}px;background:{bc};"></span>')
                # Add warm hanging bulb inside every pane
                pane = f"""
                <div class="pane">
                  <div class="bg" style="background:radial-gradient(circle at {lamp_x}% 22%, {glow_color} 0%, {wall_mid} 55%, {wood} 100%);"></div>
                  <div class="cord" style="left:{lamp_x}%;"></div>
                  <div class="shade" style="left:{lamp_x}%;background:{shade_color};"></div>
                  <div class="bulb" style="left:{lamp_x}%;box-shadow:0 0 28px 10px {glow_color};"></div>
                  <div class="shelf" style="top:54%;">{''.join(books)}</div>
                  <div class="shelf" style="top:84%;">{''.join(books2)}</div>
                  <div class="curtain-l"></div>
                  <div class="curtain-r"></div>
                  <div class="counter"></div>
                  <div class="glass-sheen"></div>
                </div>"""
                panes_html.append(pane)

        html = f"""<!doctype html><html><head><meta charset="utf-8"><style>{base_reset}
        .grid {{
            width: 512px; height: 512px;
            background: {frame_dark};
            display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(2, 1fr);
            gap: 12px; padding: 12px;
        }}
        .pane {{
            position: relative; overflow: hidden;
            border-radius: 3px;
            box-shadow: inset 0 0 18px rgba(0,0,0,0.55);
        }}
        .bg {{ position: absolute; inset: 0; }}
        .cord {{ position: absolute; top: 0; width: 2px; height: 34px; background: rgba(20,12,8,0.8); transform: translateX(-50%); }}
        .shade {{ position: absolute; top: 28px; width: 34px; height: 14px; border-radius: 16px 16px 3px 3px; transform: translateX(-50%); }}
        .bulb {{ position: absolute; top: 40px; width: 12px; height: 12px; border-radius: 50%; background: #fff9e6; transform: translateX(-50%); }}
        .shelf {{
            position: absolute; left: 6px; right: 6px; height: 52px;
            display: flex; align-items: flex-end; gap: 3px; padding: 0 4px;
            border-bottom: 6px solid rgba(25,14,8,0.82);
            transform: translateY(-100%);
            filter: blur(0.6px); opacity: 0.88;
        }}
        .shelf span {{ display: block; border-radius: 2px 2px 0 0; opacity: 0.9; box-shadow: inset -2px 0 rgba(0,0,0,0.3); }}
        .curtain-l, .curtain-r {{
            position: absolute; top: 0; bottom: 0; width: 16%;
            background: linear-gradient(90deg, rgba(16,10,8,0.72), rgba(16,10,8,0.12));
        }}
        .curtain-l {{ left: 0; }}
        .curtain-r {{ right: 0; transform: scaleX(-1); }}
        .counter {{
            position: absolute; left: 0; right: 0; bottom: 0; height: 16%;
            background: linear-gradient(180deg, rgba(35,18,10,0.65), rgba(12,6,4,0.92));
        }}
        .glass-sheen {{
            position: absolute; inset: 0;
            background: linear-gradient(132deg, rgba(255,255,255,0.12) 0%, transparent 32%, transparent 72%, rgba(255,255,255,0.05) 100%);
        }}
        </style></head><body><div class="grid">{''.join(panes_html)}</div></body></html>"""
        specs.append((fn, 512, 512, html, False))

    return specs


def render_signage_and_interiors() -> None:
    print("\n[5/5] Rendering Bengali/Japanese/English signage, TAXI box, plate & interiors (Chromium HarfBuzz)...")
    if not CHROMIUM_PATH.exists():
        raise FileNotFoundError(f"Chromium not found at {CHROMIUM_PATH}")
    from playwright.sync_api import sync_playwright

    specs = build_sign_html_specs()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=str(CHROMIUM_PATH),
            headless=True,
            args=["--headless=new", "--disable-gpu-sandbox"],
        )
        page = browser.new_page(device_scale_factor=1)
        for idx, (fn, w, h, html, weather) in enumerate(specs):
            page.set_viewport_size({"width": w, "height": h})
            page.set_content(html, wait_until="load")
            page.evaluate("() => document.fonts.ready")
            png_bytes = page.screenshot(type="png")
            img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
            if weather:
                img = add_weathering(img, strength=0.075, streaks=(fn.startswith("sign_")), seed=100 + idx)
            out_path = TEX_DIR / fn
            img.save(out_path, optimize=True)
            print(f"  OK {fn} ({w}x{h}, {out_path.stat().st_size/1024:.0f} KB)")
        browser.close()


# ---------------------------------------------------------------------------
# 6. Update CREDITS.txt
# ---------------------------------------------------------------------------
def write_credits(hdri_credits: List[dict], pbr_credits: List[dict], model_credits: List[dict]) -> None:
    lines = [
        "# TableShow / Nightline Drift — Asset Credits & Licenses",
        "",
        "## Verified Public Domain (CC0 1.0) Assets — Poly Haven",
        "All downloaded environment HDRIs, photogrammetry PBR texture sets, and prop GLBs are sourced directly via the live Poly Haven API (`https://api.polyhaven.com/files/<id>`) under **CC0 1.0 Universal (Public Domain)**.",
        "",
        "### HDRI Environment Maps (`client/public/env/`)",
    ]
    for c in hdri_credits:
        lines.append(f"- `{c['file']}` — `{c['id']}` by {c['authors']} ({c['kind']}), CC0 1.0 — {c['url']}")
    lines += [
        "- `client/public/env/night.hdr` — Pre-existing TableShow HDRI fallback (kept untouched)",
        "",
        "### Photogrammetry PBR Texture Sets (`client/public/textures/drift/`)",
    ]
    for c in pbr_credits:
        lines.append(f"- `{c['file']}` — `{c['id']}` by {c['authors']} ({c['kind']}), CC0 1.0 — {c['url']}")
    lines += [
        "",
        "### 3D Prop Models (`client/public/models/drift/cc0/`)",
    ]
    for c in model_credits:
        lines.append(f"- `{c['file']}` — `{c['id']}` by {c['authors']} ({c['kind']}), CC0 1.0 — {c['url']}")
    lines += [
        "",
        "## Original Project-Generated Assets (CC0 / Project Original)",
        "### 3D Vehicles & Architecture (Blender 5.3 — `scripts/blender/`)",
        "- `client/public/models/drift/drift-car.glb` — Original Kolkata Ambassador Mk. IV–inspired taxi (`scripts/blender/build_drift_car.py`), CC0 / Project original",
        "- `client/public/models/drift/drift-coupe.glb` — Original street drift coupe (`scripts/blender/build_drift_car.py`), CC0 / Project original",
        "- `client/public/models/drift/street-props.glb` — Original streetlamps, stall, poles & props (`scripts/blender/build_street_assets.py`), CC0 / Project original",
        "- `client/public/models/drift/building-kolkata.glb`, `building-tokyo.glb`, `building-london.glb` — Original modular city building kits (`scripts/blender/build_street_assets.py`), CC0 / Project original",
        "",
        "### Signage, Vehicle Graphics, Decals & Masks (`scripts/fetch_drift_cc0.py`)",
        "- `client/public/textures/drift/sign_kolkata_0..3.png` — Original Bengali hand-painted shop signboards (`চা ঘর`, `মিষ্টান্ন ভাণ্ডার`, `দর্জি`, `বই ঘর`), CC0",
        "- `client/public/textures/drift/sign_tokyo_0..3.png` — Original Japanese neon signs (`ラーメン 深夜`, `湾岸モータース`, `喫茶・珈琲`, `ネオン整備`), CC0",
        "- `client/public/textures/drift/sign_london_0..3.png` — Original Victorian fascia signs (`THAMES PUB`, `CROWN BOOKS`, `CITY MOTORS`, `BRIDGE CAFE`), CC0",
        "- `client/public/textures/drift/taxi_sign.png` — Original backlit `TAXI` roof-box panel, CC0",
        "- `client/public/textures/drift/plate_kolkata.png` — Original West Bengal taxi plate `WB 04 E 1957`, CC0",
        "- `client/public/textures/drift/interior_kolkata.png`, `interior_tokyo.png`, `interior_london.png` — Original multi-room shop window interiors, CC0",
        "- `client/public/textures/drift/puddle_noise.png` — Seamless periodic fBM monsoon puddle mask (0.03 mirror -> 0.78 damp stone), CC0",
        "- `client/public/textures/drift/decal_atlas.png` — 2x2 RGBA road decal atlas (oil slick, cracks, manhole cover, zebra marks), CC0",
        "",
        "## Existing Repo Assets (Pre-existing)",
        "- `client/public/audio/mystery-loop.mp3` — Pre-existing TableShow audio loop",
        "- `client/public/models/candelabra.glb`, `monster.glb`, `spellbook.glb` — Pre-existing TableShow props",
        "",
        "## Runtime Procedural WebGL Additions (Original, CC0 / Project original)",
        "- `DriftSky.jsx` — procedural living sky dome (stars, moon/sun, clouds, city glow, lightning)",
        "- `DriftPostFX.jsx` — custom volumetric fog ray-march, radial speed blur and adaptive exposure effects (postprocessing library, MIT)",
        "- `DriftAtmosphere.jsx` — GPU rain/snow/splash shaders, lightning pulses, lamp pool",
        "- `DriftLife.jsx` — procedural crowd, ambient traffic, dust/leaves/embers and steam vents",
        "- `materialPatches.js` — world-space grime, roughness breakup and anti-tiling shader patch",
        "- `audio.js` — synthesised WebAudio engine, rain, wind, thunder, screech, boost and impacts",
        "- `drift-extra.css` / `DriftStage.jsx` — branded loading curtain and GFX panel controls",
    ]
    CREDITS_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\nOK Updated {CREDITS_PATH}")


def main() -> int:
    hdri_credits = download_hdris()
    pbr_credits = download_pbr_sets()
    model_credits = download_cc0_models()
    print("\n[4/5] Generating seamless puddle_noise.png and 1024x1024 decal_atlas.png...")
    generate_seamless_puddle_mask(512)
    generate_decal_atlas(1024)
    render_signage_and_interiors()
    write_credits(hdri_credits, pbr_credits, model_credits)
    print("\nALL DONE.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
