import type { GameType, LobbyView } from '@aux-royale/shared';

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
  /** Something besides the player count that stops the game from starting. */
  blocker?: (lobby: LobbyView) => string | null;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
