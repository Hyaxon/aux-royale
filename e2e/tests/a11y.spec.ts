import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_PLAYLIST, gather, newPlayer } from './helpers';

/** WCAG 2.1 A/AA checks from axe-core on whatever is on screen. */
async function audit(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`,
  );
  expect(summary, `accessibility problems on ${label}`).toEqual([]);
}

test('main screens pass an automated accessibility audit', async ({ browser }) => {
  const host = await newPlayer(browser, 'Alice');
  const guest = await newPlayer(browser, 'Bob');

  await host.page.goto('/');
  await audit(host.page, 'home');

  await gather(host, [guest]);
  await audit(host.page, 'lobby (host)');
  await audit(guest.page, 'lobby (guest)');

  await host.page.getByLabel('Number of songs').fill('2');
  await host.page.getByLabel('Number of songs').press('Enter');
  await host.page.getByRole('button', { name: 'Start game' }).click();
  await audit(host.page, 'choosing a playlist');
  await host.page.getByLabel('Playlist or album link').fill(FIXTURE_PLAYLIST);
  await host.page.getByRole('button', { name: 'Use this playlist' }).click();
  await expect(host.page.getByRole('radiogroup', { name: /Rating/ })).toBeVisible();
  await audit(host.page, 'rating a song');

  const announcer = host.page.locator('.sr-only[role="status"]');
  await expect(announcer).toHaveText(/^Song 1 of 2: .+ by .+\.$/);

  // Keyboard: one Tab stop for the whole pad, arrow keys move and choose.
  const pad = host.page.getByRole('radiogroup', { name: /Rating/ });
  await expect(pad.locator('[tabindex="0"]')).toHaveText('1');
  await pad.getByRole('radio', { name: '1', exact: true }).focus();
  await host.page.keyboard.press('End');
  await host.page.keyboard.press('ArrowLeft');
  await host.page.keyboard.press('ArrowLeft');
  await host.page.keyboard.press('ArrowLeft');
  await host.page.keyboard.press('ArrowLeft');
  await expect(pad.getByRole('radio', { name: '6', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(pad.getByRole('radio', { name: '6', exact: true })).toBeFocused();
  await expect(pad.locator('[tabindex="0"]')).toHaveText('6');

  await guest.page
    .getByRole('radiogroup', { name: /Rating/ })
    .getByRole('radio', { name: '6', exact: true })
    .click();
  await host.page.getByRole('button', { name: 'Skip to reveal' }).click();
  await expect(host.page.getByRole('heading', { name: 'Ratings' })).toBeVisible();
  await audit(host.page, 'reveal');
  await expect(announcer).toHaveText(/^Ratings are in\. Average 6\.0\./);
  await host.page.getByRole('button', { name: 'End game' }).click();

  // Switching games by keyboard works, and leaves focus on the picker.
  const picker = host.page.getByRole('button', { name: /Change game/ });
  await picker.focus();
  await host.page.keyboard.press('Enter');
  await audit(host.page, 'game list');
  await host.page.keyboard.press('Tab');
  await host.page.keyboard.press('Enter');
  await expect(picker).toBeFocused();
  await expect(picker).toContainText('Who Picked It?');
  await host.page.getByText('More options').click();
  await host.page.getByRole('button', { name: 'Manage Bob' }).click();
  await audit(host.page, 'Who Picked It? settings');
  await host.page.getByRole('button', { name: 'Start game' }).click();
  await host.page.getByLabel('Search for a song').fill('night');
  await expect(host.page.locator('.track-row').first()).toBeVisible();
  await audit(host.page, 'picking songs');

  await host.close();
  await guest.close();
});
