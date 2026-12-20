import { RANK_SONGS, type GameType, type LobbyView } from '@aux-royale/shared';

/**
 * Everything the home page, lobby and results screen say about a game. Adding a game type to
 * `GAME_TYPES` makes TypeScript ask for an entry here (and for its icon, in ModeIcon.tsx).
 */
export interface GameMode {
  name: string;
  tagline: string;
  /** How it plays, in a few short steps. */
  steps: string[];
  minPlayers: number;
  /** The current settings as short labels, most important first. */
  summary: (lobby: LobbyView) => string[];
  /** Every setting that changes how it plays, for players to check (and ask the host about). */
  details: (lobby: LobbyView) => [label: string, value: string][];
  /** Something for players to get ready while they wait. */
  tip: (lobby: LobbyView) => string | null;
  /** Something besides the player count that stops the game from starting. */
  blocker?: (lobby: LobbyView) => string | null;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Only that there is one: what it is stays with the host until the game is over. */
const seed = (s: { seed: string }): [string, string][] => (s.seed ? [['Seed', 'Custom']] : []);

export const MODES: Record<GameType, GameMode> = {
  'rate-playlist': {
    name: 'Rate the Playlist',
    tagline: 'Everyone rates each song 1–10. Find out whose taste holds up.',
    steps: [
      'Songs are drawn at random from a playlist.',
      'Rate each one while it plays.',
      'See everyone’s ratings, and who scored.',
    ],
    minPlayers: 1,
    summary: ({ rateSettings: s }) => [
      s.playlistMode === 'turns'
        ? `${plural(s.turnsPerPlayer, 'turn')} each`
        : plural(s.songCount, 'song'),
      `${s.clipSeconds}s clips`,
      s.scoring === 'top-ratings' ? 'Top Ratings' : 'Consensus',
    ],
    details: ({ rateSettings: s, players, hostId }) => {
      const nameOf = (id: string | null) => players.find((p) => p.id === id)?.name;
      const owner =
        s.pickerMode === 'random'
          ? 'A random player’s'
          : s.pickerMode === 'host'
            ? `${nameOf(hostId) ?? 'The host'}’s`
            : nameOf(s.pickerId)
              ? `${nameOf(s.pickerId)}’s`
              : 'Not chosen yet';
      return [
        ...(s.playlistMode === 'turns'
          ? ([
              ['Playlists', 'Everyone brings one'],
              ['Turns each', String(s.turnsPerPlayer)],
            ] as [string, string][])
          : ([
              ['Playlist', owner],
              ['Songs', String(s.songCount)],
            ] as [string, string][])),
        ['Clip length', `${s.clipSeconds} seconds`],
        ['Scoring', s.scoring === 'top-ratings' ? 'Top Ratings' : 'Consensus'],
        ...(s.scoring === 'consensus'
          ? ([['Bonus awards', s.awards ? 'On' : 'Off']] as [string, string][])
          : []),
        ...seed(s),
      ];
    },
    tip: ({ rateSettings: s }) =>
      s.playlistMode === 'turns'
        ? 'Have a public Spotify playlist, album or YouTube Music playlist ready for when the game starts.'
        : null,
    blocker: ({ rateSettings: s, players }) =>
      s.playlistMode === 'single' &&
      s.pickerMode === 'player' &&
      !players.some((p) => p.id === s.pickerId)
        ? 'Choose whose playlist to play first.'
        : null,
  },
  'who-picked': {
    name: 'Who Picked It?',
    tagline: 'Everyone sneaks in a few songs. Guess who picked what.',
    steps: [
      'Secretly pick your songs.',
      'Guess who picked each one as it plays.',
      'Score for good guesses, and for fooling people.',
    ],
    minPlayers: 2,
    summary: ({ whoSettings: s }) => [
      `${plural(s.picksPerPlayer, 'song')} each`,
      `${s.clipSeconds}s clips`,
      s.revealAt === 'end' ? 'Reveals at the end' : 'Reveals after each song',
    ],
    details: ({ whoSettings: s }) => [
      ['Songs each', String(s.picksPerPlayer)],
      [
        'Played from each player',
        s.minPlayed === s.picksPerPlayer ? 'All' : `${s.minPlayed} to ${s.picksPerPlayer}`,
      ],
      ['Clip length', `${s.clipSeconds} seconds`],
      ['Reveals', s.revealAt === 'end' ? 'At the end' : 'After each song'],
      ['Unplayed picks', s.revealUnplayed ? 'Shown at the end' : 'Kept secret'],
      ...seed(s),
    ],
    tip: () => 'Start thinking of songs nobody would expect from you.',
  },
  bracket: {
    name: 'Battle of the Bangers',
    tagline: 'Two songs play, one moves on. The last one standing is champion.',
    steps: [
      'Everyone’s songs go into a knockout bracket.',
      'Two play back to back. Vote for the better one.',
      'The last song standing is the lobby’s champion.',
    ],
    minPlayers: 2,
    summary: ({ bracketSettings: s }) => [
      `${plural(s.songsPerPlayer, 'song')} each`,
      `${s.clipSeconds}s clips`,
      s.source === 'playlist' ? 'From playlists' : 'Picked by hand',
    ],
    details: ({ bracketSettings: s }) => [
      ['Songs come from', s.source === 'playlist' ? 'Everyone’s playlists' : 'Everyone’s picks'],
      ['Songs each', String(s.songsPerPlayer)],
      ['Clip length', `${s.clipSeconds} seconds`],
      ...seed(s),
    ],
    tip: () => 'Bring your bangers. Only one song gets the crown.',
  },
  'same-frequency': {
    name: 'Same Frequency',
    tagline: 'One player ranks five songs. Predict their order.',
    steps: [
      'Each round has a judge, and five songs play one by one.',
      'The judge ranks them. Everyone else predicts the judge’s order.',
      'All the orders are revealed at once. The closer you were, the more you score.',
    ],
    minPlayers: 2,
    summary: ({ frequencySettings: s }) => [
      `${plural(s.turnsPerPlayer, 'turn')} each as judge`,
      `${s.clipSeconds}s clips`,
      s.source === 'judge' ? 'The judge’s songs' : 'One playlist',
    ],
    details: ({ frequencySettings: s, players }) => {
      const picker = players.find((p) => p.id === s.pickerId)?.name;
      return [
        [
          'Songs come from',
          s.source === 'judge'
            ? 'Each judge’s playlist'
            : s.source === 'random'
              ? 'A random player’s playlist'
              : picker
                ? `${picker}’s playlist`
                : 'Not chosen yet',
        ],
        ['Turns each as judge', String(s.turnsPerPlayer)],
        ['Songs per round', String(RANK_SONGS)],
        ['Clip length', `${s.clipSeconds} seconds`],
        ...seed(s),
      ];
    },
    tip: ({ frequencySettings: s }) =>
      s.source === 'judge'
        ? 'Have a public Spotify playlist, album or YouTube Music playlist ready for when the game starts.'
        : null,
    blocker: ({ frequencySettings: s, players }) =>
      s.source === 'player' && !players.some((p) => p.id === s.pickerId)
        ? 'Choose whose playlist to play first.'
        : null,
  },
};

/** Why the host can't start the chosen game yet, or null when it's good to go. */
export function startProblem(lobby: LobbyView): string | null {
  const mode = MODES[lobby.gameType];
  if (lobby.players.length < mode.minPlayers) {
    return `${mode.name} needs at least ${mode.minPlayers} players.`;
  }
  return mode.blocker?.(lobby) ?? null;
}
