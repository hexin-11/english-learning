"use strict";

// Package the same transparent mascot as the floating button into app icons.
// Keep the opaque background separate from the drawing used inside the site.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
const logo = fs.readFileSync(path.join(root, "assets/xiaohe-handdrawn-smile.png")).toString("base64");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
    await page.setContent(`<style>
      body { margin: 0 }
      main { display: grid; place-items: center; background: ${manifest.background_color} }
      img { display: block; width: 100%; }
      .maskable img { width: 96% }
    </style><main><img src="data:image/png;base64,${logo}" alt=""></main>`);
    await page.locator("img").evaluate(img => img.decode());
    const tile = page.locator("main");
    for (const icon of [...manifest.icons, { src: "assets/pwa/apple-touch-icon.png", sizes: "180x180" }]) {
      const size = parseInt(icon.sizes, 10);
      await tile.evaluate((node, { size, purpose }) => {
        node.style.width = node.style.height = size + "px";
        node.className = purpose || "";
      }, { size, purpose: icon.purpose });
      await tile.screenshot({ path: path.join(root, icon.src.split("?")[0]) });
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
