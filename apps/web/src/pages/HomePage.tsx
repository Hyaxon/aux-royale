import { useState, type FormEvent } from 'react';
import { LOBBY_CODE_LENGTH, NAME_MAX_LENGTH, normalizeLobbyCode } from '@song-showdowns/shared';
import { loadName, saveName } from '../profile';
import { navigate } from '../router';

export function HomePage() {
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requireName = () => {
    const n = saveName(name);
    if (!n) setError(`Pick a nickname (1-${NAME_MAX_LENGTH} characters) first.`);
    return n;
  };

  async function create() {
    if (!requireName()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/lobby', { method: 'POST' });
      if (!res.ok) throw new Error(String(res.status));
      const { code } = (await res.json()) as { code: string };
      navigate(`/${code}`);
    } catch {
      setError('Could not create a lobby. Please try again.');
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    if (!requireName()) return;
    const c = normalizeLobbyCode(code);
    if (!c) return setError(`Lobby codes are ${LOBBY_CODE_LENGTH} letters/numbers.`);
    navigate(`/${c}`);
  }

  return (
    <main className="shell">
      <header className="hero">
        <h1>🎵 Song Showdowns</h1>
        <p className="muted">Music battles with friends. No sign-in needed.</p>
      </header>

      <section className="card">
        <label className="field">
          <span>Your nickname</span>
          <input
            value={name}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="nickname"
            placeholder="e.g. DJ Hyde"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <button className="btn primary big" onClick={create} disabled={busy}>
          {busy ? 'Creating…' : 'Host a new lobby'}
        </button>

        <div className="divider">
          <span>or join one</span>
        </div>

        <form className="row" onSubmit={join}>
          <input
            className="code-input"
            value={code}
            maxLength={LOBBY_CODE_LENGTH}
            placeholder="CODE"
            autoCapitalize="characters"
            aria-label="Lobby code"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button className="btn" type="submit">
            Join
          </button>
        </form>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="modes">
        <article>
          <h2>⭐ Rate the Playlist</h2>
          <p className="muted">Rate random songs 1–10. Top Ratings or Consensus scoring.</p>
        </article>
        <article>
          <h2>🕵️ Who Picked It?</h2>
          <p className="muted">Everyone submits songs in secret. Guess who picked each one.</p>
        </article>
      </section>
    </main>
  );
}
