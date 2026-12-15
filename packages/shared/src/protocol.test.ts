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
        rateSettings: {
          playlistMode: 'single',
          pickerMode: 'host',
          pickerId: null,
          songCount: 10,
          clipSeconds: 30,
          scoring: 'consensus',
          seed: '',
        },
        game: null,
        players: [{ id: 'a', name: 'A', connected: true, isHost: true }],
      },
    };
    expect(parseServerMessage(JSON.stringify(msg))).toEqual({ ok: true, message: msg });
  });
});
