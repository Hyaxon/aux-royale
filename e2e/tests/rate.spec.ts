import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, gather, newPlayer, standings, type Player } from './helpers';

test('three players complete a game of Rate the Playlist', async ({ browser }) => {
  const sam = await newPlayer(browser, 'Sam');
  const riley = await newPlayer(browser, 'Riley');
  const jordan = await newPlayer(browser, 'Jordan');
  const players = [sam, riley, jordan];
  await gather(sam, [riley, jordan]);

  // Host: three songs from the host's playlist, Consensus scoring with awards (the defaults).
  await sam.page.getByLabel('Number of songs').fill('3');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await expect(riley.page.getByText(/3 songs/)).toBeVisible();
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist link').fill(FIXTURE_PLAYLIST);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();

  // Ratings per song, in player order: Sam, Riley, Jordan.
  const plan = [
    [7, 7, 7], // everyone agrees: Bullseye and Cluster for all
    [2, 8, 9], // Sam's Hot Take
    [9, 6, 5], // Hot Take again; Riley & Jordan In Sync three songs running
  ];
  for (const [song, scores] of plan.entries()) {
    for (const p of players) {
      await expect(p.page.getByText(`Song ${song + 1} of 3`, { exact: true })).toBeVisible();
    }
    for (const [i, p] of players.entries()) {
      await rate(p, scores[i]!);
    }
    // Everyone has rated, so the reveal comes straight away.
    for (const p of players) {
      await expect(p.page.getByRole('heading', { name: 'Ratings' })).toBeVisible();
    }
    if (song === 1) await expect(sam.page.locator('.award-chip')).toContainText(['Hot Take']);
    await sam.page.getByRole('button', { name: 'Next song' }).click();
  }

  // Worked out by hand: closeness points (10 − 2 × distance from the average) plus awards.
  const expected = [
    ['Riley', '29.4'],
    ['Jordan', '25.4'],
    ['You', '22.6'],
  ];
  expect(await standings(sam.page)).toEqual(expected);
  expect(await standings(riley.page)).toEqual([
    ['You', '29.4'],
    ['Jordan', '25.4'],
    ['Sam', '22.6'],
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
