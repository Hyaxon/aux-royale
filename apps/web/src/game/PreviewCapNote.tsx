import { PREVIEW_CAP_MS, type LobbyView } from '@aux-royale/shared';

/**
 * Explains why rounds are short: while anyone can only hear Spotify previews, the server caps
 * rounds at the preview length so nobody sits through silence.
 */
export function PreviewCapNote({ lobby, clipSeconds }: { lobby: LobbyView; clipSeconds: number }) {
  const capSeconds = PREVIEW_CAP_MS / 1000;
  if (clipSeconds > 0 && clipSeconds <= capSeconds) return null;
  const stuck = lobby.players.filter((p) => p.connected && p.previewOnly);
  if (stuck.length === 0) return null;
  const names = stuck.map((p) => (p.id === lobby.you ? 'you' : p.name));
  const who =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return (
    <p className="hint preview-cap" role="note">
      Songs are {capSeconds}s for now: {who} can only hear Spotify’s previews, so everyone gets the
      same clip.
    </p>
  );
}
