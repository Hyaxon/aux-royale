import type { KeyboardEvent } from 'react';

/*
 * Radio groups built from buttons (rating pad, segmented controls, guess grid) follow the ARIA
 * radio pattern: Tab moves into and out of the group, and the arrow keys move between options and
 * choose them.
 */

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Put on the element with role="radiogroup". */
export function radioGroupKeys(e: KeyboardEvent<HTMLElement>) {
  const radios = [
    ...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
  ];
  const current = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0 || radios.length < 2) return;
  let next: number;
  if (e.key in STEP) next = (current + STEP[e.key]! + radios.length) % radios.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = radios.length - 1;
  else return;
  e.preventDefault();
  radios[next]!.focus();
  radios[next]!.click();
}

/**
 * Only one option in the group is reachable with Tab: the chosen one, or the first if none is.
 */
export const rovingTabIndex = (checked: boolean, anyChecked: boolean, isFirst: boolean) =>
  checked || (!anyChecked && isFirst) ? 0 : -1;
