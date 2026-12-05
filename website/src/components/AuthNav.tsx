import type { RefObject } from 'react';
import type { AuthUser } from '../useAuth';

type Props = {
  hostRef: RefObject<HTMLDivElement | null>;
  user: AuthUser | null;
  error: string;
  signOut: () => void;
};

export default function AuthNav({ hostRef, user, error, signOut }: Props) {
  return (
    <div className="auth-nav">
      {user ? (
        <div className="auth-chip">
          {user.picture ? <img src={user.picture} alt="" width={28} height={28} referrerPolicy="no-referrer" /> : null}
          <div className="auth-meta">
            <span className="auth-name">{user.name || user.email}</span>
            <span className="auth-email">{user.email}</span>
          </div>
          <span className={`license-pill ${user.isPro ? 'pro' : 'free'}`}>{user.isPro ? 'Pro' : 'Free'}</span>
          <button type="button" className="auth-out-btn" onClick={signOut}>Sign out</button>
        </div>
      ) : (
        <div className="auth-out" ref={hostRef} aria-label="Sign in with Google" />
      )}
      {error ? <p className="auth-error" role="status">{error}</p> : null}
    </div>
  );
}