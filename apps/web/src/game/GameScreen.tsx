import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  parseMusicLink,
  SCORE_MAX,
  SCORE_MIN,
  type ClientMessage,
  type LobbyView,
  type RateGameView,
  type RateRoundView,
} from '@aux-royale/shared';
import { useNow } from '../hooks/useNow';
import { SongPlayer } from '../player/SongPlayer';

interface Props {
  lobby: LobbyView;
  game: RateGameView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
}

export function GameScreen({ lobby, game, send, serverNow }: Props) {
  const isHost = lobby.hostId === lobby.you;
  const nameOf = (id: string) => lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left';
  const phase = game.phase;

  return (
    <div className="game">
      <GameHeader game={game} nameOf={nameOf} />
      {phase.kind === 'choosing' && (
        <Choosing
          isPicker={game.pickerId === lobby.you}
          pickerName={nameOf(game.pickerId)}
          error={phase.error}
          send={send}
        />
      )}
      {phase.kind === 'loading' && (
        <section className="card center">
          <p>Loading the playlist…</p>
        </section>
      )}
      {(phase.kind === 'playing' || phase.kind === 'reveal') && (
        <Round
          lobby={lobby}
          game={game}
          round={game.rounds[phase.index]!}
          send={send}
          serverNow={serverNow}
          nameOf={nameOf}
        />
      )}
      {phase.kind === 'results' && <Results lobby={lobby} game={game} nameOf={nameOf} />}

      {isHost && (
        <div className="host-actions">
          {(phase.kind === 'playing' || phase.kind === 'reveal') && (
            <button className="btn" onClick={() => send({ t: 'skip' })}>
              {phase.kind === 'playing' ? 'Skip to reveal' : 'Next song'}
            </button>
          )}
          {phase.kind === 'results' ? (
            <>
              <button className="btn primary" onClick={() => send({ t: 'startGame' })}>
                Play again
              </button>
              <button className="btn" onClick={() => send({ t: 'endGame' })}>
                Back to lobby
              </button>
            </>
          ) : (
            <button className="btn ghost" onClick={() => send({ t: 'endGame' })}>
              End game
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function GameHeader({ game, nameOf }: { game: RateGameView; nameOf: (id: string) => string }) {
  const p = game.phase;
  const progress =
    p.kind === 'playing' || p.kind === 'reveal'
      ? `Song ${p.index + 1} of ${game.totalRounds}`
      : null;
  return (
    <header className="game-header">
      <div>
        <p className="muted small">Rate the Playlist</p>
        <h1 className="game-title">
          {game.playlist?.name ?? `${nameOf(game.pickerId)}’s playlist`}
        </h1>
      </div>
      {progress && <span className="pill">{progress}</span>}
    </header>
  );
}

function Choosing({
  isPicker,
  pickerName,
  error,
  send,
}: {
  isPicker: boolean;
  pickerName: string;
  error?: string;
  send: (msg: ClientMessage) => void;
}) {
  const [url, setUrl] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (!isPicker) {
    return (
      <section className="card center">
        <p>
          Waiting for <strong>{pickerName}</strong> to choose a playlist…
        </p>
      </section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseMusicLink(url);
    if (!parsed.ok) return setLocalError(parsed.error);
    if (parsed.link.kind !== 'playlist')
      return setLocalError('That’s a track link. Paste a playlist.');
    setLocalError(null);
    send({ t: 'submitPlaylist', url });
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Your playlist</h2>
      <p className="muted">
        Paste a link to a public Spotify playlist. Songs get drawn from it at random.
      </p>
      <input
        autoFocus
        value={url}
        placeholder="https://open.spotify.com/playlist/…"
        aria-label="Playlist link"
        onChange={(e) => setUrl(e.target.value)}
      />
      <button className="btn primary big" type="submit" disabled={!url.trim()}>
        Use this playlist
      </button>
      {(localError ?? error) && (
        <p className="error" role="alert">
          {localError ?? error}
        </p>
      )}
    </form>
  );
}

function Round({
  lobby,
  game,
  round,
  send,
  serverNow,
  nameOf,
}: {
  lobby: LobbyView;
  game: RateGameView;
  round: RateRoundView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
  nameOf: (id: string) => string;
}) {
  const now = useNow(serverNow);
  const phase = game.phase;
  if (phase.kind !== 'playing' && phase.kind !== 'reveal') return null;
  const playing = phase.kind === 'playing';
  const { track } = round;
  const myScore = round.mine?.score ?? null;
  const myHeart = round.mine?.heart ?? false;

  const remaining = playing
    ? now < phase.startsAt
      ? `Starting in ${Math.ceil((phase.startsAt - now) / 1000)}`
      : `${Math.max(0, Math.ceil((phase.endsAt - now) / 1000))}s left`
    : `Next in ${Math.max(0, Math.ceil((phase.until - now) / 1000))}s`;

  return (
    <>
      <section className="card now-playing">
        <div className="track">
          {track.artworkUrl ? (
            <img className="artwork" src={track.artworkUrl} alt="" width={96} height={96} />
          ) : (
            <div className="artwork placeholder" />
          )}
          <div className="track-text">
            <p className="track-title">{track.title}</p>
            <p className="muted">{track.artists.join(', ')}</p>
            <p className="muted small">{remaining}</p>
          </div>
          <HeartButton
            on={myHeart}
            count={round.heartIds.length}
            onToggle={() => send({ t: 'heart', index: round.index, on: !myHeart })}
          />
        </div>
        {playing && <ProgressBar now={now} startsAt={phase.startsAt} endsAt={phase.endsAt} />}
        <SongPlayer
          key={round.index}
          track={track}
          startsAt={playing ? phase.startsAt : 0}
          endsAt={playing ? phase.endsAt : 0}
          serverNow={serverNow}
          active={playing}
        />
        <HeartBurst count={round.heartIds.length} />
      </section>

      {playing ? (
        <section className="card">
          <h2>Your rating</h2>
          <div className="rating-pad" role="radiogroup" aria-label="Rating from 1 to 10">
            {Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, i) => i + SCORE_MIN).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={myScore === n}
                className={myScore === n ? 'on' : ''}
                onClick={() => send({ t: 'rate', index: round.index, score: n })}
              >
                {n}
              </button>
            ))}
          </div>
          <VoteStatus lobby={lobby} game={game} round={round} nameOf={nameOf} />
        </section>
      ) : (
        <Reveal game={game} round={round} nameOf={nameOf} you={lobby.you} />
      )}
    </>
  );
}

function ProgressBar({ now, startsAt, endsAt }: { now: number; startsAt: number; endsAt: number }) {
  const pct = Math.min(100, Math.max(0, ((now - startsAt) / (endsAt - startsAt)) * 100));
  return (
    <div className="progress" aria-hidden>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

function VoteStatus({
  lobby,
  game,
  round,
  nameOf,
}: {
  lobby: LobbyView;
  game: RateGameView;
  round: RateRoundView;
  nameOf: (id: string) => string;
}) {
  const voted = new Set(round.votedIds);
  const present = new Set(lobby.players.map((p) => p.id));
  return (
    <ul className="vote-status" aria-label="Who has voted">
      {game.participants
        .filter((id) => present.has(id))
        .map((id) => (
          <li key={id} className={voted.has(id) ? 'done' : ''}>
            <span className="dot" aria-hidden />
            {nameOf(id)}
            <span className="sr-only">{voted.has(id) ? ' has voted' : ' is still deciding'}</span>
          </li>
        ))}
    </ul>
  );
}

function Reveal({
  game,
  round,
  nameOf,
  you,
}: {
  game: RateGameView;
  round: RateRoundView;
  nameOf: (id: string) => string;
  you: string;
}) {
  const entries = Object.entries(round.ratings ?? {}).sort(([, a], [, b]) => b - a);
  return (
    <section className="card">
      <div className="reveal-head">
        <h2>Ratings</h2>
        {round.mean != null && (
          <p className="mean">
            <span className="muted small">Average</span> {round.mean.toFixed(1)}
          </p>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="muted">Nobody rated this one.</p>
      ) : (
        <ul className="reveal-list">
          {entries.map(([id, score]) => (
            <li key={id} className={id === you ? 'me' : ''}>
              <span className="player-name">{nameOf(id)}</span>
              <span className="score">{score}</span>
              <span className="points">+{round.points?.[id] ?? 0}</span>
            </li>
          ))}
        </ul>
      )}
      <Standings game={game} nameOf={nameOf} you={you} compact />
    </section>
  );
}

function Standings({
  game,
  nameOf,
  you,
  compact = false,
}: {
  game: RateGameView;
  nameOf: (id: string) => string;
  you: string;
  compact?: boolean;
}) {
  const rows = Object.entries(game.scores).sort(([, a], [, b]) => b - a);
  return (
    <div className={compact ? 'standings compact' : 'standings'}>
      {compact && <p className="muted small">Standings</p>}
      <ol>
        {rows.map(([id, pts], i) => (
          <li key={id} className={id === you ? 'me' : ''}>
            <span className="rank">{i + 1}</span>
            <span className="player-name">{nameOf(id)}</span>
            <span className="points">{pts.toFixed(1).replace(/\.0$/, '')}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Results({
  lobby,
  game,
  nameOf,
}: {
  lobby: LobbyView;
  game: RateGameView;
  nameOf: (id: string) => string;
}) {
  const songs = [...game.rounds].sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1));
  return (
    <>
      <section className="card">
        <h2>Final standings</h2>
        <Standings game={game} nameOf={nameOf} you={lobby.you} />
      </section>
      <section className="card">
        <h2>The songs</h2>
        <ol className="song-results">
          {songs.map((r) => (
            <li key={r.index}>
              <div className="track-text">
                <p className="track-title">{r.track.title}</p>
                <p className="muted small">{r.track.artists.join(', ')}</p>
              </div>
              {r.heartIds.length > 0 && (
                <span className="hearts" title={r.heartIds.map(nameOf).join(', ')}>
                  <HeartIcon filled /> {r.heartIds.length}
                </span>
              )}
              <span className="score">{r.mean == null ? '–' : r.mean.toFixed(1)}</span>
            </li>
          ))}
        </ol>
        {game.seed && <p className="muted small">Seed: {game.seed}</p>}
      </section>
    </>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path
        d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.4h2c.7-1.2 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function HeartButton({
  on,
  count,
  onToggle,
}: {
  on: boolean;
  count: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`heart-btn ${on ? 'on' : ''}`}
      aria-pressed={on}
      aria-label={on ? 'Remove heart' : 'Heart this song'}
      onClick={onToggle}
    >
      <HeartIcon filled={on} />
      {count > 0 && <span>{count}</span>}
    </button>
  );
}

/** Floats a heart up the card each time someone hearts the current song. */
function HeartBurst({ count }: { count: number }) {
  const prev = useRef(count);
  const [bursts, setBursts] = useState<{ id: number; x: number }[]>([]);
  useEffect(() => {
    if (count > prev.current) {
      const added = Array.from({ length: count - prev.current }, () => ({
        id: Math.random(),
        x: 10 + Math.random() * 80,
      }));
      setBursts((b) => [...b, ...added]);
      const ids = new Set(added.map((a) => a.id));
      setTimeout(() => setBursts((b) => b.filter((h) => !ids.has(h.id))), 1400);
    }
    prev.current = count;
  }, [count]);
  return (
    <div className="heart-burst" aria-hidden>
      {bursts.map((h) => (
        <span key={h.id} style={{ left: `${h.x}%` }}>
          <HeartIcon filled />
        </span>
      ))}
    </div>
  );
}
