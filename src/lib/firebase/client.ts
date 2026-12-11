import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import type * as AuthSdk from 'firebase/auth';
import type { Auth, User } from 'firebase/auth';
import type * as FirestoreSdk from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';

type AuthModule = typeof AuthSdk;
type FirestoreModule = typeof FirestoreSdk;

function envString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

const config: FirebaseOptions = {
  apiKey: envString(import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: envString(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: envString(import.meta.env.VITE_FIREBASE_PROJECT_ID),
  storageBucket: envString(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
  messagingSenderId: envString(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: envString(import.meta.env.VITE_FIREBASE_APP_ID),
};

/** True when the build carries a Firebase web config; every online feature is hidden otherwise. */
export const firebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

// Dynamic imports on purpose: the Firebase SDK is a large, optional dependency. Loading it
// on demand keeps it out of the main bundle, so unconfigured builds never download it and
// configured ones load it off the critical path. All SDK loading is centralized here.
let appPromise: Promise<FirebaseApp> | null = null;
let authPromise: Promise<{ auth: Auth; fa: AuthModule }> | null = null;
let firestorePromise: Promise<{ db: Firestore; fs: FirestoreModule }> | null = null;
let signInPromise: Promise<User | null> | null = null;

export function getFirebaseApp(): Promise<FirebaseApp> {
  if (!firebaseConfigured) return Promise.reject(new Error('Firebase is not configured'));
  appPromise ??= import('firebase/app').then(({ getApps, initializeApp }) => getApps()[0] ?? initializeApp(config));
  return appPromise;
}

/** Auth instance plus the `firebase/auth` module functions. */
export function getAuthSdk(): Promise<{ auth: Auth; fa: AuthModule }> {
  authPromise ??= Promise.all([getFirebaseApp(), import('firebase/auth')]).then(([app, fa]) => ({
    auth: fa.getAuth(app),
    fa,
  }));
  return authPromise;
}

/** Firestore instance plus the `firebase/firestore` module functions. */
export function getFirestoreSdk(): Promise<{ db: Firestore; fs: FirestoreModule }> {
  firestorePromise ??= Promise.all([getFirebaseApp(), import('firebase/firestore')]).then(([app, fs]) => ({
    db: fs.getFirestore(app),
    fs,
  }));
  return firestorePromise;
}

/**
 * Resolves the current user, signing in anonymously when nobody is signed in.
 * Returns null when Firebase is unconfigured or sign-in fails (offline, anonymous
 * auth disabled in the console, ...).
 */
export function ensureSignedIn(): Promise<User | null> {
  if (!firebaseConfigured) return Promise.resolve(null);
  signInPromise ??= (async () => {
    try {
      const { auth, fa } = await getAuthSdk();
      await auth.authStateReady();
      return auth.currentUser ?? (await fa.signInAnonymously(auth)).user;
    } catch (err) {
      console.warn('Firebase sign-in failed', err);
      return null;
    } finally {
      // Allow a later retry (and a fresh anonymous session after sign-out).
      signInPromise = null;
    }
  })();
  return signInPromise;
}

/** Firebase error code (`auth/...`, `permission-denied`, ...) of an unknown error, if any. */
export function errorCode(err: unknown): string | null {
  return err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : null;
}
