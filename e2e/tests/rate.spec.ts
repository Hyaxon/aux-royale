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
  await expect(riley.page.getByText(/3 songs/)).toBeVisible();
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();

  // Ratings per song, in player order: Sam, Riley, Jordan, Alex. It's Sam's playlist, so Sam's
  // ratings show but never score or move the average.
  const plan = [
    [1, 7, 7, 7], // the others agree: Bullseye and Cluster for all three
    [5, 2, 8, 9], // Riley's Hot Take
    [5, 9, 6, 5], // Riley's Hot Take again; Jordan & Alex In Sync three songs running
  ];
  for (const [song, scores] of plan.entries()) {
    for (const p of players) {
      await expect(p.page.getByText(`Song ${song + 1} of 3`, { exact: true })).toBeVisible();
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
    await expect(sam.page.locator('.reveal-list li.me')).toContainText('not scored');
    if (song === 1) await expect(sam.page.locator('.award-chip')).toContainText(['Hot Take']);
    await sam.page.getByRole('button', { name: 'Next song' }).click();
  }

  // Worked out by hand: closeness points (10 − 2 × distance from the average) plus awards.
  const expected = [
    ['Jordan', '29.4'],
    ['Alex', '25.4'],
    ['Riley', '22.6'],
    ['You', '0'],
  ];
  expect(await standings(sam.page)).toEqual(expected);
  expect(await standings(riley.page)).toEqual([
    ['Jordan', '29.4'],
    ['Alex', '25.4'],
    ['You', '22.6'],
    ['Sam', '0'],
  ]);
  await expect(jordan.page.getByRole('heading', { name: 'Awards' })).toBeVisible();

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
