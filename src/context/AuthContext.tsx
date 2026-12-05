import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { AuthUser, Outlet } from '../types/signage';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  authUser: AuthUser | null;
  outlets: Outlet[];
  timezone: string;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
  apiFetch: <T = unknown>(url: string, init?: RequestInit) => Promise<T>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [timezone, setTimezone] = useState('Asia/Male');
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const getIdToken = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return null;
    return user.getIdToken();
  }, []);

  const apiFetch = useCallback(
    async <T = unknown>(url: string, init?: RequestInit): Promise<T> => {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Authentication required. Please sign in.');
      }
      const headers = new Headers(init?.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const res = await fetch(url, { ...init, headers });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text || 'Unexpected server response' };
      }
      if (!res.ok) {
        throw new Error(String(data.error || `Request failed (${res.status})`));
      }
      return data as T;
    },
    [getIdToken]
  );

  const loadProfile = useCallback(async (user: FirebaseUser) => {
    try {
      const token = await user.getIdToken();
      let res = await fetch('/api/admin/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        res = await fetch('/api/admin/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.warn('/api/admin/me failed:', res.status, err?.error || res.statusText);
        throw new Error(err.error || 'Unable to verify administrator account');
      }
      const data = await res.json();
      setAuthUser(data.user);
      setOutlets(data.outlets || []);
      setTimezone(data.timezone || 'Asia/Male');
      setAuthError(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in verification failed');
      setAuthUser(null);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadProfile(user);
      } else {
        setAuthUser(null);
        setOutlets([]);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [loadProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `Domain "${window.location.hostname}" is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'Google sign-in is disabled for this Firebase project. Enable the Google provider in Firebase Console → Authentication → Sign-in method.'
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Sign-in popup was blocked by your browser. Allow popups for this site and try again.');
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in popup was closed before completing login.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked');
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
    setAuthUser(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadProfile(auth.currentUser);
    }
  }, [loadProfile]);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        authUser,
        outlets,
        timezone,
        loading,
        authError,
        signInWithGoogle,
        signOut,
        getIdToken,
        apiFetch,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
