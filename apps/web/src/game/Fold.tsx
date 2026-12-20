import { useState, type ReactNode } from 'react';
import { isFoldOpen, saveFoldOpen } from '../profile';

/**
 * A section that can be folded away. It starts open; if the player closes it, it stays closed on
 * this device until they open it again.
 */
export function Fold({
  id,
  title,
  summary,
  children,
}: {
  /** What the choice is remembered under. */
  id: string;
  title: string;
  /** Shown beside the title while closed. */
  summary?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => isFoldOpen(id));
  return (
    <details
      className="fold"
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        saveFoldOpen(id, e.currentTarget.open);
      }}
    >
      <summary>
        <span>{title}</span>
        {summary && <span className="fold-summary">{summary}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
