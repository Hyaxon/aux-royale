import { useState } from 'react';
import {
  roundName,
  type BracketGameView,
  type LobbyView,
  type RateGameView,
  type Track,
  type WhoGameView,
} from '@aux-royale/shared';
import { ProgressBar } from '../game/GameScreen';
import { PlayerAvatar, PlayersProvider } from '../game/PlayerAvatar';
import { useLobby } from '../hooks/useLobby';
import { useNow } from '../hooks/useNow';
import { useSecondsUntil } from '../hooks/useSecondsUntil';
import { unlockAudio } from '../player/audio';
import { SongPlayer } from '../player/SongPlayer';
import { navigate } from '../router';

/**
 * TV mode: a screen for the room (TV, laptop, projector) that shows the game big and plays the
 * music, while everyone plays on their phones. It watches without a seat, so it only ever sees
 * what every player can see.
 */
export function TvPage({ code }: { code: string }) {
  const [started, setStarted] = useState(false);
  const { status, lobby, serverNow } = useLobby(code, 'TV', true);

  if (status.kind === 'closed') {
    return (
      <main className="tv tv-center">
        <p className="tv-message">This lobby has closed.</p>
        <button className="btn" onClick={() => navigate('/')}>
          Back to home
        </button>
      </main>
    );
  }

  if (!started) {
    return (
      <main className="tv tv-center">
        <p className="tv-kicker">Aux Royale · TV mode</p>
        <h1 className="tv-title">Lobby {code}</h1>
        <p className="tv-message">
          Shows the game big and plays the music. Everyone plays on their phones.
        </p>
        <button
          className="btn primary big"
          onClick={() => {
            // This tap lets the browser play sound; fullscreen is a bonus where allowed.
            unlockAudio();
            void document.documentElement.requestFullscreen?.().catch(() => {});
            setStarted(true);
          }}
        >
          Start TV mode
        </button>
      </main>
    );
  }

  if (!lobby) {
    return (
      <main className="tv tv-center">
        <p className="tv-message">Connecting…</p>
      </main>
    );
  }

  return (
    <PlayersProvider players={lobby.players}>
      <main className="tv">
        <TvTop code={code} />
        <TvBody lobby={lobby} serverNow={serverNow} />
      </main>
    </PlayersProvider>
  );
}

function TvTop({ code }: { code: string }) {
  return (
    <header className="tv-top">
      <span className="tv-brand">Aux Royale</span>
      <span className="tv-join">
        Join at {location.host}/<strong>{code}</strong>
      </span>
    </header>
  );
}

type NameOf = (id: string) => string;

const GAME_NAMES: Record<LobbyView['gameType'], string> = {
  'rate-playlist': 'Rate the Playlist',
  'who-picked': 'Who Picked It?',
  bracket: 'Battle of the Bangers',
};

function TvBody({ lobby, serverNow }: { lobby: LobbyView; serverNow: () => number }) {
  const nameOf: NameOf = (id) => lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left';
  const game = lobby.game;
  if (!game) {
    return (
      <section className="tv-stage tv-center">
        <p className="tv-kicker">{GAME_NAMES[lobby.gameType]}</p>
        <h1 className="tv-title">Waiting for the host to start</h1>
        <PlayerGrid ids={lobby.players.map((p) => p.id)} nameOf={nameOf} />
      </section>
    );
  }
  if (game.type === 'rate-playlist')
    return <TvRate game={game} nameOf={nameOf} serverNow={serverNow} />;
  if (game.type === 'who-picked')
    return <TvWho game={game} nameOf={nameOf} serverNow={serverNow} />;
  return <TvBracket game={game} nameOf={nameOf} serverNow={serverNow} />;
}

/* ------------------------------------------------------------------------------------------------
 * Pieces
 * --------------------------------------------------------------------------------------------- */

function PlayerGrid({
  ids,
  nameOf,
  done,
}: {
  ids: string[];
  nameOf: NameOf;
  /** Who's finished (voted, ready…): shown highlighted. */
  done?: (id: string) => boolean;
}) {
  return (
    <ul className="tv-players">
      {ids.map((id) => (
        <li key={id} className={done?.(id) ? 'done' : done ? 'waiting' : ''}>
          <PlayerAvatar id={id} />
          <span>{nameOf(id)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Big song: art, title, artist, countdown or progress, and the music. */
function TvSong({
  track,
  kicker,
  playing,
  serverNow,
  children,
}: {
  track: Track;
  kicker: string;
  playing: { startsAt: number; endsAt: number } | null;
  serverNow: () => number;
  children?: React.ReactNode;
}) {
  const now = useNow(serverNow);
  const startIn = useSecondsUntil(playing?.startsAt ?? 0, serverNow);
  return (
    <section className="tv-stage">
      <div className="tv-song">
        {track.artworkUrl ? (
          <img className="tv-art" src={track.artworkUrl} alt="" />
        ) : (
          <div className="tv-art placeholder" />
        )}
        <div className="tv-song-text">
          <p className="tv-kicker">{kicker}</p>
          <h1 className="tv-title">{track.title}</h1>
          <p className="tv-artist">{track.artists.join(', ')}</p>
          {playing && startIn > 0 && <p className="tv-countdown">Starting in {startIn}</p>}
        </div>
      </div>
      {playing ? (
        <ProgressBar now={now} startsAt={playing.startsAt} endsAt={playing.endsAt} />
      ) : (
        <ProgressBar now={1} startsAt={0} endsAt={1} />
      )}
      <SongPlayer
        track={track}
        startsAt={playing?.startsAt ?? 0}
        endsAt={playing?.endsAt ?? 0}
        serverNow={serverNow}
        active={playing !== null}
      />
      {children}
    </section>
  );
}

function Standings({
  ranking,
  scores,
  nameOf,
  title = 'Final standings',
}: {
  ranking: string[];
  scores: Record<string, number | string>;
  nameOf: NameOf;
  title?: string;
}) {
  return (
    <section className="tv-stage">
      <h1 className="tv-title">{title}</h1>
      <ol className="tv-standings">
        {ranking.map((id, i) => (
          <li key={id}>
            <span className="tv-rank">{i + 1}</span>
            <PlayerAvatar id={id} />
            <span className="tv-name">{nameOf(id)}</span>
            <span className="tv-score">{scores[id] ?? 0}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Collecting({
  title,
  ids,
  ready,
  nameOf,
}: {
  title: string;
  ids: string[];
  ready: (id: string) => boolean;
  nameOf: NameOf;
}) {
  return (
    <section className="tv-stage tv-center">
      <h1 className="tv-title">{title}</h1>
      <p className="tv-message">
        {ids.filter(ready).length} of {ids.length} ready
      </p>
      <PlayerGrid ids={ids} nameOf={nameOf} done={ready} />
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Games
 * --------------------------------------------------------------------------------------------- */

function TvRate({
  game,
  nameOf,
  serverNow,
}: {
  game: RateGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  if (p.kind === 'choosing') {
    const ids = game.pickerId ? [game.pickerId] : game.participants;
    return (
      <Collecting
        title={
          game.pickerId ? `${nameOf(game.pickerId)} is choosing a playlist` : 'Choosing playlists'
        }
        ids={ids}
        ready={(id) => game.entries[id]?.status === 'ready'}
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    return <Standings ranking={game.ranking} scores={game.scores} nameOf={nameOf} />;
  }
  const round = game.rounds.find((r) => r.index === p.index);
  if (!round) return null;
  const playing = p.kind === 'playing' ? { startsAt: p.startsAt, endsAt: p.endsAt } : null;
  const kicker =
    game.settings.playlistMode === 'turns'
      ? `Song ${round.index + 1} of ${game.totalRounds} · ${nameOf(round.ownerId)}’s pick`
      : `Song ${round.index + 1} of ${game.totalRounds}`;
  return (
    <TvSong
      key={round.index}
      track={round.track}
      kicker={kicker}
      playing={playing}
      serverNow={serverNow}
    >
      {p.kind === 'reveal' && round.ratings ? (
        <div className="tv-reveal">
          <p className="tv-big">{round.mean?.toFixed(1) ?? '–'}</p>
          <p className="tv-message">average</p>
          <ul className="tv-ratings">
            {Object.entries(round.ratings)
              .sort((a, b) => b[1] - a[1])
              .map(([id, score]) => (
                <li key={id}>
                  <PlayerAvatar id={id} />
                  <span>{nameOf(id)}</span>
                  <strong>{score}</strong>
                </li>
              ))}
          </ul>
        </div>
      ) : (
        <PlayerGrid
          ids={game.participants}
          nameOf={nameOf}
          done={(id) => round.votedIds.includes(id)}
        />
      )}
    </TvSong>
  );
}

function TvWho({
  game,
  nameOf,
  serverNow,
}: {
  game: WhoGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  if (p.kind === 'submitting') {
    return (
      <Collecting
        title="Everyone’s picking songs"
        ids={game.participants}
        ready={(id) => game.lockedIn.includes(id)}
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    return <Standings ranking={game.ranking} scores={game.scores} nameOf={nameOf} />;
  }
  const round = game.rounds[p.index];
  if (!round) return null;
  const playing = p.kind === 'playing' ? { startsAt: p.startsAt, endsAt: p.endsAt } : null;
  return (
    <TvSong
      key={round.index}
      track={round.track}
      kicker={`Song ${round.index + 1} of ${game.totalRounds} · Who picked it?`}
      playing={playing}
      serverNow={serverNow}
    >
      {p.kind === 'reveal' && round.pickerId ? (
        <div className="tv-reveal">
          <p className="tv-message">Picked by</p>
          <p className="tv-big">{nameOf(round.pickerId)}</p>
          {round.score?.undetected && <p className="tv-message">Nobody saw it coming.</p>}
        </div>
      ) : (
        <PlayerGrid
          ids={game.participants}
          nameOf={nameOf}
          done={(id) => round.votedIds.includes(id)}
        />
      )}
    </TvSong>
  );
}

function TvBracket({
  game,
  nameOf,
  serverNow,
}: {
  game: BracketGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  const now = useNow(serverNow);
  const startIn = useSecondsUntil(p.kind === 'playing' ? p.startsAt : 0, serverNow);
  if (p.kind === 'collecting') {
    return (
      <Collecting
        title={
          game.settings.source === 'picks' ? 'Everyone’s picking bangers' : 'Bringing playlists'
        }
        ids={game.participants}
        ready={(id) =>
          game.settings.source === 'picks'
            ? game.lockedIn.includes(id)
            : game.entries[id]?.status === 'ready'
        }
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    const champ = game.champion !== null ? game.songs[game.champion] : undefined;
    return (
      <>
        {champ && (
          <section className="tv-stage">
            <div className="tv-song">
              {champ.artworkUrl ? (
                <img className="tv-art" src={champ.artworkUrl} alt="" />
              ) : (
                <div className="tv-art placeholder" />
              )}
              <div className="tv-song-text">
                <p className="tv-kicker">Lobby champion</p>
                <h1 className="tv-title">{champ.title}</h1>
                <p className="tv-artist">{champ.artists.join(', ')}</p>
                {game.owners && (
                  <p className="tv-message">Brought by {nameOf(game.owners[game.champion!]!)}</p>
                )}
              </div>
            </div>
          </section>
        )}
        {game.ranking && game.points && (
          <Standings
            title="Leaderboard"
            ranking={game.ranking}
            scores={Object.fromEntries(
              Object.entries(game.points).map(([id, n]) => [id, `${n} pt${n === 1 ? '' : 's'}`]),
            )}
            nameOf={nameOf}
          />
        )}
      </>
    );
  }
  const index = p.match;
  const m = game.matches[index];
  if (!m || m.b === null) return null;
  const side = p.kind === 'playing' ? p.side : 'b';
  const played = game.matches.filter((x) => x.b !== null);
  const card = (s: 'a' | 'b') => {
    const t = game.songs[s === 'a' ? m.a : m.b!]!;
    const state = m.winner
      ? m.winner === s
        ? 'won'
        : 'lost'
      : p.kind === 'playing' && p.side === s
        ? 'playing'
        : '';
    return (
      <div className={`tv-card ${state}`}>
        <p className="tv-kicker">
          Song {s.toUpperCase()}
          {state === 'playing' && ' · now playing'}
          {state === 'won' && ' · advances'}
        </p>
        {t.artworkUrl ? (
          <img className="tv-art" src={t.artworkUrl} alt="" />
        ) : (
          <div className="tv-art placeholder" />
        )}
        <p className="tv-card-title">{t.title}</p>
        <p className="tv-artist">{t.artists.join(', ')}</p>
      </div>
    );
  };
  return (
    <section className="tv-stage">
      <p className="tv-kicker">
        {roundName(m.round, game.totalRounds)} · Match {played.indexOf(m) + 1} of{' '}
        {game.songs.length - 1}
        {p.kind === 'playing' &&
          startIn > 0 &&
          ` · Song ${p.side.toUpperCase()} starting in ${startIn}`}
      </p>
      <div className="tv-match">
        {card('a')}
        <span className="tv-vs">vs</span>
        {card('b')}
      </div>
      {p.kind === 'playing' ? (
        <ProgressBar now={now} startsAt={p.startsAt} endsAt={p.endsAt} />
      ) : (
        <ProgressBar now={1} startsAt={0} endsAt={1} />
      )}
      <SongPlayer
        key={`${index}-${side}`}
        track={game.songs[side === 'a' ? m.a : m.b]!}
        startsAt={p.kind === 'playing' ? p.startsAt : 0}
        endsAt={p.kind === 'playing' ? p.endsAt : 0}
        serverNow={serverNow}
        active={p.kind === 'playing'}
      />
      {m.winner && m.tally ? (
        <p className="tv-message tv-result">
          {m.coinFlip
            ? `A tie, ${m.tally.a}–${m.tally.b}. A coin flip decided it.`
            : `${game.songs[m.winner === 'a' ? m.a : m.b]!.title} wins, ${Math.max(m.tally.a, m.tally.b)}–${Math.min(m.tally.a, m.tally.b)}`}
        </p>
      ) : (
        <PlayerGrid
          ids={game.participants}
          nameOf={nameOf}
          done={(id) => m.votedIds.includes(id)}
        />
      )}
    </section>
  );
}
