import { expect, test } from '@playwright/test';
import { gather, newPlayer, standings, type Player } from './helpers';

test('three players complete a game of Who Picked It?', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const carol = await newPlayer(browser, 'Carol');
  const players = [alice, bob, carol];
  await gather(alice, [bob, carol]);

  // Host: Who Picked It?, one song each (so every song gets played).
  await alice.page.getByRole('radio', { name: 'Who Picked It?' }).click();
  await alice.page.getByLabel('Number of songs per player').fill('1');
  await alice.page.getByLabel('Number of songs per player').press('Enter');
  await expect(bob.page.getByText(/picks 1 song;/)).toBeVisible();
  await alice.page.getByRole('button', { name: 'Start game' }).click();

  // Each player searches for a song, adds it and locks in.
  const picks = new Map<string, Player>([
    ['Morning Commute', alice],
    ['Window Seat', bob],
    ['Night Bus', carol],
  ]);
  for (const [title, p] of picks) {
    await p.page.getByLabel('Search for a song').fill(title);
    const row = p.page.locator('.track-row', { hasText: title }).first();
    await row.getByRole('button', { name: 'Add' }).click();
    await expect(p.page.getByRole('button', { name: `Remove ${title}` })).toBeVisible();
    await p.page.getByRole('button', { name: 'Lock in' }).click();
  }

  // Three rounds in a seeded random order. Alice and Bob guess right; Carol always guesses
  // wrong; whoever picked the song bluffs.
  for (let round = 0; round < 3; round++) {
    for (const p of players) {
      await expect(p.page.getByRole('radiogroup', { name: 'Who picked this song' })).toBeVisible();
    }
    const title = (await alice.page.locator('.track-title').first().innerText()).trim();
    const picker = picks.get(title);
    expect(picker, `unexpected song "${title}"`).toBeDefined();

    for (const p of players) {
      const others = players.filter((o) => o !== p);
      const guess =
        p === picker || p === carol
          ? others.find((o) => o !== picker)! // bluff, or Carol's wrong guess
          : picker!;
      const grid = p.page.getByRole('radiogroup', { name: 'Who picked this song' });
      await grid.getByRole('radio', { name: guess.name, exact: true }).click();
    }
    // Songs play out in full even once everyone has guessed; the host moves things along.
    await expect(alice.page.locator('.scoreboard li.is-done')).toHaveCount(3);
    await alice.page.getByRole('button', { name: 'Skip to reveal' }).click();
    for (const p of players) {
      await expect(p.page.locator('.picker-name')).toContainText(
        picker === p ? 'You' : picker!.name,
      );
    }
    await alice.page.getByRole('button', { name: 'Next song' }).click();
  }

  // +1 per correct guess; the picker +1 per person fooled. Carol fooled nobody and was fooled
  // twice, so Alice and Bob each get 2 (guesses) + 1 (fooled Carol).
  const table = Object.fromEntries(await standings(alice.page));
  expect(table).toEqual({ You: '3', Bob: '3', Carol: '0' });
  await expect(carol.page.getByText('Morning Commute')).toBeVisible();

  for (const p of players) await p.close();
});
