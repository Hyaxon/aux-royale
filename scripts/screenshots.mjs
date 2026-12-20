#!/usr/bin/env node
// Regenerates the README screenshots in docs/screenshots/desktop and docs/screenshots/mobile.
// Needs the dev stack running (`npm run dev`) with Spotify keys in apps/worker/.dev.vars, and a
// local Chrome install.
// Usage: npm run screenshots [-- --base http://localhost:5173]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.argv.includes('--base')
  ? process.argv[process.argv.indexOf('--base') + 1]
  : 'http://localhost:5173';
const outDir = new URL('../docs/screenshots/', import.meta.url);
const SIZES = { desktop: 1280, mobile: 400 };
for (const size of Object.keys(SIZES)) mkdirSync(new URL(`${size}/`, outDir), { recursive: true });
const out = (size, name) => new URL(`${size}/${name}.png`, outDir).pathname;

const CHROME_PATHS = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};

const SITE = 'aux.hyaxon.dev';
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
const context = await browser.newContext({
  viewport: { width: SIZES.mobile, height: 820 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
});
await context.addInitScript(() => localStorage.setItem('aux:name', 'Sam'));
const page = await context.newPage();

/** Show the address players would really see, not this machine's. */
const useRealAddress = (p) =>
  p.evaluate((site) => {
    const { document, location, NodeFilter } = globalThis;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.includes(location.host)) node.data = node.data.replaceAll(location.host, site);
    }
  }, SITE);

/** Capture what's on screen at both sizes, each tall enough to show the whole page. */
async function shoot(name, sizes = Object.keys(SIZES)) {
  await page.mouse.move(0, 0);
  await useRealAddress(page);
  // Covers still loading would show up as gaps.
  await page.waitForFunction(() => [...globalThis.document.images].every((i) => i.complete));
  for (const size of sizes) {
    const width = SIZES[size];
    await page.setViewportSize({ width, height: 600 });
    const height = await page.evaluate(() => globalThis.document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height });
    // Chrome repeats the old picture across the new size if it's captured before redrawing.
    await page.evaluate(
      () =>
        new Promise((done) => {
          const { requestAnimationFrame: frame } = globalThis;
          frame(() => frame(() => frame(done)));
        }),
    );
    await page.screenshot({ path: out(size, name) });
    console.log(`wrote docs/screenshots/${size}/${name}.png`);
  }
}

/** Wait until the song is actually playing. */
const countInOver = () =>
  page.waitForFunction(() => {
    const bar = globalThis.document.querySelector('.progress div');
    return bar && parseFloat(bar.style.width) > 8;
  });

/** The host goes back to the lobby and sets it to another game. */
async function switchGame(name) {
  await page.getByRole('button', { name: 'Back to lobby' }).click();
  await page.getByRole('button', { name: /Change game/ }).click();
  await page.getByRole('button', { name }).click();
  // Games share some setting names, so wait for the new game's settings before touching them.
  await page
    .getByRole('button', { name: /Change game/ })
    .filter({ hasText: name })
    .waitFor();
}

const searchFirst = async (q) => {
  const res = await fetch(`${base}/api/spotify/search?q=${encodeURIComponent(q)}`);
  return (await res.json()).tracks[0];
};

await page.goto(base);

// 1. Lobby with a few players, one of them away, and the host's game settings
await page.getByRole('button', { name: 'Rate the Playlist' }).click();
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
await shoot('lobby');

// 2. A short Rate the Playlist game: a song playing, then the results.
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
  if (i === 0) {
    await countInOver();
    await shoot('rating');
  }
  await page.getByRole('button', { name: 'Skip to reveal' }).click();
  await page.getByRole('heading', { name: 'Ratings' }).waitFor();
  await page.getByRole('button', { name: 'Next song' }).click();
}
await page.getByRole('heading', { name: 'Final standings' }).waitFor();
await shoot('results');

// 3. Who Picked It? results: everyone picks two songs, a random number of each get played.
await switchGame('Who Picked It?');
await page.getByRole('button', { name: 'Fewer songs per player' }).click(); // 3 -> 2
await page.getByLabel('Seed').fill('readme');
await page.getByLabel('Seed').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
const search = page.getByLabel('Search for a song');
for (const q of ['bohemian rhapsody', 'dancing queen']) {
  await search.fill(q);
  const first = page.locator('.track-list.results li').first();
  const title = await first.locator('.track-title').innerText(); // the row goes once it's added
  await first.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('button', { name: `Remove ${title}` }).waitFor();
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
// Alex has been away long enough to lose their seat, so that's everyone: the game starts.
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
await shoot('who-results');

// 4. Battle of the Bangers: one song each, then the first match.
await switchGame('Battle of the Bangers');
await page.getByLabel('Number of songs per player').fill('1');
await page.getByLabel('Number of songs per player').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
await search.fill('dancing queen');
await page.locator('.track-list.results li').first().getByRole('button', { name: 'Add' }).click();
await page.getByRole('button', { name: /^Remove / }).waitFor();
for (const [i, q] of ['mr brightside', 'africa toto'].entries()) {
  bots[i].send({ t: 'addPick', url: `spotify:track:${(await searchFirst(q)).id}` });
}
await page.getByText('1 / 1').nth(2).waitFor();
for (const b of bots.slice(0, 2)) b.send({ t: 'lockIn', locked: true });
await page.getByRole('button', { name: 'Lock in' }).click();
const ballot = page.getByRole('radiogroup', { name: 'Which song advances' });
await ballot.waitFor({ timeout: 20_000 });
await countInOver();
await ballot.getByRole('radio').first().click();
await shoot('bracket');

// 5. Know Your Friends: ranking the third song, then the reveal. One playlist, so only the host
// has to bring one, and whoever judges first, everyone has an order.
await page.getByRole('button', { name: 'End game' }).click();
await page.getByRole('button', { name: /Change game/ }).click();
await page.getByRole('button', { name: 'Know Your Friends' }).click();
await page.getByRole('radio', { name: 'Pick a player' }).click();
await page.getByLabel('Player whose playlist to use').selectOption({ label: 'Sam' });
await page.getByLabel('Seed').fill('readme');
await page.getByLabel('Seed').press('Enter');
await page.getByRole('button', { name: 'Start game' }).click();
await page.getByLabel('Playlist or album link').fill(PLAYLIST);
await page.getByRole('button', { name: 'Use this playlist' }).click();
// Spots for each song in turn: Sam, Riley, Jordan.
const spots = [
  [3, 3, 2],
  [1, 2, 3],
  [2, 1, 1],
  [5, 4, 5],
  [4, 5, 4],
];
for (const [song, [mine, ...others]] of spots.entries()) {
  await page.getByText(`Song ${song + 1} of 5`, { exact: true }).waitFor({ timeout: 20_000 });
  await page.getByRole('radio', { name: String(mine), exact: true }).click();
  for (const [b, spot] of others.entries()) {
    bots[b].send({ t: 'placeSong', round: 0, song, spot: spot - 1 });
  }
  if (song === 2) {
    await countInOver();
    await shoot('friends-ranking', ['mobile']);
  }
  await page.getByRole('button', { name: song < 4 ? 'Skip song' : 'Skip to reveal' }).click();
}
await page.locator('.rank-table').waitFor();
await shoot('friends');

// 6. Home, with the playlist from the first game remembered.
await page.goto(base);
await page.getByRole('heading', { name: 'Host a game' }).waitFor();
await page.waitForLoadState('networkidle');
await shoot('home');

// 7. TV mode, in its own lobby since it turns players' screens into controllers.
await page.getByRole('button', { name: 'Rate the Playlist' }).click();
await page.waitForURL(/\/[A-Z0-9]{5}$/);
const tvCode = new URL(page.url()).pathname.slice(1);
await page.getByText('(you)').waitFor();
const tvBots = [];
for (const name of ['Riley', 'Jordan', 'Alex']) tvBots.push(await joinBot(tvCode, name));
const tvContext = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
});
const tv = await tvContext.newPage();
await tv.goto(base + (await page.getByRole('link', { name: 'TV mode' }).getAttribute('href')));
await tv.getByRole('button', { name: 'Start TV mode' }).click();
await tv.getByText('Waiting for the host to start').waitFor();
await page.getByRole('button', { name: 'Start game' }).click();
await page.getByLabel('Playlist or album link').fill(PLAYLIST);
await page.getByRole('button', { name: 'Use this playlist' }).click();
const tvRatings = [
  [5, 9, 7, 8],
  [8, 2, 9, 7],
];
for (const [i, [mine, ...others]] of tvRatings.entries()) {
  await tv.getByText(`Song ${i + 1} of`).waitFor({ timeout: 20_000 });
  await page.getByRole('radio', { name: String(mine), exact: true }).click();
  for (const [b, score] of others.entries()) tvBots[b].send({ t: 'rate', index: i, score });
  await tv.locator('.tv-voted').nth(3).waitFor(); // all four are in
  if (i === 0) {
    await page.setViewportSize({ width: SIZES.mobile, height: 480 });
    await page.screenshot({ path: out('mobile', 'controller') });
    console.log('wrote docs/screenshots/mobile/controller.png');
  }
  await page.getByRole('button', { name: 'Skip to reveal' }).click();
  await tv.locator('.number-line').waitFor();
  if (i === 0) await page.getByRole('button', { name: 'Next song' }).click();
}
await useRealAddress(tv);
await tv.waitForFunction(() => [...globalThis.document.images].every((i) => i.complete));
await tv.screenshot({ path: out('desktop', 'tv'), animations: 'disabled' });
console.log('wrote docs/screenshots/desktop/tv.png');

for (const b of [...bots, ...tvBots]) b.close();
await browser.close();
