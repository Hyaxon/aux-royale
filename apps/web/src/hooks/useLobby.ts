import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, LobbyView } from '@aux-royale/shared';
import { LobbyConnection, type ConnectionStatus } from '../net/lobbyConnection';

export interface LobbyHook {
  status: ConnectionStatus;
  lobby: LobbyView | null;
  error: string | null;
  send: (msg: ClientMessage) => void;
  leave: () => void;
  /** Current time on the server's clock. */
  serverNow: () => number;
}

/** Connects to a lobby for as long as the component is mounted. With `tvKey`, as a TV. */
export function useLobby(
  code: string,
  name: string | null,
  tvKey: string | null = null,
): LobbyHook {
  const [status, setStatus] = useState<ConnectionStatus>({ kind: 'connecting', attempt: 0 });
  const [lobby, setLobby] = useState<LobbyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const conn = useRef<LobbyConnection | null>(null);

  useEffect(() => {
    if (!name) return;
    const c = new LobbyConnection({
      code,
      name,
      tvKey,
      // A TV's pass ends with its tab.
      ...(tvKey !== null && { storage: sessionStorage }),
      onStatus: setStatus,
      onMessage: (msg) => {
        if (msg.t === 'welcome' || msg.t === 'watching' || msg.t === 'lobby') {
          setLobby(msg.lobby);
          setError(null);
        } else if (msg.t === 'error') {
          setError(msg.message);
        }
      },
    });
    conn.current = c;
    c.connect();
    return () => {
      // Unmount (e.g. navigating away) is not "leaving": keep the seat for a quick return.
      c.close();
      conn.current = null;
    };
  }, [code, name, tvKey]);

  // Stable identities: the song player schedules playback off `serverNow`, and a new function on
  // every lobby update (every vote) would make it restart and re-seek, which stutters the audio.
  const send = useCallback((msg: ClientMessage) => conn.current?.send(msg), []);
  const leave = useCallback(() => conn.current?.leave(), []);
  const serverNow = useCallback(() => conn.current?.serverNow() ?? Date.now(), []);

  return { status, lobby, error, send, leave, serverNow };
}
