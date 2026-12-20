import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, gather, newPlayer, pickGame } from './helpers';

test('TV mode follows the game big, without taking a seat', async ({ browser }) => {
  const sam = await newPlayer(browser, 'Sam');
  const riley = await newPlayer(browser, 'Riley');
  const code = await gather(sam, [riley]);

  const tvContext = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const tv = await tvContext.newPage();
  // Only the host can start it: other players have no button, and the address alone isn't enough.
  await expect(riley.page.getByRole('link', { name: 'TV mode' })).toHaveCount(0);
  await tv.goto(`/${code}/tv`);
  await tv.getByLabel(/TV code/).fill('WRONG');
  await tv.getByRole('button', { name: 'Start TV mode' }).click();
  await expect(tv.getByText(/Only the host can start TV mode/)).toBeVisible();
  const link = await sam.page.getByRole('link', { name: 'TV mode' }).getAttribute('href');
  await tv.goto('/');
  await tv.goto(link!);
  await tv.getByRole('button', { name: 'Start TV mode' }).click();
  await expect(tv.getByText('Waiting for the host to start')).toBeVisible();
  await expect(tv.getByText(code)).toBeVisible();
  // The screen isn't a player: the lobby still has two.
  await expect(sam.page.getByRole('heading', { name: /Players \(2\)/ })).toBeVisible();

  // It follows the host's choice of game.
  await expect(tv.getByText('Rate the Playlist')).toBeVisible();
  await pickGame(sam.page, 'Battle of the Bangers');
  await expect(tv.getByText('Battle of the Bangers')).toBeVisible();
  await pickGame(sam.page, 'Rate the Playlist');

  // Everyone can see how it's set up, on the TV and on their own screen.
  for (const page of [tv, riley.page]) {
    await expect(page.locator('.game-details')).toContainText('Clip length');
    await expect(page.locator('.game-details')).toContainText('Sam’s');
  }

  // A game: the TV shows the song and who has rated, then the reveal.
  await sam.page.getByLabel('Number of songs').fill('1');
  await sam.page.getByLabel('Number of songs').press('Enter');
  await sam.page.getByRole('button', { name: 'Start game' }).click();
  await sam.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await sam.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(tv.locator('.tv-song .tv-title')).toBeVisible();
  await expect(tv.getByText('Song 1 of 1')).toBeVisible();
  // Reloading the TV mid-game picks the show back up.
  await tv.reload();
  await tv.getByRole('button', { name: 'Start TV mode' }).click();
  await expect(tv.getByText('Song 1 of 1')).toBeVisible();
  await riley.page.getByRole('radio', { name: '7', exact: true }).click();
  const row = (name: string) => tv.locator('.tv-scoreboard li').filter({ hasText: name });
  await expect(row('Riley').getByLabel('Voted')).toBeVisible();
  await expect(row('Sam').getByLabel('Voted')).toHaveCount(0);

  // Players' devices are controllers: something to tap, no player. Only wide ones keep scores.
  const phone = riley.page;
  await expect(phone.getByRole('button', { name: 'Heart this song' })).toBeVisible();
  await expect(phone.locator('.now-playing, .player')).toHaveCount(0);
  await phone.setViewportSize({ width: 1280, height: 800 });
  await expect(phone.locator('.scoreboard')).toBeVisible();
  await phone.setViewportSize({ width: 390, height: 800 });
  await expect(phone.locator('.scoreboard')).toBeHidden();
  await sam.page.getByRole('button', { name: 'Skip to reveal' }).click();
  // The full reveal: the spread of ratings, not just the average.
  await expect(
    tv.getByRole('img', { name: /Ratings on a line.*Riley: 7; average 7/ }),
  ).toBeVisible();
  // Riley was the only one to rate, so matched the average exactly: ten points.
  await expect(row('Riley').locator('.tv-gain')).toHaveText(/^\+\d/);
  await expect(phone.getByText('The ratings are up on the TV.')).toBeVisible();
  await sam.page.getByRole('button', { name: 'Next song' }).click();
  await expect(tv.getByRole('heading', { name: 'Final standings' })).toBeVisible();
  await expect(tv.getByRole('heading', { name: 'The songs' })).toBeVisible();

  // Going straight on to another game from the results takes the TV along.
  await pickGame(sam.page, 'Who Picked It?');
  await sam.page.getByRole('button', { name: 'Play Who Picked It?' }).click();
  await expect(tv.getByText('0 of 2 ready')).toBeVisible();

  // Without the TV, players get the song and the scores back.
  await tvContext.close();
  await expect(phone.locator('.scoreboard')).toBeVisible();
  await sam.close();
  await riley.close();
});
