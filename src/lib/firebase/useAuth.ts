import type { User } from 'firebase/auth';
import { useSyncExternalStore } from 'react';
import { ensureSignedIn, firebaseConfigured, getAuthSdk } from './client';

export interface AuthUser {
  uid: string;
  displayName: string | null;
  isAnonymous: boolean;
  photoURL: string | null;
  email: string | null;
}

export interface AuthState {
  user: AuthUser | null;
  ready: boolean;
  configured: boolean;
}

let state: AuthState = { user: null, ready: !firebaseConfigured, configured: firebaseConfigured };
const listeners = new Set<() => void>();
let started = false;

function setState(next: AuthState): void {
  state = next;
  for (const l of listeners) l();
}

function snapshotUser(u: User | null): AuthUser | null {
  return u
    ? { uid: u.uid, displayName: u.displayName, isAnonymous: u.isAnonymous, photoURL: u.photoURL, email: u.email }
    : null;
}

/** Starts listening to Firebase auth on first use; signs in anonymously whenever nobody is signed in. */
function start(): void {
  if (started || !firebaseConfigured) return;
  started = true;
  getAuthSdk()
    .then(({ auth, fa }) => {
      fa.onAuthStateChanged(auth, (u) => {
        if (u) {
          setState({ ...state, user: snapshotUser(u), ready: true });
          return;
        }
        // Signed out (or first visit): continue with a fresh anonymous session.
        void ensureSignedIn().then((signed) => {
          if (!signed) setState({ ...state, user: null, ready: true });
        });
      });
    })
    .catch((err: unknown) => {
      console.warn('Firebase auth unavailable', err);
      setState({ ...state, user: null, ready: true });
    });
}

/** Re-reads the current Firebase user (profile updates don't fire auth state events). */
export async function refreshAuthUser(): Promise<void> {
  if (!firebaseConfigured) return;
  const { auth } = await getAuthSdk();
  setState({ ...state, user: snapshotUser(auth.currentUser), ready: true });
}

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => state;

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, getSnapshot);
}
