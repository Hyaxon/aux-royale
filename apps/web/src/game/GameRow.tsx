import type { ReactNode, Ref } from 'react';
import type { GameType } from '@aux-royale/shared';
import { ModeIcon } from './ModeIcon';
import { MODES } from './modes';

/** One game as a row: icon, name, what it's about. Used wherever a game can be picked. */
export function GameRow({
  type,
  action,
  onClick,
  disabled,
  expanded,
  ref,
}: {
  type: GameType;
  /** Short label on the right. */
  action?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Set when the row opens and closes something. */
  expanded?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className="game-row"
      disabled={disabled}
      aria-expanded={expanded}
      onClick={onClick}
    >
      <ModeIcon type={type} />
      <span className="game-row-text">
        <span className="game-row-name">{MODES[type].name}</span>{' '}
        <span className="muted">{MODES[type].tagline}</span>
      </span>{' '}
      {action && <span className="game-row-action">{action}</span>}
    </button>
  );
}
