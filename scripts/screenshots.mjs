#!/usr/bin/env node
// Regenerates the README screenshots in docs/screenshots/.
// Needs the dev stack running (`npm run dev`) with Spotify keys in apps/worker/.dev.vars, and a
// local Chrome install.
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

const PLAYLIST = 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw';

/** A bot player that joins over WebSocket so the lobby looks lived-in. */
function joinBot(code, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/lobby/${code}/ws`);
    const bot = { close: () => ws.close(), send: (m) => ws.send(JSON.stringify(m)) };
    ws.onopen = () => bot.send({ t: 'hello', protocol: 1, name });
    ws.onmessage = (e) => {
      if (JSON.parse(e.data).t === 'welcome') resolve(bot);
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

// 2. Lobby with a few players, one of them away, and the host's game settings
await page.getByRole('button', { name: /start a lobby/i }).click();
await page.waitForURL(/\/[A-Z0-9]{5}$/);
const code = new URL(page.url()).pathname.slice(1);
await page.getByText('(you)').waitFor(); // host must be seated before bots join
const bots = [];
for (const name of ['Riley', 'Jordan', 'Alex']) bots.push(await joinBot(code, name));
bots[2].close(); // shows the "away" state
await page.getByText('away').waitFor();
await page.getByLabel('Number of songs').fill('3');
await page.getByLabel('Number of songs').press('Enter');
await page.getByRole('radio', { name: '15s' }).click();
await page.mouse.move(0, 0);
await page.locator('main').screenshot({ path: out('lobby.png') });
console.log('wrote docs/screenshots/lobby.png');

// 3. Results of a short game. (The playing screen holds Spotify's cross-origin player, which
// headless Chrome renders clipped at 2x, so results make the better picture.)
await page.getByLabel('Seed').fill('readme');
await page.getByLabel('Seed').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
await page.getByLabel('Playlist link').fill(PLAYLIST);
await page.getByRole('button', { name: 'Use this playlist' }).click();
const ratings = [
  [8, 6, 7],
  [9, 9, 5],
  [4, 6, 5],
];
for (const [i, [mine, riley, jordan]] of ratings.entries()) {
  await page.getByRole('radiogroup', { name: /Rating/ }).waitFor({ timeout: 20_000 });
  await page.getByRole('radio', { name: String(mine), exact: true }).click();
  bots[0].send({ t: 'rate', index: i, score: riley });
  bots[1].send({ t: 'rate', index: i, score: jordan });
  if (i !== 2) bots[1].send({ t: 'heart', index: i, on: true });
  await page.getByRole('button', { name: 'Skip to reveal' }).click();
  await page.getByRole('heading', { name: 'Ratings' }).waitFor();
  await page.getByRole('button', { name: 'Next song' }).click();
}
await page.getByRole('heading', { name: 'Final standings' }).waitFor();
await page.mouse.move(0, 0);
await page.locator('main').screenshot({ path: out('results.png') });
console.log('wrote docs/screenshots/results.png');

for (const b of bots) b.close();
await browser.close();
