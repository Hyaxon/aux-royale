import { useState, type FormEvent } from 'react';
import {
  GAME_TYPES,
  LOBBY_CODE_LENGTH,
  normalizeLobbyCode,
  type GameType,
} from '@aux-royale/shared';
import { rememberFirstGame } from '../game/firstGame';
import { GameRow } from '../game/GameRow';
import { hostClaimKey } from '../net/lobbyConnection';
import { MyPlaylists } from './MyPlaylists';
import { navigate } from '../router';

/** Pick a game to host it, or join with a code. The lobby asks for a name if there isn't one yet. */
export function HomePage() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  async function host(game: GameType) {
    setBusy(true);
    setHostError(null);
    try {
      const res = await fetch('/api/lobby', { method: 'POST' });
      if (res.status === 429) {
        setHostError('That’s a lot of new lobbies. Give it a minute and try again.');
        setBusy(false);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const { code, hostClaim } = (await res.json()) as { code: string; hostClaim: string };
      localStorage.setItem(hostClaimKey(code), hostClaim);
      rememberFirstGame(code, game);
      navigate(`/${code}`);
    } catch {
      setHostError("Couldn't create a lobby. Give it another try.");
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const c = normalizeLobbyCode(code);
    if (!c) return setJoinError(`Lobby codes are ${LOBBY_CODE_LENGTH} characters.`);
    navigate(`/${c}`);
  }

  return (
    <main className="shell wide home">
      <header className="hero">
        <h1>Aux Royale</h1>
        <p className="muted">Pass the aux. Let the group decide.</p>
      </header>

      <div className="home-play">
        <section className="card" aria-labelledby="join">
          <h2 id="join">Join a lobby</h2>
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
            <button className="btn primary" type="submit">
              Join
            </button>
          </form>
          {joinError && (
            <p className="error" role="alert">
              {joinError}
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="host">
          <div>
            <h2 id="host">Host a game</h2>
            <p className="muted small">Pick one to open a lobby. You can switch games any time.</p>
          </div>
          <ul className="game-list" aria-label="Games">
            {GAME_TYPES.map((type) => (
              <li key={type}>
                <GameRow type={type} action="Host" disabled={busy} onClick={() => host(type)} />
              </li>
            ))}
          </ul>
          {hostError && (
            <p className="error" role="alert">
              {hostError}
            </p>
          )}
        </section>
      </div>

      <MyPlaylists />
    </main>
  );
}
