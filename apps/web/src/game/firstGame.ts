import { GAME_TYPES, type GameType } from '@aux-royale/shared';

/*
 * Hosting from a game card on the home page: the card's game is kept here until the new lobby is
 * connected, then used once.
 */
const key = (code: string) => `aux:first-game:${code}`;

export const rememberFirstGame = (code: string, game: GameType) =>
  sessionStorage.setItem(key(code), game);

export function takeFirstGame(code: string): GameType | undefined {
  const saved = sessionStorage.getItem(key(code));
  sessionStorage.removeItem(key(code));
  return GAME_TYPES.find((t) => t === saved);
}
