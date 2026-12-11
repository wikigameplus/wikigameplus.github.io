import type { FirebaseError } from 'firebase/app';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { MAX_NAME, saveProfileName } from '../lib/firebase/boards';
import { errorCode, getAuthSdk } from '../lib/firebase/client';
import { refreshAuthUser, useAuth } from '../lib/firebase/useAuth';
import '../styles/daily.css';

const AUTH_MESSAGES: Record<string, string> = {
  'auth/popup-closed-by-user': 'The sign-in window was closed before finishing.',
  'auth/cancelled-popup-request': 'The sign-in window was closed before finishing.',
  'auth/popup-blocked': 'Your browser blocked the sign-in pop-up. Allow pop-ups for this site and try again.',
  'auth/unauthorized-domain': 'This domain is not authorized for sign-in in the Firebase console.',
  'auth/operation-not-allowed': 'Google sign-in is not enabled for this project.',
  'auth/network-request-failed': 'Network error — check your connection.',
};

function describe(err: unknown): string {
  const code = errorCode(err);
  return (code && AUTH_MESSAGES[code]) ?? (err instanceof Error ? err.message : String(err));
}

export function Account() {
  const { user, ready, configured } = useAuth();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => setName(user?.displayName ?? ''), [user?.uid, user?.displayName]);

  if (!configured) {
    return (
      <div className="page page-narrow">
        <h1>Account</h1>
        <p className="muted">
          Online features (accounts, leaderboards, crowd stats) are not configured for this build. Your games are saved
          on this device — see <Link to="/history">History</Link>.
        </p>
      </div>
    );
  }

  if (!ready || !user) {
    return (
      <div className="page page-narrow">
        <h1>Account</h1>
        {ready ? (
          <p className="error">Could not connect to the account service. Local play still works.</p>
        ) : (
          <div className="row muted">
            <span className="spinner" /> Connecting…
          </div>
        )}
      </div>
    );
  }

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setMessage(null);
    try {
      const ok = await action();
      if (ok) setMessage({ kind: 'ok', text: ok });
    } catch (err) {
      setMessage({ kind: 'error', text: describe(err) });
    } finally {
      setBusy(false);
    }
  }

  const signInWithGoogle = () =>
    run(async () => {
      const { auth, fa } = await getAuthSdk();
      const provider = new fa.GoogleAuthProvider();
      const current = auth.currentUser;
      if (current?.isAnonymous) {
        try {
          await fa.linkWithPopup(current, provider);
          await refreshAuthUser();
          return 'Signed in with Google. Your results stay attached to your account.';
        } catch (err) {
          if (errorCode(err) !== 'auth/credential-already-in-use') throw err;
          // This Google account already has a profile: switch to it (reusing the credential
          // avoids a second pop-up, which browsers would block outside a click handler).
          const credential = fa.GoogleAuthProvider.credentialFromError(err as FirebaseError);
          if (credential) await fa.signInWithCredential(auth, credential);
          else await fa.signInWithPopup(auth, provider);
          return 'Signed in to your existing Google account. Results from this anonymous session stay with the old guest profile.';
        }
      }
      await fa.signInWithPopup(auth, provider);
      return 'Signed in with Google.';
    });

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const displayName = name.trim().slice(0, MAX_NAME);
    if (!displayName) return;
    void run(async () => {
      const { auth, fa } = await getAuthSdk();
      if (!auth.currentUser) throw new Error('Not signed in.');
      await fa.updateProfile(auth.currentUser, { displayName });
      await saveProfileName(auth.currentUser.uid, displayName);
      await refreshAuthUser();
      return 'Display name saved. It is shown on leaderboards for results you submit from now on.';
    });
  };

  const signOut = () =>
    run(async () => {
      const { auth, fa } = await getAuthSdk();
      await fa.signOut(auth);
      return 'Signed out. You are playing as a guest again.';
    });

  return (
    <div className="page page-narrow stack">
      <h1>Account</h1>

      <section className="card stack">
        <div className="account-who">
          {user.photoURL ? (
            <img className="account-avatar" src={user.photoURL} alt="" referrerPolicy="no-referrer" />
          ) : (
            <div className="account-avatar account-avatar-empty">{(user.displayName ?? '?').charAt(0).toUpperCase()}</div>
          )}
          <div>
            <div className="account-name">{user.displayName ?? (user.isAnonymous ? 'Guest' : 'Unnamed player')}</div>
            <div className="muted small">
              {user.isAnonymous ? 'Guest (anonymous) account on this browser' : `Google account${user.email ? ` · ${user.email}` : ''}`}
            </div>
          </div>
        </div>

        {user.isAnonymous ? (
          <>
            <p className="muted small">
              Guest results are tied to this browser. Sign in with Google to keep your streak and results across devices.
            </p>
            <div className="row">
              <button className="btn btn-primary" disabled={busy} onClick={() => void signInWithGoogle()}>
                Sign in with Google
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <button className="btn btn-danger" disabled={busy} onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Display name</h2>
        <form className="row" onSubmit={saveName}>
          <input
            type="text"
            value={name}
            maxLength={MAX_NAME}
            placeholder="Name shown on leaderboards"
            onChange={(e) => setName(e.target.value)}
            aria-label="Display name"
          />
          <button className="btn" type="submit" disabled={busy || !name.trim() || name.trim() === user.displayName}>
            Save
          </button>
        </form>
      </section>

      {message && <p className={message.kind === 'error' ? 'error' : 'muted'}>{message.text}</p>}
    </div>
  );
}
