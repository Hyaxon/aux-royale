import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { FIXTURE_PLAYLIST, gather, newPlayer, pickGame, standings, type Player } from './helpers';

/** Put the song that's playing in a spot, 1 being the favorite. */
async function place(p: Player, spot: number) {
  const pad = p.page.getByRole('radiogroup', { name: /^Spot for / });
  const button = pad.getByRole('radio', { name: String(spot), exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-checked', 'true');
}

async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([]);
}

test('three players complete a game of Know Your Friends, with a TV', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const carol = await newPlayer(browser, 'Carol');
  const players = [alice, bob, carol];
  await gather(alice, [bob, carol]);
  await pickGame(alice.page, 'Know Your Friends');
  await expect(bob.page.locator('.game-details')).toContainText('Each judge’s playlist');
  await audit(alice.page);

  // Only Alice brings a playlist, so she's the only judge; the others still predict.
  await alice.page.getByRole('button', { name: 'Start game' }).click();
  await expect(bob.page.getByLabel('Playlist or album link')).toBeVisible();
  await alice.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await alice.page.getByRole('button', { name: 'Use this playlist' }).click();
  await alice.page.getByRole('button', { name: 'Start without the rest' }).click();

  await expect(alice.page.getByRole('heading', { name: 'You’re the judge' })).toBeVisible();
  await expect(bob.page.getByRole('heading', { name: 'Alice is the judge' })).toBeVisible();

  // The spot each player gives songs one to five. Bob matches Alice; Carol never places the last.
  const plan = [
    [5, 5, 1],
    [4, 4, 2],
    [3, 3, 3],
    [2, 2, 4],
    [1, 1, null],
  ];
  for (const [song, spots] of plan.entries()) {
    for (const [i, p] of players.entries()) {
      await expect(p.page.getByText(`Song ${song + 1} of 5`, { exact: true })).toBeVisible();
      const spot = spots[i];
      if (spot) await place(p, spot);
    }
    if (song === 1) {
      // Moving an earlier song: into the taken spot and back again.
      const list = bob.page.getByRole('list', { name: /Your order/ });
      const first = await list.locator('li').nth(4).locator('.track-title').innerText();
      await list.locator('li').nth(4).getByRole('button').click();
      await place(bob, 4);
      await expect(list.locator('li').nth(3)).toContainText(first);
      await place(bob, 5);
      await expect(list.locator('li').nth(4)).toContainText(first);
      // Tapping it again goes back to the song that's playing.
      await list.getByRole('button', { name: /Done/ }).click();
      await expect(list.getByRole('button', { name: /Playing/ })).toBeVisible();
      await expect(alice.page.locator('.scoreboard li.is-done')).toHaveCount(3);
      await audit(bob.page);
    }
    await expect(carol.page.getByText('Alice’s order')).toHaveCount(0);
    await alice.page
      .getByRole('button', { name: song < 4 ? 'Skip song' : 'Skip to reveal' })
      .click();
  }

  // Everything at once: Alice's order, and the spot everyone predicted for each song.
  await expect(alice.page.getByRole('heading', { name: 'Your order' })).toBeVisible();
  await expect(carol.page.getByRole('heading', { name: 'Alice’s order' })).toBeVisible();
  await expect(carol.page.getByText('Closest: Bob', { exact: true })).toBeVisible();
  await expect(bob.page.locator('.rank-table tbody td.exact')).toHaveCount(6); // Bob's 5, Carol's 3rd
  await audit(carol.page);
  await alice.page.getByRole('button', { name: 'See the results' }).click();

  // Carol had the order exactly backwards: 12 spots off, which stops at zero.
  expect(await standings(alice.page)).toEqual([
    ['Bob', '10'],
    ['You', '0'],
    ['Carol', '0'],
  ]);
  await expect(carol.page.getByText('Bob came closest, 10 points')).toBeVisible();
  await audit(alice.page);

  // Again with a TV and one playlist: phones keep only the controls.
  await alice.page.getByRole('button', { name: 'Back to lobby' }).click();
  await alice.page.getByRole('radio', { name: 'Pick a player' }).click();
  await expect(alice.page.getByText('Choose whose playlist to play first.')).toBeVisible();
  await alice.page.getByLabel('Player whose playlist to use').selectOption({ label: 'Bob' });
  const tvContext = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const tv = await tvContext.newPage();
  const link = await alice.page.getByRole('link', { name: 'TV mode' }).getAttribute('href');
  await tv.goto(link!);
  await tv.getByRole('button', { name: 'Start TV mode' }).click();
  await expect(tv.getByText('Bob’s playlist')).toBeVisible();
  await alice.page.getByRole('button', { name: 'Start game' }).click();
  // Three rounds need 15 songs, and this one has 8.
  await bob.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await bob.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(bob.page.getByText(/has 8 songs, but the game needs 15/)).toBeVisible();
  await alice.page.getByRole('button', { name: 'End game' }).click();
  await alice.page.getByRole('radio', { name: 'The judge' }).click();
  await alice.page.getByRole('button', { name: 'Start game' }).click();
  await bob.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await bob.page.getByRole('button', { name: 'Use this playlist' }).click();
  await alice.page.getByRole('button', { name: 'Start without the rest' }).click();

  await expect(tv.getByRole('heading', { name: 'How will Bob rank them?' })).toBeVisible();
  await expect(alice.page.locator('.now-playing, .player')).toHaveCount(0);
  await place(bob, 1);
  await place(alice, 1);
  const row = (name: string) => tv.locator('.tv-scoreboard li').filter({ hasText: name });
  await expect(row('Alice').getByLabel('Voted')).toBeVisible();
  await expect(row('Carol').getByLabel('Voted')).toHaveCount(0);
  await audit(tv);
  for (let i = 0; i < 5; i++) {
    await expect(tv.getByText(`Song ${i + 1} of 5`)).toBeVisible();
    await alice.page.getByRole('button', { name: i < 4 ? 'Skip song' : 'Skip to reveal' }).click();
  }
  await expect(tv.getByRole('heading', { name: 'Bob’s order' })).toBeVisible();
  await expect(row('Alice').locator('.tv-gain')).toHaveText('+10');
  await expect(alice.page.getByText('Bob’s order is up on the TV.')).toBeVisible();
  await audit(tv);

  await tvContext.close();
  for (const p of players) await p.close();
});
