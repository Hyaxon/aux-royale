import { normalizeName } from '@aux-royale/shared';

const NAME_KEY = 'aux:name';

export const loadName = (): string => localStorage.getItem(NAME_KEY) ?? '';
export function saveName(raw: string): string | null {
  const name = normalizeName(raw);
  if (name) localStorage.setItem(NAME_KEY, name);
  return name;
}
