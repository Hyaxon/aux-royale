export const PROTOCOL_VERSION = 1;

export const GAME_TYPES = ['rate-playlist', 'who-picked', 'bracket', 'know-your-friends'] as const;
export type GameType = (typeof GAME_TYPES)[number];

/** Lobby codes avoid look-alike characters (0/O, 1/I/L) so they are easy to read aloud. */
export const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LOBBY_CODE_LENGTH = 5;

export function normalizeLobbyCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  if (code.length !== LOBBY_CODE_LENGTH) return null;
  for (const ch of code) if (!LOBBY_CODE_ALPHABET.includes(ch)) return null;
  return code;
}
