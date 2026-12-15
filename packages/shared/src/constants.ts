export const PROTOCOL_VERSION = 1;

export const GAME_TYPES = ['rate-playlist', 'who-picked'] as const;
export type GameType = (typeof GAME_TYPES)[number];
