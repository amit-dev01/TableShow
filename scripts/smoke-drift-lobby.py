# Smoke test for the Nightline Drift lobby flow (browser UI).
# Opens the big screen with NO phones joined, picks Nightline Drift, checks the
# Start button is enabled and visible, clicks it, and confirms a solo race
# against AI starts (solo HUD + AI opponents listed).
#
# Usage:
#   npm run build && npm start          # in one terminal
#   python scripts/smoke-drift-lobby.py [base_url]
# Default base_url: http://127.0.0.1:3000 (or SMOKE_URL env var).
# Needs Python Playwright (`pip install playwright`). Uses Microsoft Edge if present,
# otherwise Playwright's bundled Chromium.

import json
import os
import re
import sys
import time

from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("SMOKE_URL") or "http://127.0.0.1:3000").rstrip("/")
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

result = {}
page_errors = []


def fail(msg):
    print("FAIL -", msg, flush=True)
    raise SystemExit(1)


def pick_browser_executable():
    for env in ("BROWSER_PATH",):
        if os.environ.get(env) and os.path.exists(os.environ[env]):
            return os.environ[env]
    if os.environ.get("PLAYWRIGHT_BUNDLED") != "1":
        for path in (EDGE, CHROME):
            if os.path.exists(path):
                return path
    return None


with sync_playwright() as pw:
    launch = {
        "headless": True,
        "args": ["--window-size=1366,768"],
    }
    exe = pick_browser_executable()
    if exe:
        launch["executable_path"] = exe
    try:
        browser = pw.chromium.launch(**launch)
    except Exception as e:
        fail(f"Could not launch browser ({e}). Install Playwright browsers or set BROWSER_PATH.")
    try:
        page = browser.new_page(viewport={"width": 1366, "height": 768})
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.goto(f"{BASE}/screen?game=drift", wait_until="domcontentloaded", timeout=45000)

        # 1. Big screen lobby is open with zero phones joined.
        try:
            page.wait_for_selector(".room-code", timeout=30000)
        except Exception:
            fail("Lobby did not open (no room code panel).")
        room_code = page.locator(".room-code").first.inner_text().strip()
        joined = page.locator(".p-row").count()
        if joined != 0:
            fail(f"Expected zero joined phones, found {joined} player rows.")
        print(f"ok   - big screen opened with no phones joined (room {room_code})", flush=True)

        # 2. Pick Nightline Drift (handles old lobby cards and the newer unified picker).
        picked = False
        new_card = page.locator(".ul-pick", has_text="Nightline Drift")
        old_card = page.locator(".game-card", has_text="Nightline Drift")
        if new_card.count() > 0:
            if "on" not in (new_card.first.get_attribute("class") or "").split():
                new_card.first.click()
            picked = "on" in (new_card.first.get_attribute("class") or "").split()
            selected_name = new_card.first.inner_text()
        elif old_card.count() > 0:
            old_card.first.click()
            picked = "on" in (old_card.first.get_attribute("class") or "").split()
            selected_name = old_card.first.inner_text()
        if not picked:
            fail("Nightline Drift could not be selected in the lobby.")
        if "Nightline Drift" not in selected_name:
            fail(f"Wrong game selected: {selected_name!r}")
        print("ok   - Nightline Drift selected", flush=True)

        # 3. Start button exists, is above the fold, enabled, and reflects solo-vs-AI.
        start = page.locator("button", has_text=re.compile(r"Start Nightline Drift")).first
        try:
            start.wait_for(state="visible", timeout=10000)
        except Exception:
            fail("Start Nightline Drift button is not visible in the lobby.")
        box = start.bounding_box()
        if not box or box["y"] < 0 or box["y"] + box["height"] > 768:
            fail(f"Start button is outside the visible viewport: {box}")
        if start.is_disabled():
            fail(f"Start button is disabled with no phones joined: {start.inner_text()!r}")
        start_text = start.inner_text().strip()
        if "Solo" not in start_text and "AI" not in start_text:
            fail(f"Start button does not say solo/AI with no phones joined: {start_text!r}")
        print(f"ok   - Start button is enabled and visible: {start_text!r}", flush=True)

        # 4. Click Start and confirm the solo race against AI launches.
        start.click()
        try:
            page.wait_for_selector(".drift-hud", state="attached", timeout=60000)
        except Exception:
            fail(f"Race HUD did not appear after clicking Start (page errors: {page_errors[:2]}).")
        try:
            page.wait_for_function(
                """() => {
                    const rows = Array.from(document.querySelectorAll('.drift-board .drift-row'));
                    return rows.length >= 2 && rows.some(r => /AI/.test(r.textContent));
                }""",
                polling=250,
                timeout=45000,
            )
        except Exception:
            debug = page.evaluate("""() => ({
                rows: Array.from(document.querySelectorAll('.drift-board .drift-row')).map(r => r.textContent),
                hudText: (document.querySelector('.drift-hud') || {}).innerText ? document.querySelector('.drift-hud').innerText.slice(0, 400) : '',
            })""")
            fail(f"Race started but no AI opponents appeared in the standings: {debug}")
        board = page.evaluate("""() => ({
            rows: Array.from(document.querySelectorAll('.drift-board .drift-row')).map(r => r.textContent.replace(/\\s+/g, ' ').trim()),
            soloHint: !!Array.from(document.querySelectorAll('.drift-kicker')).some(el => /WASD/.test(el.textContent)),
            loading: !!document.querySelector('.drift-loading'),
        })""")
        ai_rows = [r for r in board["rows"] if "AI" in r]
        if len(ai_rows) < 2:
            fail(f"Expected at least 2 AI opponents, got rows: {board['rows']}")
        if not board["soloHint"]:
            fail("Solo keyboard controls hint (WASD) is missing from the race HUD.")
        if page_errors:
            fail(f"Page errors during flow: {page_errors[:3]}")
        result = {
            "code": room_code,
            "startButton": start_text,
            "aiOpponents": len(ai_rows),
            "carsOnGrid": len(board["rows"]),
            "soloKeyboardHud": board["soloHint"],
            "loadingCurtain": board["loading"],
        }
        print("DRIFT_LOBBY_SMOKE_OK", json.dumps(result), flush=True)
    finally:
        browser.close()
