import { useEffect, useState, type FormEvent } from 'react';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import {
  parseMusicLink,
  type ClientMessage,
  type LobbyView,
  type Track,
  type WhoGameView,
  type WhoRoundView,
} from '@aux-royale/shared';
import { useNow } from '../hooks/useNow';
import { useSecondsUntil } from '../hooks/useSecondsUntil';
import { NextGame } from './NextGame';
import { PlayerAvatar } from './PlayerAvatar';
import { OnTheTv } from './OnTheTv';
import { Scoreboard } from './Scoreboard';
import { presenceStatus, type PlayerStatus, type ScoreRow } from './scoreStatus';
import { SongPlayer } from '../player/SongPlayer';
import { SeedControl } from './SeedControl';
import { Announce, ProgressBar } from './GameScreen';

interface Props {
  lobby: LobbyView;
  game: WhoGameView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
}

type NameOf = (id: string) => string;

export function WhoScreen({ lobby, game, send, serverNow }: Props) {
  const isHost = lobby.hostId === lobby.you;
  const nameOf: NameOf = (id) =>
    id === lobby.you ? 'You' : (lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left');
  const phase = game.phase;
  const current =
    phase.kind === 'playing' || phase.kind === 'reveal' ? game.rounds[phase.index] : undefined;

  return (
    <div
      className={`game ${phase.kind === 'results' ? '' : 'with-side'} ${lobby.tvOn ? 'tv-on' : ''}`}
    >
      <Announce text={announceWho(game, current, nameOf)} />
      <header className="game-header">
        <div>
          <p className="muted small">Who Picked It?</p>
          <h1 className="game-title">
            {phase.kind === 'submitting'
              ? 'Pick your songs'
              : phase.kind === 'results'
                ? 'Results'
                : 'Whose song is this?'}
          </h1>
        </div>
        {current && (
          <span className="pill">
            Song {current.index + 1} of {game.totalRounds}
          </span>
        )}
      </header>
      {phase.kind !== 'results' && (
        <Scoreboard rows={whoScoreRows(lobby, game, current)} you={lobby.you} nameOf={nameOf} />
      )}
      <div className="game-main">
        {phase.kind === 'submitting' && (
          <Submitting lobby={lobby} game={game} send={send} nameOf={nameOf} />
        )}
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
        {phase.kind === 'results' && (
          <Results lobby={lobby} game={game} nameOf={nameOf} send={send} />
        )}

        {isHost && phase.kind === 'results' && <NextGame lobby={lobby} send={send} />}
        {isHost && phase.kind !== 'results' && (
          <div className="host-actions">
            {(phase.kind === 'playing' || phase.kind === 'reveal') && (
              <button className="btn" onClick={() => send({ t: 'skip' })}>
                {phase.kind === 'playing' && game.settings.revealAt !== 'end'
                  ? 'Skip to reveal'
                  : 'Next song'}
              </button>
            )}
            <button className="btn ghost" onClick={() => send({ t: 'endGame' })}>
              End game
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Scoreboard rows: standings order, plus what everyone's doing in this phase. */
function whoScoreRows(
  lobby: LobbyView,
  game: WhoGameView,
  current: WhoRoundView | undefined,
): ScoreRow[] {
  const phase = game.phase;
  const status = (id: string): PlayerStatus | undefined => {
    const away = presenceStatus(lobby, id);
    if (away) return away;
    if (phase.kind === 'submitting') {
      return game.lockedIn.includes(id)
        ? { label: 'Locked in', tone: 'done' }
        : { label: 'Picking', tone: 'waiting' };
    }
    if (phase.kind === 'playing' && current) {
      return current.votedIds.includes(id)
        ? { label: 'Guessed', tone: 'done' }
        : { label: 'Deciding', tone: 'waiting' };
    }
    return undefined;
  };
  // Revealing at the end: scores stay hidden until the results.
  const hidden = game.settings.revealAt === 'end' && phase.kind !== 'results';
  return game.ranking.map((id) => {
    const earned = phase.kind === 'reveal' ? current?.score?.points[id] : undefined;
    return {
      id,
      score: hidden ? '–' : String(game.scores[id] ?? 0),
      delta: earned ? String(earned) : undefined,
      status: status(id),
    };
  });
}

/* ------------------------------------------------------------------------------------------------
 * Submitting
 * --------------------------------------------------------------------------------------------- */

const SEARCH_DEBOUNCE_MS = 350;

/** Debounced Spotify search through the Worker. */
function useTrackSearch(query: string) {
  const [results, setResults] = useState<Track[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'limited'>('idle');
  const q = query.trim();
  // Short queries and pasted links don't search.
  const active = q.length >= 2 && !parseMusicLink(q).ok;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then(async (r) => ({ status: r.status, body: (await r.json()) as { tracks?: Track[] } }))
        .then(({ status, body }) => {
          setResults(body.tracks ?? []);
          setState(body.tracks ? 'idle' : status === 429 ? 'limited' : 'error');
        })
        .catch((e: unknown) => {
          if ((e as Error).name !== 'AbortError') setState('error');
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, active]);
  return active ? { results, state } : { results: [], state: 'idle' as const };
}

function TrackRow({ track, children }: { track: Track; children?: React.ReactNode }) {
  return (
    <li className="track-row">
      {track.artworkUrl ? (
        <img src={track.artworkUrl} alt="" width={40} height={40} />
      ) : (
        <div className="artwork placeholder tiny" />
      )}
      <div className="track-text">
        <p className="track-title">{track.title}</p>
        <p className="muted small">{track.artists.join(', ')}</p>
      </div>
      {children}
    </li>
  );
}

/** What the song picker needs: Who Picked It?, or Battle of the Bangers' pick-songs mode. */
export interface PickingView {
  settings: { picksPerPlayer: number };
  participants: string[];
  myPicks: Track[];
  lockedIn: string[];
  pickCounts: Record<string, number>;
}

export function Submitting({
  lobby,
  game,
  send,
  nameOf,
  intro,
}: {
  lobby: LobbyView;
  game: PickingView;
  send: (msg: ClientMessage) => void;
  nameOf: NameOf;
  /** Shown before the first pick. */
  intro?: string;
}) {
  const n = game.settings.picksPerPlayer;
  const playing = game.participants.includes(lobby.you);
  const mine = game.myPicks;
  const locked = game.lockedIn.includes(lobby.you);
  const full = mine.length >= n;
  const [query, setQuery] = useState('');
  const { results, state } = useTrackSearch(query);
  const [adding, setAdding] = useState<string | null>(null);
  const isLink = parseMusicLink(query.trim());

  // "Adding…" lasts until the pick shows up, or a few seconds if the server refused it.
  const pending = adding && !mine.some((t) => t.id === adding) ? adding : null;
  useEffect(() => {
    if (!adding) return;
    const t = setTimeout(() => setAdding(null), 5000);
    return () => clearTimeout(t);
  }, [adding]);

  const add = (url: string, id: string) => {
    setAdding(id);
    send({ t: 'addPick', url });
  };
  const submitLink = (e: FormEvent) => {
    e.preventDefault();
    if (!isLink.ok || isLink.link.kind !== 'track') return;
    add(query.trim(), isLink.link.id);
    setQuery('');
  };

  const present = new Set(lobby.players.map((p) => p.id));
  const others = game.participants.filter((id) => present.has(id));
  const isHost = lobby.hostId === lobby.you;
  const anyPicks = Object.values(game.pickCounts).some((c) => c > 0);
  const allLocked = others.every((id) => game.lockedIn.includes(id));

  return (
    <>
      {playing && (
        <section className="card">
          <div className="reveal-head">
            <h2>Your picks</h2>
            <span className="muted">
              {mine.length} / {n}
            </span>
          </div>
          {mine.length === 0 ? (
            <p className="muted">
              {intro ??
                `Choose ${n} song${n === 1 ? '' : 's'}. Only you can see them. Some of them will play, and everyone tries to guess they’re yours.`}
            </p>
          ) : (
            <ul className="track-list">
              {mine.map((t) => (
                <TrackRow key={t.id} track={t}>
                  {!locked && (
                    <button
                      className="btn ghost small-btn"
                      aria-label={`Remove ${t.title}`}
                      onClick={() => send({ t: 'removePick', trackId: t.id })}
                    >
                      Remove
                    </button>
                  )}
                </TrackRow>
              ))}
            </ul>
          )}

          {!locked && !full && (
            <form className="search" onSubmit={submitLink}>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Spotify or paste a song link"
                aria-label="Search for a song"
              />
              {isLink.ok && isLink.link.kind === 'track' && (
                <button className="btn primary" type="submit">
                  Add this song
                </button>
              )}
              {isLink.ok && isLink.link.kind !== 'track' && (
                <p className="error">That’s a playlist. Paste a link to a single song.</p>
              )}
              {state === 'loading' && <p className="muted small">Searching…</p>}
              {state === 'error' && <p className="error">Search isn’t working right now.</p>}
              {state === 'limited' && (
                <p className="error">Lots of searching going on. Give it a few seconds.</p>
              )}
              {results.length > 0 && (
                <ul className="track-list results">
                  {results.map((t) => {
                    const already = mine.some((m) => m.id === t.id);
                    return (
                      <TrackRow key={t.id} track={t}>
                        <button
                          className="btn small-btn"
                          disabled={already || pending !== null}
                          onClick={() => add(`spotify:track:${t.id}`, t.id)}
                        >
                          {already ? 'Added' : pending === t.id ? 'Adding…' : 'Add'}
                        </button>
                      </TrackRow>
                    );
                  })}
                </ul>
              )}
            </form>
          )}

          {full && (
            <button
              className={`btn big ${locked ? '' : 'primary'}`}
              onClick={() => send({ t: 'lockIn', locked: !locked })}
            >
              {locked ? 'Change my picks' : 'Lock in'}
            </button>
          )}
        </section>
      )}

      <section className="card">
        <h2>
          Locked in{' '}
          <span className="muted">{game.lockedIn.filter((id) => present.has(id)).length}</span>
          <span className="muted"> / {others.length}</span>
        </h2>
        <ul className="entry-list">
          {others.map((id) => {
            const done = game.lockedIn.includes(id);
            return (
              <li key={id}>
                <span className={`dot ${done ? 'on' : ''}`} aria-hidden />
                <PlayerAvatar id={id} />
                <span className="player-name">{nameOf(id)}</span>
                <span className="muted small entry-status">
                  {done ? 'Locked in' : `${game.pickCounts[id] ?? 0} / ${n}`}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="hint">The game starts when everyone has locked in.</p>
        {isHost && anyPicks && !allLocked && (
          <button className="btn" onClick={() => send({ t: 'skip' })}>
            Start with what we’ve got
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
  game: WhoGameView;
  round: WhoRoundView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
  nameOf: NameOf;
}) {
  const now = useNow(serverNow);
  // Changes exactly on each second, in step with the count-in clicks.
  const startIn = useSecondsUntil(
    game.phase.kind === 'playing' ? game.phase.startsAt : 0,
    serverNow,
  );
  const phase = game.phase;
  if (phase.kind !== 'playing' && phase.kind !== 'reveal') return null;
  const playing = phase.kind === 'playing';
  const { track } = round;
  const remaining = playing
    ? startIn > 0
      ? `Starting in ${startIn}`
      : `${Math.max(0, Math.ceil((phase.endsAt - now) / 1000))}s left`
    : `Next in ${Math.max(0, Math.ceil((phase.until - now) / 1000))}s`;

  if (lobby.tvOn && !playing) return <OnTheTv>The answer’s up on the TV.</OnTheTv>;

  return (
    <>
      {!lobby.tvOn && (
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
          </div>
          {/* Stays after the song (full), so the card doesn't jump when the round ends. */}
          {playing ? (
            <ProgressBar now={now} startsAt={phase.startsAt} endsAt={phase.endsAt} />
          ) : (
            <ProgressBar now={1} startsAt={0} endsAt={1} />
          )}
          <SongPlayer
            key={round.index}
            track={track}
            startsAt={playing ? phase.startsAt : 0}
            endsAt={playing ? phase.endsAt : 0}
            serverNow={serverNow}
            active={playing}
          />
        </section>
      )}

      {playing ? (
        <section className="card">
          <h2>Who picked it?</h2>
          {game.settings.revealAt === 'end' && (
            <p className="hint">
              No reveals until the end. You can change your guess while it plays.
            </p>
          )}
          {round.mine && (
            <p className="hint">This one’s yours. Guess someone else to throw people off.</p>
          )}
          <div
            className="guess-grid"
            role="radiogroup"
            aria-label="Who picked this song"
            onKeyDown={radioGroupKeys}
          >
            {game.suspects
              .filter((id) => id !== lobby.you)
              .map((id, i) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={round.myGuess === id}
                  tabIndex={rovingTabIndex(round.myGuess === id, round.myGuess != null, i === 0)}
                  className={round.myGuess === id ? 'on' : ''}
                  onClick={() => send({ t: 'vote', index: round.index, guessId: id })}
                >
                  {nameOf(id)}
                </button>
              ))}
          </div>
        </section>
      ) : (
        <WhoReveal round={round} nameOf={nameOf} you={lobby.you} />
      )}
    </>
  );
}

export function WhoReveal({
  round,
  nameOf,
  you,
}: {
  round: WhoRoundView;
  nameOf: NameOf;
  you: string;
}) {
  if (!round.pickerId || !round.score) return null;
  const { score } = round;
  const picker = round.pickerId;
  const guesses = Object.entries(round.guesses ?? {}).filter(([voter]) => voter !== picker);
  const pickerPts = score.points[picker] ?? 0;
  return (
    <section className={`card reveal-card ${score.undetected ? 'undetected' : ''}`}>
      <p className="muted small">Picked by</p>
      <p className="picker-name" key={round.index}>
        {nameOf(picker)}
      </p>
      {score.undetected ? (
        <p className="undetected-note">
          Nobody saw it coming. <strong>+{pickerPts}</strong> for{' '}
          {picker === you ? 'you' : nameOf(picker)}
        </p>
      ) : (
        pickerPts > 0 && (
          <p className="muted">
            {picker === you ? 'You' : nameOf(picker)} fooled {score.fooled.length}{' '}
            {score.fooled.length === 1 ? 'player' : 'players'}: +{pickerPts}
          </p>
        )
      )}
      {guesses.length > 0 && (
        <ul className="reveal-list">
          {guesses.map(([voter, guess]) => {
            const right = guess === picker;
            return (
              <li key={voter} className={voter === you ? 'me' : ''}>
                <PlayerAvatar id={voter} />
                <span className="player-name">{nameOf(voter)}</span>
                <span className="muted small">
                  guessed {guess === voter ? 'themselves' : nameOf(guess)}
                </span>
                <span className={right ? 'points' : 'miss'}>{right ? '+1' : '✗'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Standings({ game, nameOf, you }: { game: WhoGameView; nameOf: NameOf; you: string }) {
  return (
    <div className="standings">
      <ol>
        {game.ranking.map((id, i) => (
          <li key={id} className={id === you ? 'me' : ''}>
            <span className="rank">{i + 1}</span>
            <PlayerAvatar id={id} />
            <span className="player-name">{nameOf(id)}</span>
            <span className="points">{game.scores[id] ?? 0}</span>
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
  send,
}: {
  lobby: LobbyView;
  game: WhoGameView;
  nameOf: NameOf;
  send: (msg: ClientMessage) => void;
}) {
  const played = new Set(game.rounds.map((r) => r.track.id));
  return (
    <>
      <section className="card final-standings">
        <h2>Final standings</h2>
        <Standings game={game} nameOf={nameOf} you={lobby.you} />
      </section>
      {game.settings.revealAt === 'end' && (
        <SongBySong game={game} nameOf={nameOf} you={lobby.you} />
      )}
      <section className="card">
        <h2>{game.settings.revealUnplayed === false ? 'Songs played' : 'Everyone’s picks'}</h2>
        {game.ranking
          .filter((id) => (game.allPicks?.[id]?.length ?? 0) > 0)
          .map((id) => (
            <div key={id} className="picks-group">
              <p className="picks-owner">
                {nameOf(id)}{' '}
                <span className="muted small">
                  {game.playedCounts?.[id] ?? 0} of{' '}
                  {game.pickCounts[id] ?? game.allPicks?.[id]?.length ?? 0} played
                </span>
              </p>
              <ul className="track-list">
                {game.allPicks?.[id]?.map((t) => (
                  <TrackRow key={t.id} track={t}>
                    {!played.has(t.id) && <span className="muted small">Not played</span>}
                  </TrackRow>
                ))}
              </ul>
            </div>
          ))}
        <SeedControl lobby={lobby} gameSeed={game.seed} send={send} />
      </section>
    </>
  );
}

/** Revealing at the end: the reveal for every song at once, in play order. */
export function SongBySong({
  game,
  nameOf,
  you,
}: {
  game: WhoGameView;
  nameOf: NameOf;
  you: string;
}) {
  const name = (id: string) => (id === you ? 'You' : nameOf(id));
  return (
    <section className="card">
      <h2>Song by song</h2>
      <ul className="track-list">
        {game.rounds.map((r) => {
          if (!r.pickerId || !r.score) return null;
          const { correct, undetected } = r.score;
          const pts = r.score.points[r.pickerId] ?? 0;
          const outcome = undetected
            ? 'Nobody guessed it'
            : correct.length === 0
              ? 'No one got it'
              : `${correct.map(name).join(', ')} got it`;
          return (
            <TrackRow key={r.index} track={r.track}>
              <span className="song-by-song">
                <strong>{name(r.pickerId)}</strong>
                <span className="muted small">
                  {outcome}
                  {pts > 0 ? ` · +${pts}` : ''}
                </span>
              </span>
            </TrackRow>
          );
        })}
      </ul>
    </section>
  );
}

function announceWho(game: WhoGameView, current: WhoRoundView | undefined, nameOf: NameOf) {
  const phase = game.phase;
  if (phase.kind === 'playing' && current) {
    return `Song ${current.index + 1} of ${game.totalRounds}: ${current.track.title}. Who picked it?`;
  }
  if (phase.kind === 'reveal' && current?.pickerId) {
    const who = nameOf(current.pickerId);
    return `${who} picked it.${current.score?.undetected ? ' Nobody guessed it.' : ''}`;
  }
  if (phase.kind === 'results' && game.ranking[0]) {
    const top = nameOf(game.ranking[0]);
    return `Game over. ${top === 'You' ? 'You win' : `${top} wins`}.`;
  }
  return '';
}
