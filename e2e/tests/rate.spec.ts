import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, gather, newPlayer, standings, type Player } from './helpers';

test('four players complete a game of Rate the Playlist', async ({ browser }) => {
  const sam = await newPlayer(browser, 'Sam');
  const riley = await newPlayer(browser, 'Riley');
  const jordan = await newPlayer(browser, 'Jordan');
  const alex = await newPlayer(browser, 'Alex');
  const players = [sam, riley, jordan, alex];
  await gather(sam, [riley, jordan, alex]);

  // Host: three songs from the host's playlist, Consensus scoring with awards (the defaults).
  await sam.page.getByLabel('Number of songs').fill('3');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await expect(riley.page.locator('.game-details')).toContainText('Songs3');
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();

  // Ratings per song, in player order: Sam, Riley, Jordan, Alex. It's Sam's playlist, and in
  // Consensus his ratings score and count toward the average like everyone else's.
  const plan = [
    [1, 7, 7, 7], // Sam's Hot Take; the other three get Cluster
    [5, 2, 8, 9], // Riley's Hot Take
    [5, 9, 6, 5], // Riley's Hot Take again, Jordan's Bullseye; Jordan & Alex In Sync
  ];
  for (const [song, scores] of plan.entries()) {
    for (const p of players) {
      await expect(p.page.getByText(`Song ${song + 1} of 3`, { exact: true })).toBeVisible();
    }
    if (song === 0) {
      // Songs play through the game's own player (Deezer previews), with a volume control.
      await expect(sam.page.getByRole('slider', { name: 'Volume' })).toBeVisible();
      await expect(sam.page.getByText('Previews by Deezer')).toBeVisible();
    }
    for (const [i, p] of players.entries()) {
      await rate(p, scores[i]!);
    }
    // The song plays out in full even once everyone has rated; the host skips ahead.
    await expect(sam.page.locator('.scoreboard li.is-done')).toHaveCount(4);
    await expect(sam.page.getByRole('heading', { name: 'Your rating' })).toBeVisible();
    await sam.page.getByRole('button', { name: 'Skip to reveal' }).click();
    for (const p of players) {
      await expect(p.page.getByRole('heading', { name: 'Ratings' })).toBeVisible();
    }
    // The picker scores too: Sam's row shows points, never "not scored".
    await expect(sam.page.locator('.reveal-list li.me .points')).toBeVisible();
    await expect(sam.page.locator('.reveal-list li.me')).not.toContainText('not scored');
    if (song === 1) await expect(sam.page.locator('.award-chip')).toContainText(['Hot Take']);
    await sam.page.getByRole('button', { name: 'Next song' }).click();
  }

  // Worked out by hand: closeness points (10 − 2 × distance from the average) plus awards.
  // Averages 5.5, 6 and 6.25. Sam and Riley tie, so join order puts Sam first.
  const expected = [
    ['Jordan', '26.5'],
    ['Alex', '21.5'],
    ['You', '18.5'],
    ['Riley', '18.5'],
  ];
  expect(await standings(sam.page)).toEqual(expected);
  expect(await standings(riley.page)).toEqual([
    ['Jordan', '26.5'],
    ['Alex', '21.5'],
    ['Sam', '18.5'],
    ['You', '18.5'],
  ]);
  await expect(jordan.page.getByRole('heading', { name: 'Awards' })).toBeVisible();

  // The host can set the next round's seed right here; everyone else just sees this round's.
  const seed = sam.page.getByLabel('Seed for the next round');
  await seed.fill('rematch');
  await seed.press('Enter');
  await expect(seed).toHaveValue('rematch');
  await sam.page.getByRole('button', { name: 'Shuffle' }).click();
  await expect(seed).not.toHaveValue('rematch');
  await expect(seed).not.toHaveValue('');
  await expect(riley.page.getByLabel('Seed for the next round')).toHaveCount(0);
  await expect(riley.page.getByText(/^Seed: /)).toBeVisible();

  for (const p of players) await p.close();
});

async function rate(p: Player, score: number) {
  const pad = p.page.getByRole('radiogroup', { name: /Rating/ });
  await pad.getByRole('radio', { name: String(score), exact: true }).click();
  await expect(pad.getByRole('radio', { name: String(score), exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
}
