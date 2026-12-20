import { useRef, useState, type FormEvent } from 'react';
import {
  GAME_TYPES,
  LOBBY_CODE_LENGTH,
  NAME_MAX_LENGTH,
  nameProblem,
  normalizeLobbyCode,
  type GameType,
} from '@aux-royale/shared';
import { rememberFirstGame } from '../game/firstGame';
import { GameRow } from '../game/GameRow';
import { hostClaimKey } from '../net/lobbyConnection';
import { loadName, saveName } from '../profile';
import { MyPlaylists } from './MyPlaylists';
import { navigate } from '../router';

/** Your name, then either join with a code or pick a game to host it. */
export function HomePage() {
  const [name, setName] = useState(loadName);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  /** Save the name, or point at the field if it can't be used. Joining and hosting both need it. */
  const requireName = (): boolean => {
    const problem = nameProblem(name);
    setNameError(problem);
    if (problem) nameInput.current?.focus();
    else saveName(name);
    return !problem;
  };

  async function host(game: GameType) {
    if (!requireName()) return;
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
    if (!requireName()) return;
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
        <section className="card">
          <label className="field">
            <span>Your name</span>
            <input
              ref={nameInput}
              value={name}
              maxLength={NAME_MAX_LENGTH}
              autoComplete="nickname"
              placeholder="What should we call you?"
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
            />
          </label>
          {nameError && (
            <p className="error" role="alert">
              {nameError}
            </p>
          )}
        </section>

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

      <MyPlaylists onImported={() => setName((current) => current || loadName())} />
    </main>
  );
}
