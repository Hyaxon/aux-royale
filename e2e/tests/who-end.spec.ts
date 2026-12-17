import { expect, test } from '@playwright/test';
import { gather, newPlayer, standings, type Player } from './helpers';

test('Who Picked It? can save every reveal for the end', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const carol = await newPlayer(browser, 'Carol');
  const players = [alice, bob, carol];
  await gather(alice, [bob, carol]);

  await alice.page.getByRole('radio', { name: 'Who Picked It?' }).click();
  await alice.page.getByLabel('Number of songs per player').fill('1');
  await alice.page.getByLabel('Number of songs per player').press('Enter');
  await alice.page.getByRole('radio', { name: 'At the end' }).click();
  await expect(alice.page.getByText(/stay secret until the very end/)).toBeVisible();
  await expect(bob.page.getByText(/reveals saved for the end/)).toBeVisible();
  await alice.page.getByRole('button', { name: 'Start game' }).click();

  const picks = new Map<string, Player>([
    ['Morning Commute', alice],
    ['Window Seat', bob],
    ['Night Bus', carol],
  ]);
  for (const [title, p] of picks) {
    await p.page.getByLabel('Search for a song').fill(title);
    await p.page
      .locator('.track-row', { hasText: title })
      .first()
      .getByRole('button', { name: 'Add' })
      .click();
    await expect(p.page.getByRole('button', { name: `Remove ${title}` })).toBeVisible();
    await p.page.getByRole('button', { name: 'Lock in' }).click();
  }

  // Everyone guesses right on every song, except the picker, who bluffs.
  for (let round = 0; round < 3; round++) {
    await expect(alice.page.getByText(`Song ${round + 1} of 3`, { exact: true })).toBeVisible();
    const title = (await alice.page.locator('.track-title').first().innerText()).trim();
    const picker = picks.get(title)!;
    for (const p of players) {
      const guess = p === picker ? players.find((o) => o !== p)! : picker;
      const grid = p.page.getByRole('radiogroup', { name: 'Who picked this song' });
      await grid.getByRole('radio', { name: guess.name, exact: true }).click();
    }
    // No reveal and no scores during the game: straight on to the next song.
    await expect(alice.page.locator('.picker-name')).toHaveCount(0);
    await expect(alice.page.locator('.scoreboard')).toContainText('–');
    await alice.page.getByRole('button', { name: 'Next song' }).click();
  }

  // Everything comes out at the end: two correct guesses each, nobody fooled.
  await expect(alice.page.getByRole('heading', { name: 'Song by song' })).toBeVisible();
  expect(Object.fromEntries(await standings(alice.page))).toEqual({
    You: '2',
    Bob: '2',
    Carol: '2',
  });
  await expect(alice.page.locator('.song-by-song')).toHaveCount(3);

  for (const p of players) await p.close();
});
