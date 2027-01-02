#!/usr/bin/env node
// Redraws the pictures shown when a link is shared, 1200x630, in apps/web/public:
// link-preview.png for the site and link-preview-invite.png for lobby invites.
// Needs a local Chrome install. Usage: node scripts/link-preview.mjs
import { chromium } from 'playwright-core';

const CHROME_PATHS = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};
const outDir = new URL('../apps/web/public/', import.meta.url);

// Colors match apps/web/src/index.css. Text is large: most apps show this a few hundred pixels wide.
const ratings = Array.from({ length: 10 }, (_, i) => i + 1)
  .map((n) => `<b class="${n === 8 ? 'on' : ''}">${n}</b>`)
  .join('');
const style = `<!doctype html><style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 1200px; height: 630px; padding: 80px; background: #121212; color: #fff;
    font-family: Inter, system-ui, sans-serif;
    display: flex; flex-direction: column; justify-content: center;
  }
  h1 { font-size: 148px; font-weight: 800; letter-spacing: -0.03em; line-height: 1; }
  p { margin-top: 28px; font-size: 48px; color: #a7a7a7; }
  .brand { margin: 0 0 28px; color: #1fc85a; font-weight: 700; }
  .join {
    margin-top: 64px; align-self: flex-start; padding: 24px 72px; border-radius: 10px;
    background: #1fc85a; color: #000; font-size: 52px; font-weight: 700;
  }
  .ratings { margin-top: 84px; display: grid; grid-template-columns: repeat(10, 1fr); gap: 14px; }
  b {
    height: 92px; border-radius: 10px; background: #242424; font-size: 42px; font-weight: 700;
    display: flex; align-items: center; justify-content: center;
  }
  .on { background: #1fc85a; color: #000; }
</style>`;
const pictures = {
  'link-preview': `<h1>Aux Royale</h1><p>Pass the aux. Let the group decide.</p>
    <div class="ratings">${ratings}</div>`,
  'link-preview-invite': `<p class="brand">Aux Royale</p><h1>You’re invited</h1>
    <p>Pick a name and hop in the lobby.</p><div class="join">Join the lobby</div>`,
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? CHROME_PATHS[process.platform],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [name, body] of Object.entries(pictures)) {
  await page.setContent(style + body);
  await page.screenshot({ path: new URL(`${name}.png`, outDir).pathname });
  console.log(`wrote apps/web/public/${name}.png`);
}
await browser.close();
