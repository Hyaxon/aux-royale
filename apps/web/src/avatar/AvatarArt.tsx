import { useEffect, useState } from 'react';
import type { Avatar, PlayerColor } from '@aux-royale/shared';
import { PLAYER_HEX } from './partNames';

type Renderer = typeof import('./render3d');
let loading: Promise<Renderer | null> | null = null;
/** Load the 3D renderer once, on first use. Resolves null where WebGL isn't available. */
function loadRenderer(): Promise<Renderer | null> {
  loading ??= import('./render3d').catch(() => null);
  return loading;
}

/**
 * A player's avatar: real 3D shapes rendered to an image (cached, one WebGL context for the page).
 * Until the render is ready, or without WebGL, it shows a plain circle in the player's color.
 */
export function AvatarArt({
  avatar,
  color,
  size,
}: {
  avatar: Avatar;
  color: PlayerColor;
  size?: number | string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const hex = PLAYER_HEX[color];
  const { base, eyes, mouth, extra } = avatar;
  useEffect(() => {
    let live = true;
    void loadRenderer().then((r) => {
      if (!live || !r) return;
      try {
        setSrc(r.renderAvatar({ base, eyes, mouth, extra }, hex));
      } catch {
        // No WebGL: keep the plain circle.
      }
    });
    return () => {
      live = false;
    };
  }, [base, eyes, mouth, extra, hex]);
  return src ? (
    <img className="avatar-art" src={src} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span
      className="avatar-art avatar-fallback"
      style={{ width: size, height: size, background: hex }}
    />
  );
}
