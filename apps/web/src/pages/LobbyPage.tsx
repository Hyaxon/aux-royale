import { useState, type FormEvent } from 'react';
import { NAME_MAX_LENGTH } from '@song-showdowns/shared';
import { useLobby } from '../hooks/useLobby';
import type { ConnectionStatus } from '../net/lobbyConnection';
import { loadName, saveName } from '../profile';
import { navigate } from '../router';

const CLOSED_MESSAGES: Record<Extract<ConnectionStatus, { kind: 'closed' }>['reason'], string> = {
  no_such_lobby: "That lobby doesn't exist or has expired.",
  kicked: 'The host removed you from the lobby.',
  replaced: 'This lobby is open in another tab.',
  protocol: 'The game was updated. Please refresh the page.',
  left: 'You left the lobby.',
};

export function LobbyPage({ code }: { code: string }) {
  const [name, setName] = useState<string | null>(() => loadName() || null);
  if (!name) return <NamePrompt code={code} onDone={setName} />;
  return <LobbyRoom code={code} name={name} />;
}

/** Someone opened an invite link without a nickname yet. */
function NamePrompt({ code, onDone }: { code: string; onDone: (name: string) => void }) {
  const [draft, setDraft] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = saveName(draft);
    if (n) onDone(n);
  };
  return (
    <main className="shell">
      <form className="card" onSubmit={submit}>
        <h1>Joining {code}</h1>
        <label className="field">
          <span>Your nickname</span>
          <input
            autoFocus
            value={draft}
            maxLength={NAME_MAX_LENGTH}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button className="btn primary big" type="submit">
          Join lobby
        </button>
      </form>
    </main>
  );
}

function LobbyRoom({ code, name }: { code: string; name: string }) {
  const { status, lobby, error, send, leave } = useLobby(code, name);
  const [copied, setCopied] = useState(false);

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

  return (
    <main className="shell">
      <header className="lobby-header">
        <div>
          <p className="muted small">Lobby code</p>
          <p className="lobby-code">{code}</p>
        </div>
        <button className="btn" onClick={copyInvite}>
          {copied ? 'Copied!' : 'Copy invite link'}
        </button>
      </header>

      <ConnectionBanner status={status} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="card">
        <h2>
          Players <span className="muted">({lobby?.players.length ?? 0})</span>
        </h2>
        <ul className="players">
          {lobby?.players.map((p) => (
            <li key={p.id} className={p.connected ? '' : 'away'}>
              <span className={`dot ${p.connected ? 'on' : 'off'}`} aria-hidden />
              <span className="player-name">
                {p.name}
                {p.id === lobby.you && <span className="muted"> (you)</span>}
              </span>
              {p.isHost && <span className="badge">👑 Host</span>}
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
      </section>

      <p className="muted center">
        {amHost
          ? 'Game setup arrives in the next update. Invite your friends!'
          : 'Waiting for the host to start a game…'}
      </p>

      <button
        className="btn ghost"
        onClick={() => {
          leave();
          navigate('/');
        }}
      >
        Leave lobby
      </button>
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
