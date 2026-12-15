import { GAME_TYPES } from '@aux-royale/shared';

const LABELS: Record<(typeof GAME_TYPES)[number], string> = {
  'rate-playlist': 'Rate the Playlist',
  'who-picked': 'Who Picked It?',
};

export function App() {
  return (
    <main className="shell">
      <h1>Aux Royale</h1>
      <p>Multiplayer music games. No account required.</p>
      <ul>
        {GAME_TYPES.map((g) => (
          <li key={g}>{LABELS[g]}</li>
        ))}
      </ul>
    </main>
  );
}
