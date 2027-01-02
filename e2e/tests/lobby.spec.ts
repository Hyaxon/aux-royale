import { expect, test } from '@playwright/test';
import { FIXTURE_PLAYLIST, newPlayer, pickGame } from './helpers';

test('the host picks games from home, the lobby and the results', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const host = alice.page;

  // Hosting a game from home opens a lobby already set to that game.
  await host.goto('/');
  await host.getByRole('button', { name: 'Battle of the Bangers' }).click();
  await expect(host.getByRole('button', { name: /Change game/ })).toContainText(
    'Battle of the Bangers',
  );
  const start = host.getByRole('button', { name: 'Start game' });
  await expect(start).toBeDisabled();
  await expect(host.getByText('Battle of the Bangers needs at least 2 players.')).toBeVisible();

  // The link they share previews as an invite, for apps that read the HTML without running it.
  const code = new URL(host.url()).pathname.slice(1);
  const invite = await (await host.request.get(`/${code}`)).text();
  expect(invite).toContain(`content="Join my Aux Royale lobby: ${code}"`);
  expect(invite).toContain('/link-preview-invite.png"');

  // Guests see the chosen game, and follow along when it changes.
  await bob.page.goto(new URL(host.url()).pathname);
  await expect(bob.page.getByRole('heading', { name: 'Battle of the Bangers' })).toBeVisible();
  await expect(start).toBeEnabled();
  await pickGame(host, 'Rate the Playlist');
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
  await pickGame(host, 'Who Picked It?');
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

test('nobody gets in without a name, and it can be changed in the lobby', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // Hosting and joining both need the name on the home page.
  await page.goto('/');
  const name = page.getByLabel('Your name');
  await page.getByRole('button', { name: 'Who Picked It?' }).click();
  await expect(page.getByText(/^Pick a name/)).toBeVisible();
  await expect(name).toBeFocused();
  await page.getByLabel('Lobby code').fill('ABCDE');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText(/^Pick a name/)).toBeVisible();
  await name.fill('Alice');
  await page.getByRole('button', { name: 'Who Picked It?' }).click();
  await expect(page.getByRole('button', { name: /Change game/ })).toContainText('Who Picked It?');

  // "Your name and look" and "More options" start open, and stay closed once closed.
  await name.fill('Carol');
  await name.press('Enter');
  await expect(page.locator('.players')).toContainText('Carol');
  await page.getByText('Your name and look').click();
  await expect(name).toBeHidden();
  const clips = page.getByRole('radiogroup', { name: 'Clip length' });
  await expect(clips).toBeVisible();
  await page.getByText('More options').click();
  await expect(clips).toBeHidden();
  await page.reload();
  await expect(page.locator('.players')).toContainText('Carol');
  await expect(name).toBeHidden();

  await expect(clips).toBeHidden();

  // Someone new opening the invite link is asked first.
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(page.url());
  await guest.getByRole('button', { name: 'Continue' }).click();
  await expect(guest.getByText(/^Pick a name/)).toBeVisible();
  await guest.getByLabel('Your name').fill('Bob');
  await guest.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.players')).toContainText('Bob');

  // Leaving gives up the seat and goes home.
  await guest.getByRole('button', { name: 'Leave lobby' }).click();
  await expect(guest.getByRole('heading', { name: 'Host a game' })).toBeVisible();
  await expect(page.locator('.players')).not.toContainText('Bob');

  await guest.context().close();
  await context.close();
});
