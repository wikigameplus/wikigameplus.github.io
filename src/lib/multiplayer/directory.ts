// Public room directory in Firestore (`rooms/{code}`). Rooms themselves run peer-to-peer;
// this only lets strangers find public ones. Private rooms are never written here.

import { ensureSignedIn, firebaseConfigured, getFirestoreSdk } from '../firebase/client';
import type { RoomKind, RoomPhase } from './protocol';

export interface PublicRoom {
  code: string;
  name: string;
  kind: RoomKind;
  phase: RoomPhase;
  players: number;
  maxPlayers: number;
  hostName: string;
  updatedAt: number;
}

/** Listings older than this are treated as closed rooms (the host heartbeats every 30 s). */
const STALE_MS = 2 * 60 * 1000;

export async function publishRoom(room: Omit<PublicRoom, 'updatedAt'>): Promise<void> {
  if (!firebaseConfigured) return;
  const user = await ensureSignedIn();
  if (!user) return;
  const { db, fs } = await getFirestoreSdk();
  await fs.setDoc(fs.doc(db, 'rooms', room.code), {
    ...room,
    hostUid: user.uid,
    updatedAt: fs.serverTimestamp(),
  });
}

export async function unpublishRoom(code: string): Promise<void> {
  if (!firebaseConfigured) return;
  const { db, fs } = await getFirestoreSdk();
  await fs.deleteDoc(fs.doc(db, 'rooms', code)).catch(() => undefined); // only the lister may delete
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function millis(v: unknown): number {
  return v && typeof v === 'object' && 'toMillis' in v && typeof v.toMillis === 'function' ? Number(v.toMillis()) : 0;
}

/** Live list of open public rooms, newest first. Returns an unsubscribe function. */
export function watchPublicRooms(onRooms: (rooms: PublicRoom[]) => void, onError: (err: unknown) => void): () => void {
  if (!firebaseConfigured) {
    onRooms([]);
    return () => undefined;
  }
  let stop: (() => void) | null = null;
  let cancelled = false;
  void (async () => {
    await ensureSignedIn();
    const { db, fs } = await getFirestoreSdk();
    if (cancelled) return;
    const q = fs.query(fs.collection(db, 'rooms'), fs.orderBy('updatedAt', 'desc'), fs.limit(40));
    stop = fs.onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const rooms = snap.docs.flatMap((d): PublicRoom[] => {
          const x = d.data();
          const updatedAt = millis(x.updatedAt);
          const kind = x.kind === '1v1' ? '1v1' : 'race';
          if (now - updatedAt > STALE_MS) return [];
          return [
            {
              code: d.id,
              name: typeof x.name === 'string' ? x.name : d.id,
              kind,
              phase: x.phase === 'racing' ? 'racing' : 'lobby',
              players: num(x.players),
              maxPlayers: num(x.maxPlayers, kind === '1v1' ? 2 : 10),
              hostName: typeof x.hostName === 'string' ? x.hostName : 'Someone',
              updatedAt,
            },
          ];
        });
        onRooms(rooms);
      },
      onError,
    );
  })().catch(onError);
  return () => {
    cancelled = true;
    stop?.();
  };
}
