import { useState, type FormEvent } from 'react';
import {
  LOBBY_CODE_LENGTH,
  NAME_MAX_LENGTH,
  nameProblem,
  normalizeLobbyCode,
} from '@aux-royale/shared';
import { hostClaimKey } from '../net/lobbyConnection';
import { loadName, saveName } from '../profile';
import { MyPlaylists } from './MyPlaylists';
import { navigate } from '../router';

export function HomePage() {
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requireName = () => {
    const problem = nameProblem(name);
    if (problem) {
      setError(problem);
      return null;
    }
    return saveName(name);
  };

  async function create() {
    if (!requireName()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/lobby', { method: 'POST' });
      if (res.status === 429) {
        setError('That’s a lot of new lobbies. Give it a minute and try again.');
        setBusy(false);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const { code, hostClaim } = (await res.json()) as { code: string; hostClaim: string };
      localStorage.setItem(hostClaimKey(code), hostClaim);
      navigate(`/${code}`);
    } catch {
      setError("Couldn't create a lobby. Give it another try.");
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    if (!requireName()) return;
    const c = normalizeLobbyCode(code);
    if (!c) return setError(`Lobby codes are ${LOBBY_CODE_LENGTH} characters.`);
    navigate(`/${c}`);
  }

  return (
    <main className="shell wide home">
      <header className="hero">
        <h1>Aux Royale</h1>
        <p className="muted">Pass the aux. Let the group decide.</p>
      </header>

      <section className="card home-start">
        <label className="field">
          <span>Your name</span>
          <input
            value={name}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="nickname"
            placeholder="What should we call you?"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <button className="btn primary big" onClick={create} disabled={busy}>
          {busy ? 'Creating…' : 'Start a lobby'}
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

      <div className="home-playlists">
        <MyPlaylists onImported={() => setName((current) => current || loadName())} />
      </div>

      <section className="modes">
        <article>
          <h2>Rate the Playlist</h2>
          <p className="muted">Everyone rates each track 1–10. Find out whose taste holds up.</p>
        </article>
        <article>
          <h2>Who Picked It?</h2>
          <p className="muted">Everyone sneaks in a few songs. Guess who picked what.</p>
        </article>
      </section>
    </main>
  );
}
