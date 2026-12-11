// Multiplayer room protocol. Rooms live peer-to-peer (Trystero): one shared room state
// written by the host, and one state per player written by that player. Firestore only
// lists public rooms so strangers can find them.

import type { Difficulty } from '../rules';

export type RoomKind = '1v1' | 'race';
export type RoomVisibility = 'public' | 'private';
export type RoomPhase = 'lobby' | 'racing';
export type RacerStatus = 'lobby' | 'playing' | 'won' | 'lost' | 'abandoned';

/** Shared room state (host-written). All fields required and JSON-safe for Trystero. */
export type RoomInfo = {
  /** Trystero user id of the player who created (or took over) the room. */
  hostId: string;
  name: string;
  kind: RoomKind;
  visibility: RoomVisibility;
  maxPlayers: number;
  phase: RoomPhase;
  /** Incremented every time a race starts. */
  round: number;
  /** encodePuzzle() of the current puzzle. */
  seed: string;
  difficulty: Difficulty | 'custom';
};

/** One player's own state (written only by that player). */
export type RacerInfo = {
  name: string;
  joinedAt: number;
  /** Round this state describes. */
  round: number;
  status: RacerStatus;
  clicks: number;
  /** Active play time (loading excluded), ms. */
  timeMs: number;
  /** Overall score (0–100) once finished, else null. */
  score: number | null;
  /** Article the player is on. */
  current: string | null;
};

export interface Racer extends RacerInfo {
  /** Trystero user id. */
  id: string;
  online: boolean;
  self: boolean;
}

export const MAX_PLAYERS: Record<RoomKind, number> = { '1v1': 2, race: 10 };

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 6-character room code without look-alike characters (0/O, 1/I). */
export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function normalizeCode(input: string): string | null {
  const code = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z2-9]{6}$/.test(code) ? code : null;
}

/**
 * Who acts as host: the recorded host while online, otherwise the earliest-joined online
 * player (ties by id). Every peer computes the same answer from the same states.
 */
export function effectiveHost(room: RoomInfo | null, racers: Racer[]): string | null {
  const online = racers.filter((r) => r.online);
  if (room && online.some((r) => r.id === room.hostId)) return room.hostId;
  const next = [...online].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))[0];
  return next?.id ?? null;
}

/** Players beyond capacity, in join order, are turned away (1v1 rooms hold two). */
export function isOverCapacity(room: RoomInfo, racers: Racer[], selfId: string): boolean {
  const ordered = racers.filter((r) => r.online).sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  return ordered.findIndex((r) => r.id === selfId) >= room.maxPlayers;
}

const STATUS_RANK: Record<RacerStatus, number> = { won: 0, playing: 1, lost: 2, abandoned: 3, lobby: 4 };

/**
 * Standings for a round: finishers first by active time (each player's own clock, so
 * start skew and loading don't matter), then clicks; then players still racing by
 * progress; then losses and quits.
 */
export function standings(racers: Racer[], round: number): Racer[] {
  return racers
    .filter((r) => r.round === round && r.status !== 'lobby')
    .sort(
      (a, b) =>
        STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
        (a.status === 'won' ? a.timeMs - b.timeMs || a.clicks - b.clicks : b.clicks - a.clicks) ||
        a.name.localeCompare(b.name),
    );
}

/** True when every online player who started this round has finished it. */
export function roundOver(racers: Racer[], round: number): boolean {
  const inRound = racers.filter((r) => r.online && r.round === round && r.status !== 'lobby');
  return inRound.length > 0 && inRound.every((r) => r.status !== 'playing');
}
