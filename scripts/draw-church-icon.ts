/**
 * CHURCH-ICON: draws the participant app's icon with words in it, for a church
 * that has its own (src/lib/church-icon.ts), in the four files a phone asks for.
 * The words are set in the app's own typeface.
 *
 *   node scripts/draw-church-icon.ts bpms BPMS translate     (needs Chromium)
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const [set, top, bottom] = process.argv.slice(2);
if (set === undefined || top === undefined || bottom === undefined) throw new Error('usage: draw-church-icon.ts <set> <first row> <second row>');

const font = readFileSync(new URL('../node_modules/@fontsource-variable/golos-text/files/golos-text-latin-wght-normal.woff2', import.meta.url)).toString('base64');

/** `width` is the share of the icon each row fills; `radius` rounds the corners (phones round the others themselves). */
const FILES = [
  { file: `${set}-apple-touch-icon.png`, size: 180, width: 0.8, radius: 0 },
  { file: `${set}-192.png`, size: 192, width: 0.8, radius: 0.22 },
  { file: `${set}-512.png`, size: 512, width: 0.8, radius: 0.22 },
  // Android may cut this one to a circle: the words stay inside the middle 80 %.
  { file: `${set}-maskable-512.png`, size: 512, width: 0.64, radius: 0 },
] as const;

const browser = await chromium.launch();
try {
  for (const f of FILES) {
    const page = await browser.newPage({ viewport: { width: f.size, height: f.size } });
    await page.setContent(`<style>
      @font-face { font-family: Golos; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 400 900; }
      html, body { margin: 0; background: transparent; }
      div { width: ${String(f.size)}px; height: ${String(f.size)}px; border-radius: ${String(f.size * f.radius)}px; background: #15193a;
            display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${String(f.size * f.width * 0.1)}px; font-family: Golos; }
      span { display: block; white-space: nowrap; line-height: 0.76; font-size: 100px; }
      #top { color: #f5b83d; font-weight: 800; }
      #bottom { color: #fff; font-weight: 600; }
    </style><div><span id="top"></span><span id="bottom"></span></div>`);
    await page.evaluate(
      async ({ words, fill }) => {
        await document.fonts.load('800 100px Golos');
        for (const [id, text] of words) {
          const row = document.getElementById(id);
          if (row === null) continue;
          row.textContent = text;
          row.style.fontSize = `${String((100 * fill) / row.getBoundingClientRect().width)}px`;
        }
      },
      { words: [['top', top], ['bottom', bottom]] as const, fill: f.size * f.width },
    );
    await page.screenshot({ path: new URL(`../client/public/icons/${f.file}`, import.meta.url).pathname, omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
