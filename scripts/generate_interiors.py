# Generates rich lit interior window/shopfront textures for Kolkata, Tokyo, London (Prompt 19!)
# Run: python scripts/generate_interiors.py
import os, random
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.abspath("client/public/textures/drift")
os.makedirs(OUT, exist_ok=True)

def make_interior(city, bg_rgb, shelf_rgb, item_colors, frame_rgb, seed):
    rng = random.Random(seed)
    W, H = 512, 512
    im = Image.new("RGB", (W, H), bg_rgb)
    d = ImageDraw.Draw(im)

    # Warm ceiling bulb glow gradient
    for y in range(H):
        t = max(0.0, 1.0 - y / (H * 0.85))
        r = int(min(255, bg_rgb[0] + t * 95))
        g = int(min(255, bg_rgb[1] + t * 72))
        b = int(min(255, bg_rgb[2] + t * 38))
        d.line([(0, y), (W, y)], fill=(r, g, b))

    # Shelves / interior rows packed with colorful goods (books, jars, racks, curtains)
    for row in range(1, 5):
        sy = int(row * H / 5.2)
        d.rectangle([16, sy, W - 16, sy + 12], fill=shelf_rgb)
        x = 24
        while x < W - 36:
            iw = rng.randint(14, 34)
            ih = rng.randint(28, 62)
            col = rng.choice(item_colors)
            d.rectangle([x, sy - ih, x + iw, sy], fill=col)
            x += iw + rng.randint(3, 9)

    # Bright overhead ceiling fluorescent / pendant lights
    for lx in [128, 256, 384]:
        d.ellipse([lx - 26, 20, lx + 26, 54], fill=(255, 244, 214))

    im = im.filter(ImageFilter.GaussianBlur(radius=1.8))

    # Dark window mullions / shop bars over blurred interior
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W - 1, H - 1], outline=frame_rgb, width=18)
    for vx in [W // 3, (2 * W) // 3]:
        d.rectangle([vx - 5, 0, vx + 5, H], fill=frame_rgb)
    d.rectangle([0, H // 2 - 5, W, H // 2 + 5], fill=frame_rgb)
    im.save(os.path.join(OUT, f"interior_{city}.png"))

make_interior(
    "kolkata", (165, 92, 34), (72, 36, 18),
    [(235, 196, 120), (190, 62, 42), (48, 128, 110), (242, 145, 52), (248, 232, 196)],
    (28, 18, 14), 101
)
make_interior(
    "tokyo", (36, 86, 128), (22, 32, 54),
    [(92, 226, 255), (255, 86, 142), (168, 255, 220), (255, 214, 96), (160, 130, 255)],
    (16, 20, 32), 202
)
make_interior(
    "london", (142, 86, 38), (58, 34, 22),
    [(216, 168, 96), (156, 48, 44), (58, 94, 72), (244, 224, 180), (96, 62, 38)],
    (24, 26, 30), 303
)
print("INTERIORS_OK")
