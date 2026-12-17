import { useState, type FormEvent } from 'react';
import { NAME_MAX_LENGTH, nameProblem, PLAYER_COLORS, type PlayerColor } from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { GameScreen } from '../game/GameScreen';
import { PlayerAvatar, PlayersProvider, Swatch } from '../game/PlayerAvatar';
import { SettingsPanel } from '../game/SettingsPanel';
import { WhoScreen } from '../game/WhoScreen';
import { useLobby } from '../hooks/useLobby';
import type { ConnectionStatus } from '../net/lobbyConnection';
import { loadAvatar, loadName, saveAvatar, saveColor, saveName } from '../profile';
import { AvatarBuilder } from '../avatar/AvatarBuilder';
import { unlockAudio } from '../player/audio';
import { BracketScreen } from '../game/BracketScreen';
import { navigate } from '../router';

const CLOSED_MESSAGES: Record<Extract<ConnectionStatus, { kind: 'closed' }>['reason'], string> = {
  no_such_lobby: "This lobby doesn't exist anymore.",
  kicked: 'The host removed you from this lobby.',
  replaced: "You've got this lobby open in another tab.",
  protocol: "There's a new version. Refresh to keep playing.",
  left: 'You left the lobby.',
};

export function LobbyPage({ code }: { code: string }) {
  const [name, setName] = useState<string | null>(() => loadName() || null);
  if (!name) return <NamePrompt code={code} onDone={setName} />;
  return <LobbyRoom code={code} name={name} />;
}

/** Someone opened an invite link before choosing a name. */
function NamePrompt({ code, onDone }: { code: string; onDone: (name: string) => void }) {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const issue = nameProblem(draft);
    setProblem(issue);
    const n = issue ? null : saveName(draft);
    if (n) onDone(n);
  };
  return (
    <main className="shell">
      <form className="card" onSubmit={submit}>
        <h1>Joining {code}</h1>
        <label className="field">
          <span>Your name</span>
          <input
            autoFocus
            value={draft}
            maxLength={NAME_MAX_LENGTH}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <button className="btn primary big" type="submit">
          Join lobby
        </button>
      </form>
    </main>
  );
}

function LobbyRoom({ code, name }: { code: string; name: string }) {
  // Read (or make) the saved avatar before connecting, so the server gets it when we join.
  const [avatar, setAvatar] = useState(loadAvatar);
  const { status, lobby, error, send, leave, serverNow } = useLobby(code, name);
  const [copied, setCopied] = useState(false);
  const [soundOn, setSoundOn] = useState(false);

  if (status.kind === 'closed') {
    return (
      <main className="shell">
        <section className="card">
          <p>{CLOSED_MESSAGES[status.reason]}</p>
          <button className="btn primary" onClick={() => navigate('/')}>
            Back to home
          </button>
        </section>
      </main>
    );
  }

  const me = lobby?.players.find((p) => p.id === lobby.you);
  const amHost = !!me?.isHost;

  async function copyInvite() {
    await navigator.clipboard.writeText(`${location.origin}/${code}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (lobby?.game) {
    return (
      <main className="shell wide">
        <ConnectionBanner status={status} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!soundOn && lobby.game.phase.kind !== 'results' && (
          // Browsers only allow audio after a tap; this also starts the first song in sync.
          <button
            className="btn primary big sound-on"
            onClick={() => {
              unlockAudio();
              setSoundOn(true);
            }}
          >
            Tap to turn on sound
          </button>
        )}
        <PlayersProvider players={lobby.players}>
          {lobby.game.type === 'rate-playlist' ? (
            <GameScreen lobby={lobby} game={lobby.game} send={send} serverNow={serverNow} />
          ) : lobby.game.type === 'bracket' ? (
            <BracketScreen lobby={lobby} game={lobby.game} send={send} serverNow={serverNow} />
          ) : (
            <WhoScreen lobby={lobby} game={lobby.game} send={send} serverNow={serverNow} />
          )}
        </PlayersProvider>
      </main>
    );
  }

  const settings = lobby?.rateSettings;
  const canStart =
    !!lobby &&
    (lobby.gameType === 'who-picked'
      ? lobby.players.length >= 2
      : !(
          settings?.playlistMode === 'single' &&
          settings.pickerMode === 'player' &&
          !settings.pickerId
        ));

  return (
    <main className="shell wide lobby">
      <header className="lobby-header">
        <div>
          <p className="muted small">Lobby code</p>
          <p className="lobby-code">{code}</p>
        </div>
        <div className="lobby-header-actions">
          <a className="btn ghost" href={`/${code}/tv`} target="_blank" rel="noreferrer">
            TV mode
          </a>
          <button className="btn" onClick={copyInvite}>
            {copied ? 'Copied' : 'Copy invite link'}
          </button>
        </div>
      </header>

      <ConnectionBanner status={status} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="lobby-cols">
        <div className="lobby-left">
          <section className="card lobby-players">
            <h2>
              Players <span className="muted">({lobby?.players.length ?? 0})</span>
            </h2>
            <PlayersProvider players={lobby?.players ?? []}>
              <ul className="players">
                {lobby?.players.map((p) => (
                  <li key={p.id} className={p.connected ? '' : 'away'}>
                    <PlayerAvatar id={p.id} />
                    <span className="player-name">
                      {p.name}
                      {p.id === lobby.you && <span className="muted"> (you)</span>}
                    </span>
                    {p.isHost && <span className="badge">Host</span>}
                    {!p.connected && <span className="muted small">away</span>}
                    {amHost && p.id !== lobby.you && (
                      <span className="player-actions">
                        <button
                          className="btn tiny"
                          onClick={() => send({ t: 'transferHost', playerId: p.id })}
                        >
                          Make host
                        </button>
                        <button
                          className="btn tiny danger"
                          onClick={() => send({ t: 'kick', playerId: p.id })}
                        >
                          Kick
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </PlayersProvider>
            {me && (
              <div className="field">
                <h3 className="muted small builder-title">Your look</h3>
                <AvatarBuilder
                  avatar={avatar}
                  color={me.color}
                  onChange={(next) => {
                    setAvatar(next);
                    saveAvatar(next);
                    send({ t: 'setAvatar', avatar: next });
                  }}
                  colorPicker={
                    <ColorPicker
                      value={me.color}
                      onPick={(color) => {
                        saveColor(color);
                        send({ t: 'setColor', color });
                      }}
                    />
                  }
                />
              </div>
            )}
          </section>

          <div className="lobby-actions">
            {amHost ? (
              <button
                className="btn primary big"
                disabled={!canStart}
                onClick={() => {
                  // This tap also lets the host's browser play sound.
                  unlockAudio();
                  setSoundOn(true);
                  send({ t: 'startGame' });
                }}
              >
                Start game
              </button>
            ) : (
              <p className="muted center">Hang tight, the host will start the game.</p>
            )}

            <button
              className="btn ghost"
              onClick={() => {
                leave();
                navigate('/');
              }}
            >
              Leave lobby
            </button>
          </div>
        </div>

        <div className="lobby-side">
          {lobby && <SettingsPanel lobby={lobby} isHost={amHost} send={send} />}
        </div>
      </div>
    </main>
  );
}

function ConnectionBanner({ status }: { status: ConnectionStatus }) {
  if (status.kind === 'open') return null;
  const text =
    status.kind === 'reconnecting'
      ? `Connection lost. Reconnecting in ${Math.ceil(status.inMs / 1000)}s…`
      : 'Connecting…';
  return (
    <p className="banner" role="status">
      {text}
    </p>
  );
}

const COLOR_NAMES: Record<PlayerColor, string> = {
  green: 'Green',
  blue: 'Blue',
  orange: 'Orange',
  pink: 'Pink',
  purple: 'Purple',
  yellow: 'Yellow',
  teal: 'Teal',
  red: 'Red',
};

/** Your color, shown next to your name for everyone. Saved on this device for next time. */
function ColorPicker({ value, onPick }: { value: PlayerColor; onPick: (c: PlayerColor) => void }) {
  return (
    <div className="field">
      <span id="color-label" className="muted small">
        Your color
      </span>
      <div
        className="color-picker"
        role="radiogroup"
        aria-labelledby="color-label"
        onKeyDown={radioGroupKeys}
      >
        {PLAYER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === value}
            aria-label={COLOR_NAMES[c]}
            title={COLOR_NAMES[c]}
            tabIndex={rovingTabIndex(c === value, true, false)}
            onClick={() => onPick(c)}
          >
            <Swatch color={c} />
          </button>
        ))}
      </div>
    </div>
  );
}
