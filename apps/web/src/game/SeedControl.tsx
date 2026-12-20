import { useState } from 'react';
import { seedFromBytes, type ClientMessage, type LobbyView } from '@aux-royale/shared';

/**
 * The seed line under the results. Everyone sees the seed this game used. The host can also set
 * the seed for the next round right here (type one, shuffle, or clear it for a random draw), so
 * replaying with a different seed doesn't mean going back to the lobby.
 */
export function SeedControl({
  lobby,
  gameSeed,
  send,
}: {
  lobby: LobbyView;
  gameSeed: string | null;
  send: (msg: ClientMessage) => void;
}) {
  const isHost = lobby.hostId === lobby.you;
  const setting =
    lobby.gameType === 'bracket'
      ? lobby.bracketSettings.seed
      : lobby.gameType === 'who-picked'
        ? lobby.whoSettings.seed
        : lobby.gameType === 'know-your-friends'
          ? lobby.friendsSettings.seed
          : lobby.rateSettings.seed;
  const [draft, setDraft] = useState<string | null>(null);

  if (!isHost) return gameSeed ? <p className="muted small">Seed: {gameSeed}</p> : null;

  const update = (seed: string) => {
    const patch = { seed };
    send(
      lobby.gameType === 'bracket'
        ? { t: 'updateSettings', bracket: patch }
        : lobby.gameType === 'who-picked'
          ? { t: 'updateSettings', who: patch }
          : lobby.gameType === 'know-your-friends'
            ? { t: 'updateSettings', friends: patch }
            : { t: 'updateSettings', rate: patch },
    );
  };
  const commit = () => {
    if (draft !== null && draft.trim() !== setting) update(draft.trim());
    setDraft(null);
  };
  const shuffle = () => {
    setDraft(null);
    update(seedFromBytes(crypto.getRandomValues(new Uint8Array(8))));
  };

  return (
    <div className="seed-control">
      <label className="seed-field">
        <span className="muted small">Next seed</span>
        <input
          value={draft ?? setting}
          maxLength={32}
          placeholder="Random"
          aria-label="Seed for the next round"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      </label>
      <button type="button" className="btn tiny" onClick={shuffle}>
        Shuffle
      </button>
      <p className="muted small seed-note">
        {gameSeed ? `This round used “${gameSeed}”. ` : ''}
        The next game uses the seed above{setting ? '' : ' (empty: a random one)'}.
      </p>
    </div>
  );
}
