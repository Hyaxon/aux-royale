import { LOBBY_CODE_ALPHABET, LOBBY_CODE_LENGTH } from '@song-showdowns/shared';

/** Uniform random lobby code using rejection sampling (no modulo bias). */
export function generateLobbyCode(): string {
  const n = LOBBY_CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let code = '';
  while (code.length < LOBBY_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < limit && code.length < LOBBY_CODE_LENGTH) code += LOBBY_CODE_ALPHABET[byte % n];
    }
  }
  return code;
}
