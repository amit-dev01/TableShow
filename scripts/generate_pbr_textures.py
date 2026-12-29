# Generates seamless tileable CC0-original PBR texture sets (Prompt 2, 15, 17, 18, 36):
# - Albedo (sRGB), Normal (OpenGL Y+ linear), Roughness (linear), AO (linear)
# - Regional signage atlases for Kolkata, Tokyo, London (invented names only!)
# - Decal atlas (oil stains, cracks, tyre skids, road arrows, manhole cover)
# Run: python scripts/generate_pbr_textures.py

import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = os.path.abspath("client/public/textures/drift")
os.makedirs(OUT, exist_ok=True)


def tileable_fbm(size, octaves=5, seed=42):
    """Generates smooth seamless tileable fbm noise in [0, 1] using FFT/wrapped bilinear octaves."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    for o in range(octaves):
        freq = 2 ** (o + 2)
        if freq > size // 2:
            break
        grid = rng.random((freq, freq), dtype=np.float32)
        # Upsample cleanly with periodic wrap via PIL tile padding
        pad = np.pad(grid, 1, mode="wrap")
        im = Image.fromarray((pad * 255).astype(np.uint8), mode="L")
        up_size = size + (2 * size) // freq
        up = np.asarray(im.resize((up_size, up_size), Image.BICUBIC), dtype=np.float32) / 255.0
        off = size // freq
        crop = up[off:off + size, off:off + size]
        acc += crop * amp
        norm += amp
        amp *= 0.5
    acc = acc / max(1e-6, norm)
    lo, hi = acc.min(), acc.max()
    return (acc - lo) / max(1e-6, hi - lo)


def height_to_normal(height, strength=3.0):
    """OpenGL Y+ tangent-space normal map (matching Three.js convention, Prompt 12)."""
    dx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    dy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    nx = -dx * strength
    ny = dy * strength  # Y+ OpenGL flip for top-down image coords
    nz = np.ones_like(height)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack([(nx * inv * 0.5 + 0.5), (ny * inv * 0.5 + 0.5), (nz * inv * 0.5 + 0.5)], axis=-1)
    return Image.fromarray(np.clip(rgb * 255, 0, 255).astype(np.uint8), mode="RGB")


def save_gray(arr, name):
    Image.fromarray(np.clip(arr * 255, 0, 255).astype(np.uint8), mode="L").save(os.path.join(OUT, name))


def save_rgb(arr, name):
    Image.fromarray(np.clip(arr * 255, 0, 255).astype(np.uint8), mode="RGB").save(os.path.join(OUT, name))


def make_asphalt(prefix, base_rgb, seed, grit=0.14):
    S = 1024
    macro = tileable_fbm(S, octaves=5, seed=seed)
    med = tileable_fbm(S, octaves=4, seed=seed + 11)
    fine = np.random.default_rng(seed + 99).random((S, S), dtype=np.float32)

    # Subtle cracks / wear streaks
    streak = tileable_fbm(S, octaves=3, seed=seed + 27)
    crack = np.clip(1.0 - np.abs(streak - 0.5) * 28.0, 0, 1) * 0.45

    h = 0.45 * macro + 0.25 * med + 0.30 * fine - crack * 0.6
    # Albedo
    albedo = np.zeros((S, S, 3), dtype=np.float32)
    tone = 0.78 + macro * 0.28 + (fine - 0.5) * grit - crack * 0.35
    for c in range(3):
        albedo[:, :, c] = base_rgb[c] * tone
    save_rgb(albedo, f"{prefix}_albedo.png")

    # Normal (OpenGL Y+)
    height_to_normal(h, strength=5.5).save(os.path.join(OUT, f"{prefix}_normal.png"))

    # Roughness (~0.75-0.95 asphalt, cracks rougher, tyre tracks slightly smoother)
    rough = np.clip(0.84 + (med - 0.5) * 0.18 + crack * 0.14 + (fine - 0.5) * 0.08, 0.55, 0.98)
    save_gray(rough, f"{prefix}_rough.png")

    # AO
    ao = np.clip(1.0 - crack * 0.5 - (1.0 - macro) * 0.14, 0.45, 1.0)
    save_gray(ao, f"{prefix}_ao.png")


def make_cobblestone():
    S = 1024
    rows, cols = 16, 8
    y, x = np.mgrid[0:S, 0:S].astype(np.float32) / S
    ry = y * rows
    row_i = np.floor(ry).astype(np.int32)
    fy = ry - row_i
    shift = (row_i % 2) * 0.5
    rx = x * cols + shift
    col_i = np.floor(rx).astype(np.int32) % cols
    fx = rx - np.floor(rx)

    # Rounded stone dome height
    edge_x = np.minimum(fx, 1.0 - fx)
    edge_y = np.minimum(fy, 1.0 - fy)
    mortar = np.clip(np.minimum(edge_x * 9.0, edge_y * 6.0), 0, 1)
    dome = np.sin(np.clip(fx, 0, 1) * math.pi) * np.sin(np.clip(fy, 0, 1) * math.pi)
    noise = tileable_fbm(S, octaves=4, seed=71)

    rng = np.random.default_rng(77)
    stone_tint = rng.uniform(0.75, 1.18, size=(rows, cols)).astype(np.float32)
    tint = stone_tint[row_i % rows, col_i % cols]

    h = mortar * (0.45 + 0.42 * dome + 0.15 * noise)
    albedo = np.zeros((S, S, 3), dtype=np.float32)
    base = np.array([0.21, 0.215, 0.235], dtype=np.float32)
    for c in range(3):
        albedo[:, :, c] = base[c] * tint * (0.45 + 0.65 * mortar) * (0.85 + 0.25 * noise)
    save_rgb(albedo, "london_cobble_albedo.png")
    height_to_normal(h, strength=14.0).save(os.path.join(OUT, "london_cobble_normal.png"))
    rough = np.clip(0.55 + (1.0 - mortar) * 0.40 + (noise - 0.5) * 0.16, 0.35, 0.98)
    save_gray(rough, "london_cobble_rough.png")
    ao = np.clip(0.45 + 0.55 * mortar, 0.35, 1.0)
    save_gray(ao, "london_cobble_ao.png")


def make_facade_plaster(prefix, base_rgb, seed, brick=False):
    S = 512
    fbm = tileable_fbm(S, octaves=4, seed=seed)
    streak = tileable_fbm(S, octaves=3, seed=seed + 5)
    # Vertical rain leak streaks (Prompt 16!)
    y = np.linspace(0, 1, S, dtype=np.float32)[:, None]
    leak = np.clip((1.0 - y * 0.7) * np.roll(streak, 0, axis=1), 0, 1)
    # Damp base near bottom edge
    damp = np.clip((y - 0.65) * 2.8, 0, 1) * (0.6 + 0.4 * fbm)

    h = fbm * 0.5 + 0.2 * streak
    if brick:
        rows, cols = 16, 8
        yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
        ri = np.floor(yy * rows).astype(np.int32)
        fy = (yy * rows) % 1.0
        fx = (xx * cols + (ri % 2) * 0.5) % 1.0
        mortar = np.clip(np.minimum(np.minimum(fx, 1 - fx) * 14, np.minimum(fy, 1 - fy) * 10), 0, 1)
        h = h * 0.35 + mortar * 0.65
        albedo = np.zeros((S, S, 3), dtype=np.float32)
        for c in range(3):
            col = base_rgb[c] * (0.78 + 0.32 * fbm) * (1.0 - damp * 0.35) * (1.0 - leak * 0.14)
            mortar_c = 0.28
            albedo[:, :, c] = mortar_c * (1.0 - mortar) + col * mortar
    else:
        albedo = np.zeros((S, S, 3), dtype=np.float32)
        for c in range(3):
            albedo[:, :, c] = base_rgb[c] * (0.80 + 0.32 * fbm) * (1.0 - damp * 0.38) * (1.0 - leak * 0.18)

    save_rgb(albedo, f"{prefix}_albedo.png")
    height_to_normal(h, strength=6.0 if brick else 3.2).save(os.path.join(OUT, f"{prefix}_normal.png"))
    rough = np.clip(0.84 - damp * 0.32 + (fbm - 0.5) * 0.16, 0.38, 0.98)
    save_gray(rough, f"{prefix}_rough.png")
    ao = np.clip(0.75 + 0.25 * (1.0 - damp * 0.5) * fbm, 0.4, 1.0)
    save_gray(ao, f"{prefix}_ao.png")


def make_sidewalk():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    n = 4
    fx = (xx * n) % 1.0
    fy = (yy * n) % 1.0
    seam = np.clip(np.minimum(np.minimum(fx, 1 - fx), np.minimum(fy, 1 - fy)) * 32.0, 0, 1)
    fbm = tileable_fbm(S, octaves=4, seed=123)
    h = seam * (0.65 + 0.35 * fbm)
    albedo = np.zeros((S, S, 3), dtype=np.float32)
    for c, v in enumerate([0.27, 0.26, 0.25]):
        albedo[:, :, c] = v * (0.55 + 0.45 * seam) * (0.82 + 0.28 * fbm)
    save_rgb(albedo, "sidewalk_albedo.png")
    height_to_normal(h, strength=6.5).save(os.path.join(OUT, "sidewalk_normal.png"))
    save_gray(np.clip(0.78 + (fbm - 0.5) * 0.22 + (1 - seam) * 0.15, 0.45, 0.98), "sidewalk_rough.png")
    save_gray(np.clip(0.55 + 0.45 * seam, 0.4, 1.0), "sidewalk_ao.png")


def make_noise_mask():
    # World-space wet puddle mask & macro breakup noise (Prompts 5 & 18)
    save_gray(tileable_fbm(512, octaves=5, seed=303), "puddle_noise.png")


def make_decal_atlas():
    # 512x512 RGBA decal: dark curved rubber skid / oil patch / drain cover
    S = 512
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # Oil stain (top-left quadrant)
    for r in range(88, 12, -8):
        a = int(110 * (1.0 - r / 96.0) + 18)
        d.ellipse([128 - r * 1.1, 128 - r * 0.85, 128 + r * 1.1, 128 + r * 0.85], fill=(12, 14, 18, a))
    # Tyre skid marks (top-right quadrant)
    for xoff in [-24, 24]:
        d.rectangle([384 + xoff - 10, 16, 384 + xoff + 10, 240], fill=(10, 10, 12, 165))
    # Manhole cover (bottom-left quadrant)
    d.ellipse([48, 304, 208, 464], fill=(42, 44, 48, 255), outline=(22, 22, 24, 255), width=6)
    for rad in [24, 46, 64]:
        d.ellipse([128 - rad, 384 - rad, 128 + rad, 384 + rad], outline=(62, 65, 70, 220), width=3)
    # White lane arrow (bottom-right quadrant)
    d.polygon([(384, 286), (434, 344), (402, 344), (402, 476), (366, 476), (366, 344), (334, 344)], fill=(230, 228, 220, 210))
    im = im.filter(ImageFilter.GaussianBlur(radius=0.6))
    im.save(os.path.join(OUT, "decal_atlas.png"))


def load_font(size):
    for p in [
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/calibrib.ttf",
    ]:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def make_signs(city_id, entries, bg_colors, text_colors):
    W, H = 512, 128
    for idx, text in enumerate(entries):
        bg = bg_colors[idx % len(bg_colors)]
        fg = text_colors[idx % len(text_colors)]
        im = Image.new("RGB", (W, H), bg)
        d = ImageDraw.Draw(im)
        d.rectangle([6, 6, W - 7, H - 7], outline=fg, width=5)
        fnt = load_font(38)
        bbox = d.textbbox((0, 0), text, font=fnt)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        d.text(((W - tw) // 2, (H - th) // 2 - 4), text, fill=fg, font=fnt)
        im.save(os.path.join(OUT, f"sign_{city_id}_{idx}.png"))


print("Generating seamless PBR textures in", OUT)
make_asphalt("kolkata_road", (0.16, 0.16, 0.17), seed=10)
make_asphalt("tokyo_road", (0.12, 0.125, 0.14), seed=21, grit=0.10)
make_cobblestone()
make_facade_plaster("kolkata_wall", (0.58, 0.34, 0.24), seed=41, brick=False)
make_facade_plaster("tokyo_wall", (0.20, 0.22, 0.28), seed=52, brick=False)
make_facade_plaster("london_wall", (0.38, 0.24, 0.20), seed=63, brick=True)
make_sidewalk()
make_noise_mask()
make_decal_atlas()

make_signs(
    "kolkata",
    ["HOOGHLY CHAI", "PARK BOOKS", "MAIDAN MOTORS", "BALLYGUNGE CAFE"],
    [(128, 30, 22), (24, 62, 58), (156, 94, 18), (44, 30, 82)],
    [(255, 226, 170), (255, 240, 200), (255, 246, 224), (255, 210, 145)],
)
make_signs(
    "tokyo",
    ["WANGAN DRIFT", "KURO RAMEN", "SHIBUYA CLUB", "AOI GARAGE"],
    [(18, 22, 54), (48, 12, 34), (10, 38, 56), (34, 18, 60)],
    [(92, 222, 255), (255, 92, 138), (138, 255, 216), (255, 198, 92)],
)
make_signs(
    "london",
    ["THAMES PUB", "CROWN BOOKS", "BRIDGE CAFE", "CITY MOTORS"],
    [(22, 34, 32), (48, 18, 22), (20, 30, 48), (38, 32, 28)],
    [(255, 224, 160), (248, 242, 228), (255, 216, 138), (230, 236, 244)],
)

print("TEXTURES_OK:", len(os.listdir(OUT)), "files")
