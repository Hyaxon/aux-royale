import { expect, type Browser, type Page } from '@playwright/test';

/** Fixture playlist served by the Worker when MUSIC_FIXTURES=1 (see apps/worker/src/music/fixtures.ts). */
export const FIXTURE_PLAYLIST = 'https://open.spotify.com/playlist/E2Eplaylist10000000000';
export const FIXTURE_ALBUM = 'https://open.spotify.com/album/E2Ealbum10000000000000';
/** 10 videos: 8 match fixture Spotify songs, one is junk, one is deleted. */
export const FIXTURE_YOUTUBE = 'https://music.youtube.com/playlist?list=PLe2eFixtureMix0000000001';

export interface Player {
  name: string;
  page: Page;
  close(): Promise<void>;
}

/** A separate browser profile per player, as if on different devices. */
export async function newPlayer(browser: Browser, name: string): Promise<Player> {
  const context = await browser.newContext();
  await context.addInitScript((n) => localStorage.setItem('aux:name', n), name);
  // Keep tests offline: the Spotify player embed isn't needed to play.
  await context.route(/^https:\/\/open\.spotify\.com\//, (route) => route.abort());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('close', () => expect(errors, `page errors for ${name}`).toEqual([]));
  return { name, page, close: () => context.close() };
}

/** The host switches the lobby (or the results screen) to another game. */
export async function pickGame(page: Page, name: string) {
  await page.getByRole('button', { name: /Change game/ }).click();
  await page.getByRole('list', { name: 'Other games' }).getByRole('button', { name }).click();
  await expect(page.getByRole('button', { name: /Change game/ })).toContainText(name);
}

/** Host starts a lobby (set to Rate the Playlist); everyone else joins by its URL. Returns the lobby code. */
export async function gather(host: Player, guests: Player[]): Promise<string> {
  await host.page.goto('/');
  await host.page.getByRole('button', { name: 'Rate the Playlist' }).click();
  await expect(host.page.getByText('(you)')).toBeVisible();
  const code = new URL(host.page.url()).pathname.slice(1);
  for (const g of guests) {
    await g.page.goto(`/${code}`);
    await expect(g.page.getByText('(you)')).toBeVisible();
  }
  for (const p of [host, ...guests]) {
    for (const other of [host, ...guests]) {
      if (other !== p) await expect(p.page.getByText(other.name, { exact: true })).toBeVisible();
    }
  }
  return code;
}

/** Final standings as [name, score] rows, top first. */
export async function standings(page: Page): Promise<[string, string][]> {
  await expect(page.getByRole('heading', { name: 'Final standings' })).toBeVisible();
  const rows = page.locator('.standings').first().locator('li');
  const out: [string, string][] = [];
  for (const row of await rows.all()) {
    const cells = (await row.innerText())
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    out.push([cells[1]!, cells.at(-1)!]);
  }
  return out;
}
