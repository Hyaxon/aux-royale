#!/usr/bin/env node
// Regenerates the README screenshots in docs/screenshots/.
// Needs the dev stack running (`npm run dev`) and a local Chrome install.
// Usage: npm run screenshots [-- --base http://localhost:5173]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.argv.includes('--base')
  ? process.argv[process.argv.indexOf('--base') + 1]
  : 'http://localhost:5173';
const outDir = new URL('../docs/screenshots/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const out = (name) => new URL(name, outDir).pathname;

const CHROME_PATHS = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};

/** A bot player that joins over WebSocket so the lobby looks lived-in. */
function joinBot(code, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/lobby/${code}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', protocol: 1, name }));
    ws.onmessage = (e) => {
      if (JSON.parse(e.data).t === 'welcome') resolve(ws);
    };
    ws.onerror = reject;
  });
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? CHROME_PATHS[process.platform],
});
// Phone-sized viewport at 2x: the game is designed mobile-first.
const context = await browser.newContext({
  viewport: { width: 400, height: 820 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
});
await context.addInitScript(() => localStorage.setItem('aux:name', 'Sam'));
const page = await context.newPage();

// 1. Home
await page.goto(base);
await page.getByRole('button', { name: /start a lobby/i }).waitFor();
await page.mouse.move(0, 0);
await page.locator('main').screenshot({ path: out('home.png') });
console.log('wrote docs/screenshots/home.png');

// 2. Lobby with a few players, one of them away
await page.getByRole('button', { name: /start a lobby/i }).click();
await page.waitForURL(/\/[A-Z0-9]{5}$/);
const code = new URL(page.url()).pathname.slice(1);
await page.getByText('(you)').waitFor(); // host must be seated before bots join
const bots = [];
for (const name of ['Riley', 'Jordan', 'Alex']) bots.push(await joinBot(code, name));
bots[2].close(); // shows the "away" state
await page.getByText('away').waitFor();
await page.mouse.move(0, 0);
await page.locator('main').screenshot({ path: out('lobby.png') });
console.log('wrote docs/screenshots/lobby.png');

for (const b of bots) b.close();
await browser.close();
