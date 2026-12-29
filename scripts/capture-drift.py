# Deterministic same-camera progression capture for Nightline Drift PDF passes.
# Captures Phase 0 -> Pass 1 -> Silhouette -> Pass 2 -> Pass 3 -> Pass 4 -> Pass 5 (ACES & AgX) -> Pass 6 -> Tokyo & London.
# Usage: python scripts/capture-drift.py

import json
import os
import sys
import time
from playwright.sync_api import sync_playwright

OUT_DIR = os.path.abspath("shots")
os.makedirs(OUT_DIR, exist_ok=True)
URL = "http://127.0.0.1:3000/screen?solo=drift&city=kolkata"

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

GRAYBOX = {
    "blenderModels": False,
    "pbrTextures": False,
    "roughnessBreakup": False,
    "decals": False,
    "hdri": False,
    "nightLights": False,
    "shadows": True,
    "contactAo": False,
    "heroRim": False,
    "rain": False,
    "wetRoad": False,
    "smokeSpray": False,
    "volumetricFog": False,
    "motionBlur": False,
    "bloom": False,
    "filmGrade": False,
    "toneMapping": "aces",
    "setDressing": False,
    "wires": False,
    "silhouetteMode": False,
    "timePreset": "night",
}

STAGES = [
    ("phase0_graybox", {}),
    ("pass1_blender", {"blenderModels": True}),
    ("pass1_silhouette", {"blenderModels": True, "silhouetteMode": True}),
    ("pass2_pbr", {"silhouetteMode": False, "pbrTextures": True, "roughnessBreakup": True, "decals": True}),
    ("pass3_night", {"hdri": True, "nightLights": True, "contactAo": True, "heroRim": True}),
    ("pass4_rain_wet", {"rain": True, "wetRoad": True, "smokeSpray": True}),
    ("pass5_aces", {"volumetricFog": True, "bloom": True, "filmGrade": True, "toneMapping": "aces"}),
    ("pass5_agx", {"toneMapping": "agx"}),
    ("pass6_kolkata_full", {"toneMapping": "aces", "setDressing": True, "wires": True}),
]


def wait_frames(page, n=6):
    page.evaluate(f"""() => new Promise(resolve => {{
        let c = 0;
        const tick = () => {{ c++; if (c >= {n}) resolve(); else requestAnimationFrame(tick); }};
        requestAnimationFrame(tick);
    }})""")


def main():
    errors = []
    report = []
    with sync_playwright() as pw:
        # Prefer hardware/ANGLE D3D11 on Windows first, fallback to SwiftShader.
        launch_args = {
            "headless": True,
            "args": [
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--ignore-gpu-blocklist",
                "--window-size=1280,720",
            ],
        }
        if os.path.exists(EDGE):
            launch_args["executable_path"] = EDGE
        browser = pw.chromium.launch(**launch_args)
        ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        page = ctx.new_page()
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))

        print("Opening:", URL, flush=True)
        page.goto(URL, wait_until="domcontentloaded", timeout=30000)
        page.wait_for_function("() => Boolean(window.__DRIFT_DEBUG__)", timeout=30000)
        time.sleep(1.5)

        # Position hero camera behind slot 0 grid facing down the wet boulevard (-Z)!
        # Compute directly from live car 0 pose so every single pass uses the EXACT same angle.
        cam_script = """() => {
            const cars = window.__DRIFT_DEBUG__.getCars();
            const c = cars[0] || { x: -2.8, z: 10, y: Math.PI };
            const fx = Math.sin(c.y), fz = Math.cos(c.y);
            const rx = -fz, rz = fx;
            const pos = [c.x - fx * 9.5 + rx * 1.4, 2.55, c.z - fz * 9.5 + rz * 1.4];
            const look = [c.x + fx * 18.0, 1.35, c.z + fz * 18.0];
            window.__DRIFT_DEBUG__.setCamera(pos, look, 52);
            return { pos, look };
        }"""

        # Start clean at Graybox
        page.evaluate(f"() => window.__DRIFT_DEBUG__.setEffects({json.dumps(GRAYBOX)})")
        wait_frames(page, 6)
        cam_info = page.evaluate(cam_script)
        print("LOCKED_CAMERA:", cam_info, flush=True)

        for name, patch in STAGES:
            if patch:
                page.evaluate(f"() => window.__DRIFT_DEBUG__.setEffects({json.dumps(patch)})")
            wait_frames(page, 6)
            out_path = os.path.join(OUT_DIR, f"{name}.png")
            page.screenshot(path=out_path, timeout=30000)
            m = page.evaluate("() => window.__DRIFT_DEBUG__.getMetrics()")
            report.append({"stage": name, **m})
            print(f"CAPTURED {name}: calls={m['calls']} tris={m['tris']} tex={m['textures']}", flush=True)

        # Capture Golden Hour preset (Prompt 27)
        page.evaluate("() => window.__DRIFT_DEBUG__.setEffects({ timePreset: 'golden', rain: false })")
        wait_frames(page, 5)
        page.screenshot(path=os.path.join(OUT_DIR, "pass6_kolkata_golden.png"), timeout=30000)
        print("CAPTURED pass6_kolkata_golden", flush=True)

        # Capture Tokyo and London full night builds
        for city in ("tokyo", "london"):
            page.evaluate(f"() => {{ window.__DRIFT_DEBUG__.setEffects({{ timePreset: 'night', rain: true, setDressing: true, wires: true }}); window.__DRIFT_DEBUG__.setCity('{city}'); }}")
            time.sleep(2.0)
            wait_frames(page, 6)
            page.evaluate(cam_script)
            wait_frames(page, 6)
            out_path = os.path.join(OUT_DIR, f"pass7_{city}_full.png")
            page.screenshot(path=out_path, timeout=30000)
            m = page.evaluate("() => window.__DRIFT_DEBUG__.getMetrics()")
            report.append({"stage": f"pass7_{city}_full", **m})
            print(f"CAPTURED pass7_{city}_full: calls={m['calls']} tris={m['tris']}", flush=True)

        with open(os.path.join(OUT_DIR, "report.json"), "w") as f:
            json.dump({"camera": cam_info, "report": report, "consoleErrors": errors}, f, indent=2)
        print("CONSOLE_ERRORS:", len(errors), errors[:5], flush=True)
        browser.close()


if __name__ == "__main__":
    main()
