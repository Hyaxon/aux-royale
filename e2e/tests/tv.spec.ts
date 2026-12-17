import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, gather, newPlayer } from './helpers';

test('TV mode follows the game big, without taking a seat', async ({ browser }) => {
  const sam = await newPlayer(browser, 'Sam');
  const riley = await newPlayer(browser, 'Riley');
  const code = await gather(sam, [riley]);

  const tvContext = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const tv = await tvContext.newPage();
  await tv.goto(`/${code}/tv`);
  await tv.getByRole('button', { name: 'Start TV mode' }).click();
  await expect(tv.getByRole('heading', { name: 'Waiting for the host to start' })).toBeVisible();
  await expect(tv.getByText(code)).toBeVisible();
  // The screen isn't a player: the lobby still has two.
  await expect(sam.page.getByRole('heading', { name: /Players \(2\)/ })).toBeVisible();

  // A game: the TV shows the song and who has rated, then the reveal.
  await sam.page.getByLabel('Number of songs').fill('1');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(tv.locator('.tv-song .tv-title')).toBeVisible();
  await expect(tv.getByText('Song 1 of 1')).toBeVisible();
  await riley.page.getByRole('radio', { name: '7', exact: true }).click();
  await expect(tv.locator('.tv-players li.done')).toHaveText(['Riley']);
  await sam.page.getByRole('button', { name: 'Skip to reveal' }).click();
  await expect(tv.locator('.tv-reveal')).toContainText('average');
  await sam.page.getByRole('button', { name: 'Next song' }).click();
  await expect(tv.getByRole('heading', { name: 'Final standings' })).toBeVisible();

  await tvContext.close();
  await sam.close();
  await riley.close();
});
