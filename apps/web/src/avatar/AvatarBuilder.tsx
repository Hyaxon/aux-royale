import type { ReactNode } from 'react';
import {
  cycleAvatar,
  randomAvatar,
  type Avatar,
  type AvatarPart,
  type PlayerColor,
} from '@aux-royale/shared';
import { AvatarArt } from './AvatarArt';
import { PART_NAMES } from './partNames';

const ROWS: { part: AvatarPart; label: string; names: string[] }[] = [
  { part: 'base', label: 'Shape', names: PART_NAMES.base },
  { part: 'eyes', label: 'Eyes', names: PART_NAMES.eyes },
  { part: 'mouth', label: 'Mouth', names: PART_NAMES.mouth },
  { part: 'extra', label: 'Extras', names: PART_NAMES.extra },
];

/**
 * Build your look from preset parts: a big preview, ‹ › arrows per part, your color, and a
 * shuffle. Every change applies straight away (saved on this device and sent to the lobby).
 */
export function AvatarBuilder({
  avatar,
  color,
  onChange,
  colorPicker,
}: {
  avatar: Avatar;
  color: PlayerColor;
  onChange: (avatar: Avatar) => void;
  colorPicker: ReactNode;
}) {
  return (
    <div className="avatar-builder">
      <div className={`builder-preview c-${color}`}>
        <AvatarArt avatar={avatar} color={color} size="100%" />
      </div>
      <div className="builder-controls">
        {ROWS.map(({ part, label, names }) => (
          <div key={part} className="builder-row">
            <span className="muted small builder-label">{label}</span>
            <button
              type="button"
              className="btn tiny builder-step"
              aria-label={`Previous ${label.toLowerCase()}`}
              onClick={() => onChange(cycleAvatar(avatar, part, -1))}
            >
              ‹
            </button>
            <span className="builder-value" aria-live="polite">
              {names[avatar[part]]}
            </span>
            <button
              type="button"
              className="btn tiny builder-step"
              aria-label={`Next ${label.toLowerCase()}`}
              onClick={() => onChange(cycleAvatar(avatar, part, 1))}
            >
              ›
            </button>
          </div>
        ))}
        {colorPicker}
        <button
          type="button"
          className="btn tiny builder-shuffle"
          onClick={() => onChange(randomAvatar(Math.random))}
        >
          Shuffle
        </button>
      </div>
    </div>
  );
}
