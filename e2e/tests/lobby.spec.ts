import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, newPlayer } from './helpers';

test('the host picks games from home, the lobby and the results', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const host = alice.page;

  // Hosting from a game's card opens a lobby already set to that game.
  await host.goto('/');
  await host.getByRole('button', { name: 'Host Battle of the Bangers' }).click();
  await expect(host.getByRole('radio', { name: 'Battle of the Bangers' })).toBeChecked();
  const start = host.getByRole('button', { name: 'Start game' });
  await expect(start).toBeDisabled();
  await expect(host.getByText('Battle of the Bangers needs at least 2 players.')).toBeVisible();

  // Guests see the chosen game, and follow along when it changes.
  await bob.page.goto(new URL(host.url()).pathname);
  await expect(bob.page.getByRole('heading', { name: 'Battle of the Bangers' })).toBeVisible();
  await expect(start).toBeEnabled();
  await host.getByRole('radio', { name: 'Rate the Playlist' }).click();
  await expect(bob.page.getByRole('heading', { name: 'Rate the Playlist' })).toBeVisible();

  // A one-song game, then straight on to a different one from the results.
  await host.getByLabel('Number of songs').fill('1');
  await host.getByLabel('Number of songs').press('Enter');
  await start.click();
  await host.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await host.getByRole('button', { name: 'Use this playlist' }).click();
  for (;;) {
    // However many songs the minimum allows, skip through them.
    const skip = host.getByRole('button', { name: /Skip to reveal|Next song/ });
    const results = host.getByRole('heading', { name: 'Final standings' });
    await expect(skip.or(results).first()).toBeVisible();
    if (await results.isVisible()) break;
    const label = await skip.innerText();
    await skip.click();
    await expect(host.getByRole('button', { name: label, exact: true })).toHaveCount(0);
  }
  await expect(host.getByRole('button', { name: 'Play again' })).toBeEnabled();
  await host.getByRole('radio', { name: 'Who Picked It?' }).click();
  await host.getByRole('button', { name: 'Play Who Picked It?' }).click();
  for (const p of [alice, bob]) {
    await expect(p.page.getByLabel('Search for a song')).toBeVisible();
  }

  // Back in the lobby, the host hands it over, and the new host removes them.
  await host.getByRole('button', { name: 'End game' }).click();
  await host.getByRole('button', { name: 'Manage Bob' }).click();
  await host.getByRole('button', { name: 'Make host' }).click();
  await expect(host.getByRole('button', { name: 'Manage Bob' })).toHaveCount(0);
  await bob.page.getByRole('button', { name: 'Manage Alice' }).click();
  await bob.page.getByRole('button', { name: 'Kick' }).click();
  await expect(host.getByText('The host removed you from this lobby.')).toBeVisible();

  await alice.close();
  await bob.close();
});
