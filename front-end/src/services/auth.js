import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import {
  clearCachedAdminAuthorization,
  hasCachedAdminCertificate,
  verifyDeviceAccess,
} from './adminBleAuthorization';
import { authorizeBleAdminSession, isBleConnected } from './provisioning';
import { supabase } from './supabase';

/**
 * @typedef {Object} AuthContextValue
 * @property {import('@supabase/supabase-js').Session|null} session
 * @property {import('@supabase/supabase-js').User|null} user
 * @property {boolean} loading
 * @property {boolean} isAdmin
 * @property {'owner'|'admin'|'viewer'|null} accessRole
 * @property {boolean} passwordRecovery
 * @property {string} authError
 * @property {(error: string) => void} setAuthError
 * @property {(email: string, password: string) => Promise<import('@supabase/supabase-js').AuthResponse>} signIn
 * @property {(email: string) => Promise<void>} resetPassword
 * @property {(password: string) => Promise<void>} updatePassword
 * @property {() => Promise<void>} signOut
 */

/** @type {import('react').Context<AuthContextValue|null>} */
const AuthContext = createContext(null);

function getErrorMessage(error) {
  return error?.message || 'Authentication could not be completed.';
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [isAdmin, setIsAdmin] = useState(false);
  const [accessRole, setAccessRole] = useState(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [authError, setAuthError] = useState('');
  const verificationRef = useRef({ key: '', generation: 0, promise: null });
  const pendingSignInRef = useRef(false);

  const verifyAdminSession = useCallback(async (
    targetSession,
    force = false,
    allowOfflineCredential = true,
    commitResult = true,
  ) => {
    const userId = targetSession?.user?.id;
    if (!userId || !targetSession?.access_token) {
      verificationRef.current = {
        key: '',
        generation: verificationRef.current.generation + 1,
        promise: null,
      };
      setIsAdmin(false);
      setAccessRole(null);
      return { authorized: false, hasDeviceAccess: false, role: null, error: null };
    }

    const key = `${userId}:${targetSession.access_token}`;
    if (!force && verificationRef.current.key === key && verificationRef.current.promise) {
      return verificationRef.current.promise;
    }

    const generation = verificationRef.current.generation + 1;
    const promise = (async () => {
      let role;
      try {
        role = await verifyDeviceAccess();
      } catch (error) {
        const status = Number(error?.status) || 0;
        if (status === 0 && allowOfflineCredential) {
          try {
            if (await hasCachedAdminCertificate(userId)) {
              return {
                authorized: true,
                hasDeviceAccess: true,
                role: 'admin',
                error: null,
                offlineCredential: true,
              };
            }
          } catch (cacheError) {
            return { authorized: false, hasDeviceAccess: false, role: null, error: getErrorMessage(cacheError) };
          }
        }
        if (status === 401 || status === 403) {
          try {
            await clearCachedAdminAuthorization(userId);
          } catch (cacheError) {
            return { authorized: false, hasDeviceAccess: false, role: null, error: getErrorMessage(cacheError) };
          }
        }
        return { authorized: false, hasDeviceAccess: false, role: null, error: getErrorMessage(error) };
      }
      const privileged = role === 'owner' || role === 'admin';
      if (!privileged) {
        try {
          await clearCachedAdminAuthorization(userId);
        } catch (error) {
          return { authorized: false, hasDeviceAccess: role === 'viewer', role, error: getErrorMessage(error) };
        }
      }
      return { authorized: privileged, hasDeviceAccess: true, role, error: null };
    })();
    verificationRef.current = { key, generation, promise };

    const result = await promise;
    if (commitResult && verificationRef.current.generation === generation) {
      setIsAdmin(result.authorized);
      setAccessRole(result.role);
    }
    return result;
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;

    let active = true;
    const restoreSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (active) setSession(data.session);
      } catch (error) {
        if (active) setAuthError(getErrorMessage(error));
      } finally {
        if (active) setLoading(false);
      }
    };
    void restoreSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      if (event === 'SIGNED_OUT') setPasswordRecovery(false);
      if (pendingSignInRef.current && event !== 'SIGNED_OUT') return;
      const nextKey = nextSession?.user?.id && nextSession?.access_token
        ? `${nextSession.user.id}:${nextSession.access_token}`
        : '';
      if (verificationRef.current.key !== nextKey) {
        verificationRef.current = {
          key: '',
          generation: verificationRef.current.generation + 1,
          promise: null,
        };
        setIsAdmin(false);
        setAccessRole(null);
      }
      setSession(nextSession);
      if (!nextSession) {
        verificationRef.current = {
          key: '',
          generation: verificationRef.current.generation + 1,
          promise: null,
        };
        setIsAdmin(false);
        setAccessRole(null);
      }
      setLoading(false);
      if (nextSession) setAuthError('');
    });

    const handleAuthUrl = async (url) => {
      if (!url || !active) return;
      try {
        const parsed = new URL(url);
        const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''));
        if (parsed.searchParams.get('type') === 'recovery' || fragment.get('type') === 'recovery') {
          setPasswordRecovery(true);
        }
        const code = parsed.searchParams.get('code');
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
        }
      } catch (error) {
        if (active) setAuthError(getErrorMessage(error));
      }
    };

    void Linking.getInitialURL().then(handleAuthUrl).catch((error) => {
      if (active) setAuthError(getErrorMessage(error));
    });
    const linkSubscription = Linking.addEventListener('url', ({ url }) => {
      void handleAuthUrl(url);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
      linkSubscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!session) return undefined;
    const initial = setTimeout(() => {
      void verifyAdminSession(session);
    }, 0);
    const interval = setInterval(() => {
      void verifyAdminSession(session, true);
    }, 60000);
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void verifyAdminSession(session, true);
    });
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      appStateSubscription.remove();
    };
  }, [session, verifyAdminSession]);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    setAuthError('');
    pendingSignInRef.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setAuthError(getErrorMessage(error));
        throw error;
      }

      const access = await verifyAdminSession(data.session, true, false, false);
      if (!access.hasDeviceAccess) {
        await supabase.auth.signOut({ scope: 'local' });
        setSession(null);
        await clearCachedAdminAuthorization(data.session.user.id);
        const message = access.error
          ? `Device access could not be verified: ${access.error}`
          : 'This account has no assignment for this AquaSense device.';
        setAuthError(message);
        throw new Error(message);
      }

      if ((access.role === 'owner' || access.role === 'admin') && isBleConnected()) {
        try {
          await authorizeBleAdminSession();
        } catch (error) {
          await supabase.auth.signOut({ scope: 'local' });
          setSession(null);
          setIsAdmin(false);
          await clearCachedAdminAuthorization(data.session.user.id);
          const message = `Admin BLE authorization failed: ${getErrorMessage(error)}`;
          setAuthError(message);
          throw new Error(message);
        }
      }
      setSession(data.session);
      setIsAdmin(access.role === 'owner' || access.role === 'admin');
      setAccessRole(access.role);
      return data;
    } finally {
      pendingSignInRef.current = false;
    }
  }, [verifyAdminSession]);

  const resetPassword = useCallback(async (email) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const normalizedEmail = email.trim();
    if (!normalizedEmail) throw new Error('Enter your email address first.');
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: Linking.createURL('auth/callback'),
    });
    if (error) throw error;
  }, []);

  const updatePassword = useCallback(async (password) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    if (typeof password !== 'string' || password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
    if (signOutError) throw signOutError;
    setSession(null);
    setIsAdmin(false);
    setAccessRole(null);
    setPasswordRecovery(false);
    if (sessionData.session?.user?.id) {
      await clearCachedAdminAuthorization(sessionData.session.user.id);
    }
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    const userId = session?.user?.id;
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      setAuthError(getErrorMessage(error));
      throw error;
    }
    setSession(null);
    setIsAdmin(false);
    setAccessRole(null);
    setPasswordRecovery(false);
    if (userId) await clearCachedAdminAuthorization(userId);
  }, [session]);

  const value = useMemo(() => ({
    session,
    user: session?.user ?? null,
    loading,
    isAdmin,
    accessRole,
    passwordRecovery,
    authError,
    setAuthError,
    signIn,
    resetPassword,
    updatePassword,
    signOut,
  }), [session, loading, isAdmin, accessRole, passwordRecovery, authError, signIn, resetPassword, updatePassword, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider.');
  return value;
}
