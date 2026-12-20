import { useRef, useState, type FormEvent } from 'react';
import {
  GAME_TYPES,
  LOBBY_CODE_LENGTH,
  NAME_MAX_LENGTH,
  nameProblem,
  normalizeLobbyCode,
  type Avatar,
  type GameType,
  type PlayerColor,
} from '@aux-royale/shared';
import { AvatarArt } from '../avatar/AvatarArt';
import { ModeArt } from '../game/ModeArt';
import { MODES } from '../game/modes';
import { hostClaimKey } from '../net/lobbyConnection';
import { rememberFirstGame } from '../game/firstGame';
import { loadName, saveName } from '../profile';
import { MyPlaylists } from './MyPlaylists';
import { navigate } from '../router';

/** The welcoming committee. */
const CREW: { avatar: Avatar; color: PlayerColor }[] = [
  { avatar: { base: 1, eyes: 3, mouth: 2, extra: 0 }, color: 'blue' },
  { avatar: { base: 4, eyes: 0, mouth: 1, extra: 4 }, color: 'orange' },
  { avatar: { base: 6, eyes: 4, mouth: 1, extra: 1 }, color: 'green' },
  { avatar: { base: 3, eyes: 5, mouth: 2, extra: 0 }, color: 'pink' },
  { avatar: { base: 9, eyes: 0, mouth: 1, extra: 0 }, color: 'purple' },
];

export function HomePage() {
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameInput = useRef<HTMLInputElement>(null);

  const requireName = () => {
    const problem = nameProblem(name);
    if (problem) {
      setError(problem);
      // The game cards sit well below the name field on phones: bring it back into view.
      nameInput.current?.focus();
      return null;
    }
    return saveName(name);
  };

  /** Start a lobby, set to `game` if it was picked from a card. */
  async function create(game?: GameType) {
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
      if (game) rememberFirstGame(code, game);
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
        <div className="crew" aria-hidden>
          {CREW.map((c) => (
            <span key={c.color}>
              <AvatarArt avatar={c.avatar} color={c.color} size="100%" />
            </span>
          ))}
        </div>
      </header>

      <section className="card home-start">
        <label className="field">
          <span>Your name</span>
          <input
            ref={nameInput}
            value={name}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="nickname"
            placeholder="What should we call you?"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <button className="btn primary big" onClick={() => create()} disabled={busy}>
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

      <section className="modes" aria-labelledby="games">
        <h2 id="games">Games</h2>
        <div className="mode-cards">
          {GAME_TYPES.map((type) => (
            <article key={type}>
              <ModeArt type={type} />
              <h3>{MODES[type].name}</h3>
              <p className="muted">{MODES[type].tagline}</p>
              <button className="btn" onClick={() => create(type)} disabled={busy}>
                Host<span className="sr-only"> {MODES[type].name}</span>
              </button>
            </article>
          ))}
        </div>
      </section>

      <div className="home-playlists">
        <MyPlaylists onImported={() => setName((current) => current || loadName())} />
      </div>
    </main>
  );
}
