import { describe, expect, it } from 'vitest';
import { effectiveHost, isOverCapacity, normalizeCode, roundOver, standings, type Racer, type RoomInfo } from './protocol';

const racer = (id: string, over: Partial<Racer> = {}): Racer => ({
  id,
  name: id,
  joinedAt: 0,
  round: 1,
  status: 'playing',
  clicks: 0,
  timeMs: 0,
  score: null,
  current: null,
  online: true,
  self: false,
  ...over,
});

const room: RoomInfo = {
  hostId: 'h',
  name: 'r',
  kind: '1v1',
  visibility: 'private',
  maxPlayers: 2,
  phase: 'racing',
  round: 1,
  seed: 'x',
  difficulty: 'easy',
};

describe('standings', () => {
  it('ranks finishers by their own active time, then clicks, ahead of racers and quitters', () => {
    const order = standings(
      [
        racer('slow', { status: 'won', timeMs: 90_000, clicks: 3 }),
        racer('quit', { status: 'abandoned', clicks: 9 }),
        racer('fast', { status: 'won', timeMs: 60_000, clicks: 6 }),
        racer('tie', { status: 'won', timeMs: 60_000, clicks: 4 }),
        racer('far', { status: 'playing', clicks: 7 }),
        racer('near', { status: 'playing', clicks: 2 }),
        racer('old', { status: 'won', round: 0 }),
        racer('idle', { status: 'lobby' }),
      ],
      1,
    ).map((r) => r.id);
    expect(order).toEqual(['tie', 'fast', 'slow', 'far', 'near', 'quit']);
  });
});

describe('effectiveHost', () => {
  it('keeps an online host and hands over to the earliest online joiner otherwise', () => {
    const racers = [racer('h', { joinedAt: 5 }), racer('a', { joinedAt: 1 }), racer('b', { joinedAt: 2 })];
    expect(effectiveHost(room, racers)).toBe('h');
    racers[0].online = false;
    expect(effectiveHost(room, racers)).toBe('a');
    expect(effectiveHost(null, [])).toBeNull();
  });
});

describe('isOverCapacity', () => {
  it('turns away players who joined after the room filled', () => {
    const racers = [racer('h', { joinedAt: 1 }), racer('a', { joinedAt: 2 }), racer('late', { joinedAt: 3 })];
    expect(isOverCapacity(room, racers, 'a')).toBe(false);
    expect(isOverCapacity(room, racers, 'late')).toBe(true);
    racers[1].online = false;
    expect(isOverCapacity(room, racers, 'late')).toBe(false);
  });
});

describe('roundOver', () => {
  it('waits for every online starter and ignores offline ones', () => {
    expect(roundOver([racer('a', { status: 'won' }), racer('b')], 1)).toBe(false);
    expect(roundOver([racer('a', { status: 'won' }), racer('b', { online: false })], 1)).toBe(true);
    expect(roundOver([], 1)).toBe(false);
  });
});

describe('normalizeCode', () => {
  it('accepts lower case and separators, rejects look-alikes and wrong lengths', () => {
    expect(normalizeCode(' ab-c234 ')).toBe('ABC234');
    expect(normalizeCode('ABC10O')).toBeNull();
    expect(normalizeCode('ABC23')).toBeNull();
  });
});
