import { GAME_TYPES } from '@song-showdowns/shared';

const LABELS: Record<(typeof GAME_TYPES)[number], string> = {
  'rate-playlist': 'Rate the Playlist',
  'who-picked': 'Who Picked It?',
};

export function App() {
  return (
    <main className="shell">
      <h1>🎵 Song Showdowns</h1>
      <p>Music battles with friends. No sign-in needed.</p>
      <ul>
        {GAME_TYPES.map((g) => (
          <li key={g}>{LABELS[g]}</li>
        ))}
      </ul>
    </main>
  );
}
