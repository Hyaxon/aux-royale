import { useState, type ReactNode } from 'react';
import { randomAvatar, type Avatar, type AvatarPart, type PlayerColor } from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { AvatarArt } from './AvatarArt';
import { PART_NAMES } from './partNames';

const TABS: { part: AvatarPart; label: string }[] = [
  { part: 'base', label: 'Shape' },
  { part: 'eyes', label: 'Eyes' },
  { part: 'mouth', label: 'Mouth' },
  { part: 'extra', label: 'Extras' },
];

/**
 * Build your look from preset parts: a preview, a tab per part with a grid of thumbnails (your
 * avatar with each option), your color, and a shuffle. Changes apply straight away.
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
  const [tab, setTab] = useState<AvatarPart>('base');
  const label = TABS.find((t) => t.part === tab)!.label;
  const names = PART_NAMES[tab];
  return (
    <div className="avatar-builder">
      <div className="builder-top">
        <div className="builder-preview">
          <AvatarArt avatar={avatar} color={color} size="100%" />
        </div>
        <div className="builder-side">
          {colorPicker}
          <button
            type="button"
            className="btn tiny"
            onClick={() => onChange(randomAvatar(Math.random))}
          >
            Shuffle
          </button>
        </div>
      </div>
      <div className="segmented" role="radiogroup" aria-label="Part" onKeyDown={radioGroupKeys}>
        {TABS.map((t) => (
          <button
            key={t.part}
            type="button"
            role="radio"
            aria-checked={t.part === tab}
            tabIndex={rovingTabIndex(t.part === tab, true, false)}
            className={t.part === tab ? 'on' : ''}
            onClick={() => setTab(t.part)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="builder-grid" role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys}>
        {names.map((name, i) => {
          const on = avatar[tab] === i;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={name}
              title={name}
              tabIndex={rovingTabIndex(on, true, false)}
              className={on ? 'on' : ''}
              onClick={() => onChange({ ...avatar, [tab]: i })}
            >
              <AvatarArt avatar={{ ...avatar, [tab]: i }} color={color} size="100%" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
