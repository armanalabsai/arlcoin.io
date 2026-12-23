// Renders assets/deck/arl-pitch-deck.html to apps/web/public/arl-pitch-deck.pdf, one 1920x1080
// page per slide:
//   node scripts/build-deck.mjs <path to a playwright package> [Chromium executable] [folder for PNGs]
// Without an executable it uses the installed Chrome. With a folder it also writes one PNG per
// slide there, for a look at each slide. The two web fonts come from Google Fonts while it runs.
// It stops with an error when a font did not load or when a slide's content reaches past the
// slide's inner edge (64px from the border), so a deck that looks wrong is not written.

/* global document */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const [playwright, executablePath, pngDir] = process.argv.slice(2);
if (!playwright) {
  process.stderr.write(
    "usage: node scripts/build-deck.mjs <path to a playwright package> [Chromium executable] [folder for PNGs]\n",
  );
  process.exit(2);
}
const { chromium } = createRequire(import.meta.url)(resolve(playwright));
const FONTS = ["Inter", "Space Grotesk"];
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "assets", "deck", "arl-pitch-deck.html");
const target = join(root, "apps", "web", "public", "arl-pitch-deck.pdf");

const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(pathToFileURL(source).href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() =>
    [...document.fonts]
      .filter((font) => font.status === "loaded")
      .map((font) => font.family.replace(/["']/g, "")),
  );
  const missingFonts = FONTS.filter((name) => !loaded.includes(name));
  const slides = await page.evaluate(() =>
    [...document.querySelectorAll("section")].map((slide, i) => {
      const box = slide.getBoundingClientRect();
      let past = -Infinity;
      for (const element of slide.querySelectorAll("*")) {
        const r = element.getBoundingClientRect();
        if (r.width === 0) continue;
        past = Math.max(past, r.bottom - (box.bottom - 64), r.right - (box.right - 64));
      }
      return { slide: i + 1, past: Math.round(past) };
    }),
  );
  const spilled = slides.filter((s) => s.past > 0);
  if (slides.length === 0 || missingFonts.length > 0 || spilled.length > 0) {
    process.stderr.write(
      `not written: ${JSON.stringify({ slides: slides.length, missingFonts, spilled })}\n`,
    );
    process.exitCode = 1;
  } else {
    await page.pdf({ path: target, width: "1920px", height: "1080px", printBackground: true });
    if (pngDir) {
      mkdirSync(pngDir, { recursive: true });
      const sections = await page.$$("section");
      for (const [i, section] of sections.entries()) {
        const name = `slide-${String(i + 1).padStart(2, "0")}.png`;
        await section.screenshot({ path: join(pngDir, name) });
      }
    }
    process.stdout.write(
      `${String(slides.length)} slides, fonts ${FONTS.join(" and ")}: ${relative(process.cwd(), target)}\n`,
    );
  }
} finally {
  await browser.close();
}
