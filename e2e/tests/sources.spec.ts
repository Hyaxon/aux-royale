import { expect, test } from '@playwright/test';
import { FIXTURE_ALBUM, FIXTURE_YOUTUBE, gather, newPlayer } from './helpers';

test('albums and YouTube playlists load, and a playlist that is too short is turned away', async ({
  browser,
}) => {
  const sam = await newPlayer(browser, 'Sam');
  const riley = await newPlayer(browser, 'Riley');
  await gather(sam, [riley]);

  // Ten songs: more than the YouTube playlist can supply (8 match Spotify).
  await sam.page.getByLabel('Number of songs').fill('10');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await expect(riley.page.locator('.game-details')).toContainText('Songs10');
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  const link = sam.page.getByLabel('Playlist or album link');
  await link.fill(FIXTURE_YOUTUBE);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(
    sam.page.getByText(/Only 8 songs from that YouTube playlist could be found on Spotify/),
  ).toBeVisible();

  // The album has 6 songs, also too few.
  await link.fill(FIXTURE_ALBUM);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(sam.page.getByText(/This album has 6 songs, but the game needs 10/)).toBeVisible();

  // Back to the lobby for a shorter game, then the YouTube playlist works.
  await sam.page.getByRole('button', { name: 'End game' }).click();
  await sam.page.getByLabel('Number of songs').fill('3');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist or album link').fill(FIXTURE_YOUTUBE);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();
  for (const p of [sam, riley]) {
    await expect(p.page.getByText('Song 1 of 3', { exact: true })).toBeVisible();
  }

  // It was remembered, with its author: next game it's one tap, no link needed.
  await sam.page.getByRole('button', { name: 'End game' }).click();
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  const recent = sam.page.getByRole('list', { name: 'Recent playlists' });
  await expect(recent.getByText('by Aux Royale tests · YouTube Music')).toBeVisible();
  await recent.getByRole('button', { name: /Fixture Tube Mix/ }).click();
  await expect(sam.page.getByText('Song 1 of 3', { exact: true })).toBeVisible();
  // Only the player who brought it remembers it.
  expect(await riley.page.evaluate(() => localStorage.getItem('aux:playlists'))).toBeNull();
});
