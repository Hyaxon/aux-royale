import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AWARD_BY_ID,
  isSongList,
  NOT_A_LIST,
  parseMusicLink,
  SCORE_MAX,
  SCORE_MIN,
  type Award,
  type AwardId,
  type ClientMessage,
  type LobbyView,
  type PlaylistEntryView,
  type RateGameView,
  type RateRoundView,
} from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { useNow } from '../hooks/useNow';
import { useSecondsUntil } from '../hooks/useSecondsUntil';
import { NextGame } from './NextGame';
import { NumberLine } from './NumberLine';
import { PlayerAvatar } from './PlayerAvatar';
import { OnTheTv } from './OnTheTv';
import { Scoreboard } from './Scoreboard';
import { presenceStatus, type PlayerStatus, type ScoreRow } from './scoreStatus';
import { SavedArt } from '../pages/MyPlaylists';
import { useRememberMyPlaylist } from './useRememberMyPlaylist';
import { playlistByline, playlistUrl, useSavedPlaylists } from '../profile';
import { SeedControl } from './SeedControl';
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
  useRememberMyPlaylist(game.entries[lobby.you]);

  return (
    <div
      className={`game ${phase.kind === 'results' ? '' : 'with-side'} ${lobby.tvOn ? 'tv-on' : ''}`}
    >
      <Announce text={announceRate(game, current, nameOf)} />
      <GameHeader game={game} current={current} nameOf={nameOf} you={lobby.you} />
      {phase.kind !== 'results' && (
        <Scoreboard
          rows={rateScoreRows(lobby, game, current)}
          you={lobby.you}
          nameOf={nameOf}
          note={game.settings.scoring === 'top-ratings' ? 'Average for their picks' : undefined}
        />
      )}
      <div className="game-main">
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
        {phase.kind === 'results' && (
          <Results lobby={lobby} game={game} nameOf={nameOf} send={send} />
        )}

        {isHost && phase.kind === 'results' && <NextGame lobby={lobby} send={send} />}
        {isHost && phase.kind !== 'results' && (
          <div className="host-actions">
            {(phase.kind === 'playing' || phase.kind === 'reveal') && (
              <button className="btn" onClick={() => send({ t: 'skip' })}>
                {phase.kind === 'playing' ? 'Skip to reveal' : 'Next song'}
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
function rateScoreRows(
  lobby: LobbyView,
  game: RateGameView,
  current: RateRoundView | undefined,
): ScoreRow[] {
  const phase = game.phase;
  const topRatings = game.settings.scoring === 'top-ratings';
  const status = (id: string): PlayerStatus | undefined => {
    const away = presenceStatus(lobby, id);
    if (away) return away;
    if (phase.kind === 'choosing') {
      const turns = game.settings.playlistMode === 'turns';
      if (!turns && id !== game.pickerId) return undefined;
      const entry = game.entries[id];
      if (entry?.status === 'ready') return { label: 'Ready', tone: 'done' };
      if (entry?.status === 'loading') {
        return {
          label: entry.need ? `Matching ${entry.matched ?? 0}/${entry.need}` : 'Loading',
          tone: 'waiting',
        };
      }
      return { label: 'Choosing', tone: 'waiting' };
    }
    if (phase.kind === 'playing' && current) {
      if (current.votedIds.includes(id)) return { label: 'Voted', tone: 'done' };
      return { label: 'Deciding', tone: 'waiting' };
    }
    return undefined;
  };
  return game.ranking.map((id) => {
    const earned = phase.kind === 'reveal' && !topRatings ? current?.points?.[id] : undefined;
    return {
      id,
      score: fmt(game.scores[id] ?? 0),
      delta: earned ? fmt(earned) : undefined,
      status: status(id),
    };
  });
}

function GameHeader({
  game,
  current,
  nameOf,
  you,
}: {
  you: string;
  game: RateGameView;
  current: RateRoundView | undefined;
  nameOf: NameOf;
}) {
  const turns = game.settings.playlistMode === 'turns';
  const title = turns
    ? 'Everyone’s playlists'
    : (game.playlist?.name ??
      (game.pickerId === you ? 'Your playlist' : `${nameOf(game.pickerId ?? '')}’s playlist`));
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

export function PlaylistForm({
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
  const [showAll, setShowAll] = useState(false);
  const saved = useSavedPlaylists();
  const ready = entry?.status === 'ready' ? entry.playlist : null;

  if (ready && !editing) {
    return (
      <section className="card">
        <h2>{title}</h2>
        <PlaylistChip playlist={ready} />
        <p className="muted small">Saved to your recent playlists on this device.</p>
        <div className="row">
          <button className="btn ghost" onClick={() => setEditing(true)}>
            Use a different playlist
          </button>
        </div>
      </section>
    );
  }

  const choose = (link: string) => {
    setLocalError(null);
    setEditing(false);
    send({ t: 'submitPlaylist', url: link });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseMusicLink(url);
    if (!parsed.ok) return setLocalError(parsed.error);
    if (!isSongList(parsed.link)) return setLocalError(NOT_A_LIST);
    choose(url);
  };
  const loading = entry?.status === 'loading';
  const error = localError ?? (entry?.status === 'error' && !editing ? entry.error : null);

  return (
    <form className="card" onSubmit={submit}>
      <h2>{title}</h2>
      <p className="muted">{blurb}</p>
      {saved.length > 0 && (
        <h3 className="setting-label" id="recent-playlists">
          Recent playlists
        </h3>
      )}
      {saved.length > 0 && (
        <ul className="saved-list" aria-labelledby="recent-playlists">
          {(showAll ? saved : saved.slice(0, RECENT_SHOWN)).map((p) => (
            <li key={`${p.source}:${p.id}`}>
              <button
                type="button"
                className="saved-pick"
                disabled={loading}
                onClick={() => choose(playlistUrl(p))}
              >
                <SavedArt playlist={p} />
                <span className="track-text grow">
                  <span className="track-title">{p.name}</span>
                  <span className="muted small">{playlistByline(p)}</span>
                </span>
                <span className="muted small">Use</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {saved.length > RECENT_SHOWN && (
        <button type="button" className="btn ghost tiny" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show fewer' : `Show all ${saved.length}`}
        </button>
      )}
      <input
        autoFocus={saved.length === 0}
        value={url}
        placeholder="https://open.spotify.com/playlist/…"
        aria-label="Playlist or album link"
        onChange={(e) => setUrl(e.target.value)}
      />
      <button className="btn primary big" type="submit" disabled={!url.trim() || loading}>
        {loading ? loadingLabel(entry) : 'Use this playlist'}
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
        <p className="muted small">
          {playlist.source === 'youtube'
            ? `${playlist.videoCount ?? '?'} videos · ${playlist.trackCount} songs matched for this game`
            : `${playlist.trackCount} songs`}
        </p>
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
            <>
              Loading {nameOf(pickerId)}’s playlist…
              {entry.need ? ` ${loadingLabel(entry)}` : ''}
            </>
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
      blurb="Pick a recent one or paste a public Spotify playlist, album or YouTube Music playlist. Songs get drawn from it at random."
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
          blurb={`Pick a recent one or paste a public Spotify playlist, album or YouTube Music playlist. ${turns} song${turns === 1 ? '' : 's'} from it will come up on your turn${turns === 1 ? '' : 's'}.`}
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
                <PlayerAvatar id={id} />
                <span className="player-name">{nameOf(id)}</span>
                <span className="muted small entry-status">
                  {!e
                    ? 'Choosing…'
                    : e.status === 'loading'
                      ? loadingLabel(e)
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
  // Changes exactly on each second, in step with the count-in clicks.
  const startIn = useSecondsUntil(
    game.phase.kind === 'playing' ? game.phase.startsAt : 0,
    serverNow,
  );
  const phase = game.phase;
  if (phase.kind !== 'playing' && phase.kind !== 'reveal') return null;
  const playing = phase.kind === 'playing';
  const turns = game.settings.playlistMode === 'turns';
  const { track } = round;
  const myScore = round.mine?.score ?? null;
  const myHeart = round.mine?.heart ?? false;

  const remaining = playing
    ? startIn > 0
      ? `Starting in ${startIn}`
      : `${Math.max(0, Math.ceil((phase.endsAt - now) / 1000))}s left`
    : `Next in ${Math.max(0, Math.ceil((phase.until - now) / 1000))}s`;

  const heart = (
    <HeartButton
      on={myHeart}
      count={round.heartIds.length}
      onToggle={() => send({ t: 'heart', index: round.index, on: !myHeart })}
    />
  );
  if (lobby.tvOn && !playing) return <OnTheTv>The ratings are up on the TV.</OnTheTv>;

  return (
    <>
      {!lobby.tvOn && (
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
            {heart}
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
          <HeartBurst count={round.heartIds.length} />
        </section>
      )}

      {playing ? (
        <section className="card">
          {round.canRate ? (
            <>
              <div className="rating-head">
                <h2>Your rating</h2>
                {lobby.tvOn && heart}
              </div>
              {round.unscoredId === lobby.you && (
                <p className="hint">
                  {turns ? 'Your pick' : 'Your playlist'}. Rate it anyway if you like: it won’t
                  score.
                </p>
              )}
              <div
                className="rating-pad"
                role="radiogroup"
                aria-label="Rating from 1 to 10"
                onKeyDown={radioGroupKeys}
              >
                {Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, i) => i + SCORE_MIN).map(
                  (n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={myScore === n}
                      tabIndex={rovingTabIndex(myScore === n, myScore != null, n === SCORE_MIN)}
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
            <p className="center">You joined after this game started, so sit back and listen.</p>
          )}
        </section>
      ) : (
        <RateReveal game={game} round={round} nameOf={nameOf} you={lobby.you} />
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

const fmt = (n: number) => n.toFixed(1).replace(/\.0$/, '');

/** What everyone gave the song. On the TV the scoreboard beside it already lists the points. */
export function RateReveal({
  game,
  round,
  nameOf,
  you,
  onTv = false,
}: {
  onTv?: boolean;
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
        <NumberLine
          ratings={round.ratings ?? {}}
          mean={round.mean}
          unscoredId={round.unscoredId}
          nameOf={nameOf}
        />
      )}
      {!onTv && entries.length > 0 && (
        <ul className="reveal-list">
          {entries.map(([id, score]) => (
            <li key={id} className={id === you ? 'me' : ''}>
              <PlayerAvatar id={id} />
              <span className="player-name">
                {nameOf(id)}
                {id === round.ownerId && (
                  <span className="muted small">
                    {' '}
                    · {game.settings.playlistMode === 'turns' ? 'own pick' : 'picked the playlist'}
                  </span>
                )}
              </span>
              <span className="score">{score}</span>
              {!topRatings && <span className="points">+{round.points?.[id] ?? 0}</span>}
            </li>
          ))}
        </ul>
      )}
      {round.awards && round.awards.length > 0 && (
        <AwardChips awards={round.awards} nameOf={nameOf} />
      )}
      {game.streaks && <Streaks streaks={game.streaks} nameOf={nameOf} />}
    </section>
  );
}

function Standings({ game, nameOf, you }: { game: RateGameView; nameOf: NameOf; you: string }) {
  const topRatings = game.settings.scoring === 'top-ratings';
  return (
    <div className="standings">
      {topRatings && <p className="hint">Average rating your picks got from everyone else.</p>}
      <ol>
        {game.ranking.map((id, i) => (
          <li key={id} className={id === you ? 'me' : ''}>
            <span className="rank">{i + 1}</span>
            <PlayerAvatar id={id} />
            <span className="player-name">{nameOf(id)}</span>
            <span className="points">{fmt(game.scores[id] ?? 0)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The songs played, best first. */
export function SongRatings({
  game,
  nameOf,
  you,
  limit,
}: {
  game: RateGameView;
  nameOf: NameOf;
  you: string;
  limit?: number;
}) {
  const turns = game.settings.playlistMode === 'turns';
  const songs = [...game.rounds].sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1)).slice(0, limit);
  return (
    <ol className="song-results">
      {songs.map((r) => (
        <li key={r.index}>
          <div className="track-text">
            <p className="track-title">{r.track.title}</p>
            <p className="muted small">
              {r.track.artists.join(', ')}
              {turns && <> · {r.ownerId === you ? 'Your' : `${nameOf(r.ownerId)}’s`} pick</>}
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
  );
}

function Results({
  lobby,
  game,
  nameOf,
  send,
}: {
  lobby: LobbyView;
  game: RateGameView;
  nameOf: NameOf;
  send: (msg: ClientMessage) => void;
}) {
  return (
    <>
      <section className="card final-standings">
        <h2>Final standings</h2>
        <Standings game={game} nameOf={nameOf} you={lobby.you} />
      </section>
      {game.streaks && <AwardsSummary game={game} nameOf={nameOf} />}
      <section className="card">
        <h2>The songs</h2>
        <SongRatings game={game} nameOf={nameOf} you={lobby.you} />
        <SeedControl lobby={lobby} gameSeed={game.seed} send={send} />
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
      {/* Always takes its space, so the button doesn't grow when the first heart arrives. */}
      <span className="heart-count" aria-hidden={count === 0}>
        {count > 0 ? count : ''}
      </span>
    </button>
  );
}

/** Floats a heart up the card each time someone hearts the current song. */
export function HeartBurst({ count }: { count: number }) {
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

/* ------------------------------------------------------------------------------------------------
 * Consensus bonus awards
 * --------------------------------------------------------------------------------------------- */

const joinNames = (ids: string[], nameOf: NameOf) => {
  const names = ids.map(nameOf);
  return names.length <= 2
    ? names.join(' & ')
    : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`;
};

function AwardChips({ awards, nameOf }: { awards: Award[]; nameOf: NameOf }) {
  return (
    <ul className="award-chips" aria-label="Awards on this song">
      {awards.map((a, i) => (
        <li key={`${a.id}-${i}`} className="award-chip" title={AWARD_BY_ID[a.id].description}>
          <span className="award-name">{AWARD_BY_ID[a.id].name}</span>
          <span>{joinNames(a.playerIds, nameOf)}</span>
          <span className="points">+{a.bonus}</span>
        </li>
      ))}
    </ul>
  );
}

/** Streaks still running, so people can see one building. */
function Streaks({
  streaks,
  nameOf,
}: {
  streaks: NonNullable<RateGameView['streaks']>;
  nameOf: NameOf;
}) {
  const pulse = Object.entries(streaks.pulse);
  if (pulse.length === 0 && streaks.sync.length === 0) return null;
  return (
    <p className="streaks muted small">
      {pulse.map(([id, n]) => (
        <span key={id}>
          {AWARD_BY_ID['on-the-pulse'].name}: {nameOf(id)} ×{n}
        </span>
      ))}
      {streaks.sync.map((s) => (
        <span key={s.ids.join()}>
          {AWARD_BY_ID['in-sync'].name}: {joinNames(s.ids, nameOf)} ×{s.count}
        </span>
      ))}
    </p>
  );
}

/** Results: every award handed out, with how many times each player won it. */
export function AwardsSummary({ game, nameOf }: { game: RateGameView; nameOf: NameOf }) {
  const tally = new Map<AwardId, Map<string, number>>();
  for (const round of game.rounds) {
    for (const a of round.awards ?? []) {
      const byPlayer = tally.get(a.id) ?? new Map<string, number>();
      for (const id of a.playerIds) byPlayer.set(id, (byPlayer.get(id) ?? 0) + 1);
      tally.set(a.id, byPlayer);
    }
  }
  if (tally.size === 0) return null;
  return (
    <section className="card">
      <h2>Awards</h2>
      <ul className="awards-summary">
        {[...tally].map(([id, byPlayer]) => (
          <li key={id}>
            <p className="award-name" title={AWARD_BY_ID[id].description}>
              {AWARD_BY_ID[id].name} <span className="muted small">+{AWARD_BY_ID[id].bonus}</span>
            </p>
            <p className="muted small">{AWARD_BY_ID[id].description}</p>
            <p>
              {[...byPlayer]
                .sort(([, a], [, b]) => b - a)
                .map(([pid, n]) => `${nameOf(pid)}${n > 1 ? ` ×${n}` : ''}`)
                .join(', ')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Screen-reader announcements
 * --------------------------------------------------------------------------------------------- */

/** A polite live region: screen readers read it out whenever the text changes. */
export function Announce({ text }: { text: string }) {
  return (
    <p className="sr-only" role="status" aria-live="polite">
      {text}
    </p>
  );
}

const byline = (track: { title: string; artists: string[] }) =>
  track.artists.length ? `${track.title} by ${track.artists.join(', ')}` : track.title;

function announceRate(game: RateGameView, current: RateRoundView | undefined, nameOf: NameOf) {
  const phase = game.phase;
  if (phase.kind === 'playing' && current) {
    return `Song ${current.number} of ${game.totalRounds}: ${byline(current.track)}.`;
  }
  if (phase.kind === 'reveal' && current) {
    const awards = (current.awards ?? [])
      .map((a) => `${AWARD_BY_ID[a.id].name}: ${a.playerIds.map(nameOf).join(' and ')}`)
      .join('. ');
    const mean = current.mean == null ? 'No ratings.' : `Average ${current.mean.toFixed(1)}.`;
    return `Ratings are in. ${mean}${awards ? ` ${awards}.` : ''}`;
  }
  if (phase.kind === 'results' && game.ranking[0]) {
    const top = nameOf(game.ranking[0]);
    return `Game over. ${top === 'You' ? 'You win' : `${top} wins`}.`;
  }
  return '';
}

/** YouTube playlists are matched to Spotify in steps, so show how far along they are. */
function loadingLabel(e: Extract<PlaylistEntryView, { status: 'loading' }>): string {
  return e.need ? `Matching songs… ${e.matched ?? 0}/${e.need}` : 'Loading…';
}

/** Recent playlists shown on the link screen before "Show all". */
const RECENT_SHOWN = 5;
