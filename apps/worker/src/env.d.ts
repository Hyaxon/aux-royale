// Variables that are deliberately not in wrangler.jsonc or .dev.vars.example.
interface Env {
  /** "1" swaps Spotify for fixed test data (`music/fixtures.ts`). End-to-end tests only. */
  MUSIC_FIXTURES?: string;
}
