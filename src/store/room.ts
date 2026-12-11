import { create } from 'zustand';
import { publishRoom, unpublishRoom } from '../lib/multiplayer/directory';
import {
  effectiveHost,
  isOverCapacity,
  roundOver,
  type RacerInfo,
  type Racer,
  type RoomInfo,
} from '../lib/multiplayer/protocol';

const APP_ID = 'wikigameplus';
const HOST_TICK_MS = 5_000;
const DIRECTORY_EVERY_MS = 30_000;

type ConnStatus = 'idle' | 'connecting' | 'connected' | 'full' | 'error';

interface RoomStore {
  code: string | null;
  selfId: string | null;
  room: RoomInfo | null;
  racers: Racer[];
  status: ConnStatus;
  error: string | null;
  /** Joins (or creates, with `init`) a room; keeps the connection across page changes. */
  enter(code: string, name: string, init?: Omit<RoomInfo, 'hostId'>): Promise<void>;
  leave(): Promise<void>;
  /** Merges into this player's own state, broadcast to everyone. */
  updateSelf(patch: Partial<RacerInfo>): void;
  /** Host only: merges into the shared room state. */
  updateRoom(patch: Partial<RoomInfo>): void;
  isHost(): boolean;
}

type Conn = {
  code: string;
  leave: () => Promise<void>;
  setRoom: (next: RoomInfo) => Promise<void>;
  setSelf: (next: RacerInfo) => Promise<void>;
  timer: number;
};

let conn: Conn | null = null;
/** In-flight join, so a repeated enter() (React StrictMode, fast navigation) reuses it. */
let entering: { code: string; done: Promise<void> } | null = null;
/** Bumped by every join/leave; a join that finishes after a newer one gave way cleans itself up. */
let generation = 0;
let me: RacerInfo | null = null;
let lastDirectory = 0;

export const useRoom = create<RoomStore>()((set, get) => {
  /** Host duties: take over an orphaned room, end finished rounds, keep the public listing fresh. */
  function hostTick() {
    const { room, racers, selfId, code } = get();
    if (!conn || !room || !selfId || !code || effectiveHost(room, racers) !== selfId) return;
    if (room.hostId !== selfId) {
      void conn.setRoom({ ...room, hostId: selfId });
      return;
    }
    if (room.phase === 'racing' && roundOver(racers, room.round)) void conn.setRoom({ ...room, phase: 'lobby' });
    if (room.visibility === 'public' && Date.now() - lastDirectory > DIRECTORY_EVERY_MS) {
      lastDirectory = Date.now();
      publishRoom({
        code,
        name: room.name,
        kind: room.kind,
        phase: room.phase,
        players: Math.min(room.maxPlayers, racers.filter((r) => r.online).length),
        maxPlayers: room.maxPlayers,
        hostName: me?.name ?? 'Host',
      }).catch((err: unknown) => console.warn('Publishing room failed', err));
    }
  }

  async function disconnect() {
    generation++;
    const c = conn;
    if (!c) return;
    conn = null;
    window.clearInterval(c.timer);
    const { room, racers, selfId, code } = get();
    const alone = racers.filter((r) => r.online && !r.self).length === 0;
    if (code && room?.visibility === 'public' && room.hostId === selfId && alone) void unpublishRoom(code);
    me = null;
    lastDirectory = 0;
    set({ code: null, room: null, racers: [], selfId: null, status: get().status === 'full' ? 'full' : 'idle' });
    await c.leave().catch(() => undefined);
  }

  async function join(code: string, name: string, init?: Omit<RoomInfo, 'hostId'>) {
    await disconnect();
    const myGeneration = ++generation;
    set({ code, status: 'connecting', error: null, room: null, racers: [], selfId: null });
    try {
      // A fresh identity per join keeps two tabs of one browser from colliding;
      // the room code doubles as the password, so only people with the code can connect.
      // Loaded on first join: the WebRTC stack stays out of the main bundle for solo players.
      const { joinRoom } = await import('trystero');
      const room = joinRoom({ appId: APP_ID, password: code, identity: 'none' }, `room-${code}`);
      const roomState = room.makeState<RoomInfo>('room', null, {
        validate: (next, ctx) => {
          const { room: current, racers } = get();
          return current === null || ctx.userId === effectiveHost(current, racers) || ctx.userId === next?.hostId;
        },
      });
      const racerState = room.makeUserState<RacerInfo>('racer', null);
      const { userId: selfId } = await room.getSelf();
      if (myGeneration !== generation) {
        await room.leave();
        return;
      }

      const refreshRacers = () => {
        const racers: Racer[] = Object.entries(racerState.getAll()).flatMap(([id, info]) =>
          info
            ? [{ ...(info as RacerInfo), id, self: id === selfId, online: id === selfId || (racerState.getMeta(id)?.online ?? false) }]
            : [],
        );
        set({ racers });
        const current = get().room;
        if (current && isOverCapacity(current, racers, selfId)) {
          set({ status: 'full', error: 'This room is full.' });
          void disconnect();
        }
      };

      const unsubs = [
        roomState.onChange((value) => set({ room: (value as RoomInfo | null) ?? null }), { replay: true }),
        racerState.onChange(refreshRacers, { replay: true }),
        room.onUserJoin(refreshRacers),
        room.onUserLeave(refreshRacers),
        room.onError((err) => {
          if (err.code === 'relay-failed') set({ error: 'Could not reach the matchmaking relays. Check your connection.' });
        }),
      ];

      me = { name, joinedAt: Date.now(), round: 0, status: 'lobby', clicks: 0, timeMs: 0, score: null, current: null };
      conn = {
        code,
        leave: async () => {
          for (const u of unsubs) u();
          await room.leave();
        },
        setRoom: (next) => roomState.set(next),
        setSelf: (next) => racerState.set(next),
        timer: window.setInterval(hostTick, HOST_TICK_MS),
      };
      set({ selfId, status: 'connected' });
      await racerState.set(me);
      if (init) await roomState.set({ ...init, hostId: selfId });
      refreshRacers();
    } catch (err) {
      if (myGeneration === generation) set({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    code: null,
    selfId: null,
    room: null,
    racers: [],
    status: 'idle',
    error: null,

    async enter(code, name, init) {
      if (entering?.code === code) return entering.done;
      if (conn?.code === code) {
        if (me && me.name !== name) get().updateSelf({ name });
        return;
      }
      const done = join(code, name, init);
      entering = { code, done };
      try {
        await done;
      } finally {
        if (entering?.done === done) entering = null;
      }
    },

    async leave() {
      entering = null;
      await disconnect();
    },

    updateSelf(patch) {
      if (!conn || !me) return;
      const next: RacerInfo = { ...me, ...patch };
      me = next;
      void conn.setSelf(next);
      // Reflect our own change at once rather than waiting for the state echo.
      set({ racers: get().racers.map((r) => (r.self ? { ...r, ...next } : r)) });
    },

    updateRoom(patch) {
      const { room } = get();
      if (!conn || !room || !get().isHost()) return;
      void conn.setRoom({ ...room, ...patch });
    },

    isHost() {
      const { room, racers, selfId } = get();
      return !!selfId && effectiveHost(room, racers) === selfId;
    },
  };
});
