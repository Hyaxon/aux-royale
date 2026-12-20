import { DEFAULT_WHO_SETTINGS } from './games/who';
import { DEFAULT_BRACKET_SETTINGS } from './games/bracket';
import { DEFAULT_FREQUENCY_SETTINGS } from './games/frequency';
import { DEFAULT_RATE_SETTINGS } from './games/rate';
import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_BYTES, parseClientMessage, parseServerMessage } from './protocol';

describe('parseClientMessage', () => {
  it('accepts valid messages', () => {
    const r = parseClientMessage(JSON.stringify({ t: 'hello', protocol: 1, name: 'Alice' }));
    expect(r).toEqual({ ok: true, message: { t: 'hello', protocol: 1, name: 'Alice' } });
  });

  it('rejects invalid JSON, unknown types, wrong shapes and oversized frames', () => {
    expect(parseClientMessage('{nope').ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'hack' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'kick' })).ok).toBe(false);
    expect(parseClientMessage('x'.repeat(MAX_MESSAGE_BYTES + 1)).ok).toBe(false);
  });
});

describe('parseServerMessage', () => {
  it('round-trips a lobby update', () => {
    const msg = {
      t: 'lobby',
      lobby: {
        code: 'ABCD',
        you: 'a',
        hostId: 'a',
        gameType: 'rate-playlist',
        rateSettings: DEFAULT_RATE_SETTINGS,
        whoSettings: DEFAULT_WHO_SETTINGS,
        bracketSettings: DEFAULT_BRACKET_SETTINGS,
        frequencySettings: DEFAULT_FREQUENCY_SETTINGS,
        game: null,
        tvOn: false,
        tvKey: null,
        players: [
          {
            id: 'a',
            name: 'A',
            color: 'green',
            avatar: { base: 0, eyes: 0, mouth: 0, extra: 0 },
            connected: true,
            isHost: true,
          },
        ],
      },
    };
    expect(parseServerMessage(JSON.stringify(msg))).toEqual({ ok: true, message: msg });
  });

  it('accepts lobby updates far larger than the player message limit', () => {
    const msg = {
      t: 'lobby',
      lobby: {
        code: 'ABCDE',
        you: 'a',
        hostId: 'a',
        gameType: 'rate-playlist',
        rateSettings: DEFAULT_RATE_SETTINGS,
        whoSettings: DEFAULT_WHO_SETTINGS,
        bracketSettings: DEFAULT_BRACKET_SETTINGS,
        frequencySettings: DEFAULT_FREQUENCY_SETTINGS,
        // Stand-in for a long game's worth of rounds.
        game: { rounds: Array.from({ length: 50 }, (_, i) => ({ title: 'x'.repeat(200), i })) },
        tvOn: false,
        tvKey: null,
        players: [
          {
            id: 'a',
            name: 'A',
            color: 'green',
            avatar: { base: 0, eyes: 0, mouth: 0, extra: 0 },
            connected: true,
            isHost: true,
          },
        ],
      },
    };
    const raw = JSON.stringify(msg);
    expect(raw.length).toBeGreaterThan(MAX_MESSAGE_BYTES);
    expect(parseServerMessage(raw).ok).toBe(true);
    expect(parseClientMessage(raw)).toEqual({ ok: false, error: 'Message too large.' });
  });
});
