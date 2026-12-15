import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  parseMusicLink,
  SCORE_MAX,
  SCORE_MIN,
  type ClientMessage,
  type LobbyView,
  type PlaylistEntryView,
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

type NameOf = (id: string) => string;

export function GameScreen({ lobby, game, send, serverNow }: Props) {
  const isHost = lobby.hostId === lobby.you;
  const nameOf: NameOf = (id) =>
    id === lobby.you ? 'You' : (lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left');
  const phase = game.phase;
  const current =
    phase.kind === 'playing' || phase.kind === 'reveal'
      ? game.rounds.find((r) => r.index === phase.index)
      : undefined;

  return (
    <div className="game">
      <GameHeader game={game} current={current} nameOf={nameOf} />
      {phase.kind === 'choosing' &&
        (game.pickerId ? (
          <ChoosingSingle lobby={lobby} game={game} send={send} nameOf={nameOf} />
        ) : (
          <ChoosingTurns lobby={lobby} game={game} send={send} nameOf={nameOf} />
        ))}
      {current && (
        <Round
          lobby={lobby}
          game={game}
          round={current}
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

function GameHeader({
  game,
  current,
  nameOf,
}: {
  game: RateGameView;
  current: RateRoundView | undefined;
  nameOf: NameOf;
}) {
  const turns = game.settings.playlistMode === 'turns';
  const title = turns
    ? 'Everyone’s playlists'
    : (game.playlist?.name ?? `${nameOf(game.pickerId ?? '')}’s playlist`);
  return (
    <header className="game-header">
      <div>
        <p className="muted small">
          Rate the Playlist ·{' '}
          {game.settings.scoring === 'top-ratings' ? 'Top Ratings' : 'Consensus'}
        </p>
        <h1 className="game-title">{title}</h1>
      </div>
      {current && (
        <span className="pill">
          Song {current.number} of {game.totalRounds}
        </span>
      )}
    </header>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Choosing playlists
 * --------------------------------------------------------------------------------------------- */

function PlaylistForm({
  entry,
  send,
  title,
  blurb,
}: {
  entry: PlaylistEntryView | undefined;
  send: (msg: ClientMessage) => void;
  title: string;
  blurb: string;
}) {
  const [url, setUrl] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  if (entry?.status === 'ready' && !editing) {
    return (
      <section className="card">
        <h2>{title}</h2>
        <PlaylistChip playlist={entry.playlist} />
        <button className="btn ghost" onClick={() => setEditing(true)}>
          Use a different playlist
        </button>
      </section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseMusicLink(url);
    if (!parsed.ok) return setLocalError(parsed.error);
    if (parsed.link.kind !== 'playlist') {
      return setLocalError('That’s a track link. Paste a playlist.');
    }
    setLocalError(null);
    setEditing(false);
    send({ t: 'submitPlaylist', url });
  };
  const loading = entry?.status === 'loading';
  const error = localError ?? (entry?.status === 'error' && !editing ? entry.error : null);

  return (
    <form className="card" onSubmit={submit}>
      <h2>{title}</h2>
      <p className="muted">{blurb}</p>
      <input
        autoFocus
        value={url}
        placeholder="https://open.spotify.com/playlist/…"
        aria-label="Playlist link"
        onChange={(e) => setUrl(e.target.value)}
      />
      <button className="btn primary big" type="submit" disabled={!url.trim() || loading}>
        {loading ? 'Loading…' : 'Use this playlist'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function PlaylistChip({
  playlist,
}: {
  playlist: Extract<PlaylistEntryView, { status: 'ready' }>['playlist'];
}) {
  return (
    <div className="playlist-chip">
      {playlist.artworkUrl ? (
        <img src={playlist.artworkUrl} alt="" width={48} height={48} />
      ) : (
        <div className="artwork placeholder small" />
      )}
      <div className="track-text">
        <p className="track-title">{playlist.name}</p>
        <p className="muted small">{playlist.trackCount} songs</p>
      </div>
    </div>
  );
}

function ChoosingSingle({
  lobby,
  game,
  send,
  nameOf,
}: {
  lobby: LobbyView;
  game: RateGameView;
  send: (msg: ClientMessage) => void;
  nameOf: NameOf;
}) {
  const pickerId = game.pickerId!;
  const entry = game.entries[pickerId];
  if (pickerId !== lobby.you) {
    return (
      <section className="card center">
        <p>
          {entry?.status === 'loading' ? (
            <>Loading {nameOf(pickerId)}’s playlist…</>
          ) : (
            <>
              Waiting for <strong>{nameOf(pickerId)}</strong> to choose a playlist…
            </>
          )}
        </p>
      </section>
    );
  }
  return (
    <PlaylistForm
      entry={entry}
      send={send}
      title="Your playlist"
      blurb="Paste a link to a public Spotify playlist. Songs get drawn from it at random."
    />
  );
}

function ChoosingTurns({
  lobby,
  game,
  send,
  nameOf,
}: {
  lobby: LobbyView;
  game: RateGameView;
  send: (msg: ClientMessage) => void;
  nameOf: NameOf;
}) {
  const present = new Set(lobby.players.map((p) => p.id));
  const waitingOn = game.participants.filter((id) => present.has(id));
  const playing = game.participants.includes(lobby.you);
  const readyCount = waitingOn.filter((id) => game.entries[id]?.status === 'ready').length;
  const isHost = lobby.hostId === lobby.you;
  const turns = game.settings.turnsPerPlayer;

  return (
    <>
      {playing && (
        <PlaylistForm
          entry={game.entries[lobby.you]}
          send={send}
          title="Your playlist"
          blurb={`Paste a public Spotify playlist. ${turns} song${turns === 1 ? '' : 's'} from it will come up on your turn${turns === 1 ? '' : 's'}.`}
        />
      )}
      <section className="card">
        <h2>
          Ready <span className="muted">{readyCount}</span>
          <span className="muted"> / {waitingOn.length}</span>
        </h2>
        <ul className="entry-list">
          {waitingOn.map((id) => {
            const e = game.entries[id];
            return (
              <li key={id}>
                <span className={`dot ${e?.status === 'ready' ? 'on' : ''}`} aria-hidden />
                <span className="player-name">{nameOf(id)}</span>
                <span className="muted small entry-status">
                  {!e
                    ? 'Choosing…'
                    : e.status === 'loading'
                      ? 'Loading…'
                      : e.status === 'error'
                        ? 'Needs another link'
                        : e.playlist.name}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="hint">The game starts when everyone’s playlist is ready.</p>
        {isHost && readyCount > 0 && readyCount < waitingOn.length && (
          <button className="btn" onClick={() => send({ t: 'skip' })}>
            Start without the rest
          </button>
        )}
      </section>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * A song
 * --------------------------------------------------------------------------------------------- */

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
  nameOf: NameOf;
}) {
  const now = useNow(serverNow);
  const phase = game.phase;
  if (phase.kind !== 'playing' && phase.kind !== 'reveal') return null;
  const playing = phase.kind === 'playing';
  const turns = game.settings.playlistMode === 'turns';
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
        {turns && (
          <p className="owner-line">
            {round.ownerId === lobby.you ? (
              <>Your pick</>
            ) : (
              <>
                <strong>{nameOf(round.ownerId)}</strong>’s pick
              </>
            )}
          </p>
        )}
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
          {round.canRate ? (
            <>
              <h2>Your rating</h2>
              <div className="rating-pad" role="radiogroup" aria-label="Rating from 1 to 10">
                {Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, i) => i + SCORE_MIN).map(
                  (n) => (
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
                  ),
                )}
              </div>
            </>
          ) : (
            <p className="center">This one’s yours. Sit back and see what everyone thinks.</p>
          )}
          <VoteStatus lobby={lobby} game={game} round={round} nameOf={nameOf} />
        </section>
      ) : (
        <Reveal game={game} round={round} nameOf={nameOf} you={lobby.you} />
      )}
    </>
  );
}

export function ProgressBar({
  now,
  startsAt,
  endsAt,
}: {
  now: number;
  startsAt: number;
  endsAt: number;
}) {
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
  nameOf: NameOf;
}) {
  const voted = new Set(round.votedIds);
  const present = new Set(lobby.players.map((p) => p.id));
  const ownerSitsOut = game.settings.scoring === 'top-ratings';
  return (
    <ul className="vote-status" aria-label="Who has voted">
      {game.participants
        .filter((id) => present.has(id) && !(ownerSitsOut && id === round.ownerId))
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

const fmt = (n: number) => n.toFixed(1).replace(/\.0$/, '');

function Reveal({
  game,
  round,
  nameOf,
  you,
}: {
  game: RateGameView;
  round: RateRoundView;
  nameOf: NameOf;
  you: string;
}) {
  const topRatings = game.settings.scoring === 'top-ratings';
  const entries = Object.entries(round.ratings ?? {}).sort(([, a], [, b]) => b - a);
  const earned = round.points?.[round.ownerId];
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
      {topRatings && (
        <p className="earned">
          {earned == null ? (
            <>Nobody rated {round.ownerId === you ? 'your' : `${nameOf(round.ownerId)}’s`} pick.</>
          ) : (
            <>
              {round.ownerId === you ? 'You earn' : `${nameOf(round.ownerId)} earns`}{' '}
              <strong>{fmt(earned)}</strong>
            </>
          )}
        </p>
      )}
      {entries.length === 0 ? (
        <p className="muted">Nobody rated this one.</p>
      ) : (
        <ul className="reveal-list">
          {entries.map(([id, score]) => (
            <li key={id} className={id === you ? 'me' : ''}>
              <span className="player-name">{nameOf(id)}</span>
              <span className="score">{score}</span>
              {!topRatings && <span className="points">+{round.points?.[id] ?? 0}</span>}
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
  nameOf: NameOf;
  you: string;
  compact?: boolean;
}) {
  const topRatings = game.settings.scoring === 'top-ratings';
  return (
    <div className={compact ? 'standings compact' : 'standings'}>
      {compact && <p className="muted small">Standings</p>}
      {topRatings && !compact && (
        <p className="hint">Average rating your picks got from everyone else.</p>
      )}
      <ol>
        {game.ranking.map((id, i) => (
          <li key={id} className={id === you ? 'me' : ''}>
            <span className="rank">{i + 1}</span>
            <span className="player-name">{nameOf(id)}</span>
            <span className="points">{fmt(game.scores[id] ?? 0)}</span>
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
  nameOf: NameOf;
}) {
  const turns = game.settings.playlistMode === 'turns';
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
                <p className="muted small">
                  {r.track.artists.join(', ')}
                  {turns && (
                    <> · {r.ownerId === lobby.you ? 'Your' : `${nameOf(r.ownerId)}’s`} pick</>
                  )}
                </p>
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

/* ------------------------------------------------------------------------------------------------
 * Hearts
 * --------------------------------------------------------------------------------------------- */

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
