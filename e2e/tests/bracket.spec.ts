import { expect, test } from '@playwright/test';
import { gather, newPlayer, type Player } from './helpers';

test('three players crown a champion in Battle of the Bangers', async ({ browser }) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  const carol = await newPlayer(browser, 'Carol');
  const players = [alice, bob, carol];
  await gather(alice, [bob, carol]);

  // Host: Battle of the Bangers, everyone picks one song.
  await alice.page.getByRole('radio', { name: 'Battle of the Bangers' }).click();
  await alice.page.getByLabel('Number of songs per player').fill('1');
  await alice.page.getByLabel('Number of songs per player').press('Enter');
  await expect(bob.page.getByText(/Everyone picks 1 song for the bracket/)).toBeVisible();
  await alice.page.getByRole('button', { name: 'Start game' }).click();

  const picks = new Map<string, Player>([
    ['Morning Commute', alice],
    ['Window Seat', bob],
    ['Night Bus', carol],
  ]);
  for (const [title, p] of picks) {
    await p.page.getByLabel('Search for a song').fill(title);
    await p.page
      .locator('.track-row', { hasText: title })
      .first()
      .getByRole('button', { name: 'Add' })
      .click();
    await expect(p.page.getByRole('button', { name: `Remove ${title}` })).toBeVisible();
    await p.page.getByRole('button', { name: 'Lock in' }).click();
  }

  // Three songs: a semifinal (one song gets a bye), then the final. Everyone votes for song A.
  for (const round of ['Semifinal', 'Final']) {
    for (const p of players) {
      await expect(p.page.getByRole('heading', { name: round, level: 1 })).toBeVisible();
    }
    // Owners stay hidden during the bracket.
    await expect(bob.page.getByText('Brought by')).toHaveCount(0);
    for (const p of players) {
      const grid = p.page.getByRole('radiogroup', { name: 'Which song advances' });
      await grid.getByRole('radio', { name: /^Song A/ }).click();
    }
    await expect(alice.page.locator('.scoreboard li.is-done')).toHaveCount(3);
    await alice.page.getByRole('button', { name: 'Skip to song B' }).click();
    await alice.page.getByRole('button', { name: 'Skip to the vote' }).click();
    // Everyone had voted, so the match is decided at once.
    await expect(alice.page.getByText(/wins, 3–0/)).toBeVisible();
    await alice.page.getByRole('button', { name: 'Next match' }).click();
  }

  for (const p of players) {
    await expect(p.page.getByRole('heading', { name: 'The champion', level: 1 })).toBeVisible();
  }
  await expect(carol.page.getByText('Lobby champion')).toBeVisible();
  await expect(carol.page.getByText(/Brought by/)).toBeVisible();
  await expect(carol.page.getByRole('heading', { name: 'Who brought what' })).toBeVisible();
  // Points: +1 per match won. Two matches were played, so two points went out.
  await expect(carol.page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible();
  await expect(carol.page.getByRole('list', { name: 'Podium' }).getByRole('listitem')).toHaveCount(
    3,
  );

  for (const p of players) await p.close();
});

test('Battle of the Bangers playlist mode draws from playlists and remembers them', async ({
  browser,
}) => {
  const alice = await newPlayer(browser, 'Alice');
  const bob = await newPlayer(browser, 'Bob');
  await gather(alice, [bob]);

  await alice.page.getByRole('radio', { name: 'Battle of the Bangers' }).click();
  await alice.page.getByRole('radio', { name: 'A playlist' }).click();
  await alice.page.getByLabel('Number of songs per player').fill('2');
  await alice.page.getByLabel('Number of songs per player').press('Enter');
  await expect(bob.page.getByText(/2 songs from each go into the bracket/)).toBeVisible();
  await alice.page.getByRole('button', { name: 'Start game' }).click();

  const lists: [Player, string][] = [
    [alice, 'https://open.spotify.com/playlist/E2Eplaylist10000000000'],
    [bob, 'https://open.spotify.com/playlist/E2Eplaylist20000000000'],
  ];
  for (const [p, url] of lists) {
    await p.page.getByLabel('Playlist or album link').fill(url);
    await p.page.getByRole('button', { name: 'Use this playlist' }).click();
  }
  // Four songs, two from each playlist: the bracket starts with the semifinals.
  for (const p of [alice, bob]) {
    await expect(p.page.getByRole('heading', { name: 'Semifinal', level: 1 })).toBeVisible();
  }
  // Each player's playlist is remembered on their device.
  const saved = async (p: Player) =>
    JSON.parse((await p.page.evaluate(() => localStorage.getItem('aux:playlists'))) ?? '[]') as {
      name: string;
    }[];
  expect((await saved(alice)).map((x) => x.name)).toContain('Test Drive Mix');
  expect((await saved(bob)).map((x) => x.name)).toContain('Second Opinion');

  for (const p of [alice, bob]) await p.close();
});
