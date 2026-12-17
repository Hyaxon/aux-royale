import { useEffect, useRef } from 'react';
import type { PlaylistEntryView } from '@aux-royale/shared';
import { savePlaylist, toSavable } from '../profile';

/**
 * Remember every playlist of yours that loads, so next time it's one tap away. This lives above
 * the picker because a single-playlist game starts the moment the playlist loads. Views arrive
 * with every server message, so save once per playlist, not once per render.
 */
export function useRememberMyPlaylist(entry: PlaylistEntryView | undefined) {
  const ready = entry?.status === 'ready' ? entry.playlist : null;
  const savedKey = useRef<string | null>(null);
  useEffect(() => {
    const key = ready && `${ready.source}:${ready.id}`;
    if (!ready || key === savedKey.current) return;
    savedKey.current = key;
    savePlaylist(toSavable(ready));
  }, [ready]);
}
