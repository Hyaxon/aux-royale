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
      const msg = JSON.parse(e.data);
      if (msg.t === 'welcome') {
        bot.id = msg.playerId;
        resolve(bot);
      }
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

const searchFirst = async (q) => {
  const res = await fetch(`${base}/api/spotify/search?q=${encodeURIComponent(q)}`);
  return (await res.json()).tracks[0];
};

await page.goto(base);
await page.getByRole('button', { name: /start a lobby/i }).waitFor();

// 1. Lobby with a few players, one of them away, and the host's game settings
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
await page.getByText('More options').click();
await page.getByRole('radio', { name: '15s' }).click();
await page.getByText('More options').click();
await page.mouse.move(0, 0);
// Tall enough for the whole lobby, so the start bar sits at its end instead of over the settings.
await page.setViewportSize({ width: 400, height: 1400 });
await page.locator('main').screenshot({ path: out('lobby.png') });
await page.setViewportSize({ width: 400, height: 820 });
console.log('wrote docs/screenshots/lobby.png');

// 2. Results of a short Rate the Playlist game. (The playing screen holds Spotify's cross-origin player, which
// headless Chrome renders clipped at 2x, so results make the better picture.)
await page.getByText('More options').click();
await page.getByLabel('Seed').fill('readme');
await page.getByLabel('Seed').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
await page.getByLabel('Playlist or album link').fill(PLAYLIST);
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

// 3. Who Picked It? results: everyone picks two songs, a random number of each get played.
await page.getByRole('button', { name: 'Back to lobby' }).click();
await page.getByRole('radio', { name: 'Who Picked It?' }).click();
await page.getByRole('button', { name: 'Fewer songs per player' }).click(); // 3 -> 2
await page.getByText('More options').click();
await page.getByLabel('Seed').fill('readme');
await page.getByLabel('Seed').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
const search = page.getByLabel('Search for a song');
for (const q of ['bohemian rhapsody', 'dancing queen']) {
  await search.fill(q);
  const first = page.locator('.track-list.results li').first();
  await first.getByRole('button', { name: 'Add' }).click();
  await page
    .getByRole('button', { name: `Remove ${await first.locator('.track-title').innerText()}` })
    .waitFor();
}
const botPicks = [
  ['mr brightside', 'hey ya outkast'],
  ['africa toto', 'take on me'],
];
for (const [i, queries] of botPicks.entries()) {
  for (const q of queries)
    bots[i].send({ t: 'addPick', url: `spotify:track:${(await searchFirst(q)).id}` });
}
await page.getByText('2 / 2').nth(2).waitFor();
for (const b of bots.slice(0, 2)) b.send({ t: 'lockIn', locked: true });
await page.getByRole('button', { name: 'Lock in' }).click();
// Alex is away and still seated, so the host starts without waiting for them.
await page.getByRole('button', { name: 'Start with what we’ve got' }).click();
const final = page.getByRole('heading', { name: 'Final standings' });
const grid = page.getByRole('radiogroup', { name: 'Who picked this song' });
for (let i = 0; ; i++) {
  await grid.or(final).waitFor({ timeout: 20_000 });
  if (await final.count()) break;
  await grid.getByRole('radio').first().click();
  const [riley, jordan] = bots;
  riley.send({ t: 'vote', index: i, guessId: jordan.id });
  jordan.send({ t: 'vote', index: i, guessId: riley.id });
  await page.getByRole('button', { name: 'Skip to reveal' }).click();
  await page.getByRole('button', { name: 'Next song' }).click();
}
await page.getByRole('heading', { name: 'Final standings' }).waitFor();
await page.mouse.move(0, 0);
await page.locator('main').screenshot({ path: out('who-results.png') });
console.log('wrote docs/screenshots/who-results.png');

for (const b of bots) b.close();
await browser.close();
