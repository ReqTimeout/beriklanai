#!/usr/bin/env python3
"""Safe headless screenshot — no VS Code coupling."""
import asyncio
import sys
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3001/admin/dashboard"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/screenshot.png"
WIDTH = int(sys.argv[3]) if len(sys.argv) > 3 else 1600
HEIGHT = int(sys.argv[4]) if len(sys.argv) > 4 else 2200
COOKIE_NAME = "admin_token"
COOKIE_VAL = "eyJyb2xlIjoiYWRtaW4iLCJpYXQiOjE3ODE4NTUxODAsImV4cCI6MTc4MTg5ODM4MH0.ed8b06d5b240f19d285f481a6a2327b222faadb486a6027d90e048f5febacd21"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        )
        ctx = await browser.new_context(
            viewport={"width": WIDTH, "height": HEIGHT},
            user_agent="Mozilla/5.0 SafeScreenshot/1.0",
        )
        # Inject admin cookie before navigation
        await ctx.add_cookies([{
            "name": COOKIE_NAME,
            "value": COOKIE_VAL,
            "domain": "127.0.0.1",
            "path": "/",
        }])
        page = await ctx.new_page()
        try:
            await page.goto(URL, wait_until="networkidle", timeout=20000)
        except Exception as e:
            print(f"⚠ networkidle timeout: {e}", file=sys.stderr)
            await page.wait_for_timeout(3000)
        # Wait for charts to settle
        await page.wait_for_timeout(1500)
        # Full page screenshot
        await page.screenshot(path=OUT, full_page=True)
        size = len(open(OUT, "rb").read())
        print(f"✅ Saved {OUT} ({size:,} bytes, {WIDTH}x{HHEIGHT if False else HEIGHT})")
        await browser.close()

asyncio.run(main())
