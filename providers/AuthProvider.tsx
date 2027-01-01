import { createContext, useContext, useEffect, useState, useRef, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { getAppleCredential, storeAppleAuthorizationCode, isAppleRelayEmail } from '@/lib/apple';
import type { Session, User } from '@supabase/supabase-js';
import type { UserProfile, AccountType } from '@/types/database';
import { resetStores } from '@/lib/resetStores';
import { useSeasonStore } from '@/stores/useSeasonStore';
import { showToast } from '@/components/Toast';
import { applyPendingMarketing } from '@/lib/marketing';
import { applyPendingAgeConfirm } from '@/lib/ageConfirm';
import { takeFanCode, acceptFanInvite, parseFanCode } from '@/lib/fan';
import { takeInviteCode } from '@/lib/pendingInvite';

interface AuthContextType {
  session: Session | null;
  user: User | null;
  userProfile: UserProfile | null;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, accountType?: AccountType, fanCode?: string, ageConfirmed?: string) => Promise<{ error: string | null }>;
  signInWithGoogle: (accountType?: AccountType) => Promise<{ error: string | null }>;
  signInWithApple: (accountType?: AccountType) => Promise<{ error: string | null; isNewRelayUser?: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  /** Accepts a co-parent/athlete code (12 hex) or a fan code (8 chars). `fan` is true for a fan code. */
  acceptInvite: (code: string) => Promise<{ error: string | null; fan?: boolean }>;
  /** Re-reads the profile (role changes after joining as a fan). */
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  userProfile: null,
  isLoading: true,
  signIn: async () => ({ error: null }),
  signUp: async () => ({ error: null }),
  signInWithGoogle: async () => ({ error: null }),
  signInWithApple: async () => ({ error: null }),
  signOut: async () => {},
  resetPassword: async () => ({ error: null }),
  updatePassword: async () => ({ error: null }),
  acceptInvite: async () => ({ error: null }),
  refreshProfile: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

// Google OAuth can't carry the Coach/Parent choice (no user metadata), and on web
// the page reloads mid-flow. Remember the choice here and apply it after sign-in.
const PENDING_TYPE_KEY = 'rally.pendingAccountType';
let pendingTypeMemory: { type: AccountType; at: number } | null = null;

function savePendingAccountType(type: AccountType) {
  const v = { type, at: Date.now() };
  pendingTypeMemory = v;
  if (Platform.OS === 'web') { try { localStorage.setItem(PENDING_TYPE_KEY, JSON.stringify(v)); } catch {} }
}

function takePendingAccountType(): AccountType | null {
  let v = pendingTypeMemory;
  if (Platform.OS === 'web') {
    try { const raw = localStorage.getItem(PENDING_TYPE_KEY); if (raw) v = JSON.parse(raw); } catch {}
  }
  if (!v || Date.now() - v.at > 30 * 60 * 1000) return null; // 30 min to finish Google sign-in
  return v.type;
}

function clearPendingAccountType() {
  pendingTypeMemory = null;
  if (Platform.OS === 'web') { try { localStorage.removeItem(PENDING_TYPE_KEY); } catch {} }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const validatedRef = useRef(false);
  const userIdRef = useRef<string | null>(null); // account whose data the stores hold

  // One at a time: sign-up can trigger this twice, and the second must not route
  // the person before the first has finished applying their invite.
  const profileQueue = useRef<Promise<void>>(Promise.resolve());
  const fetchUserProfile = (userId: string): Promise<void> => {
    const next = profileQueue.current.then(() => loadUserProfile(userId));
    profileQueue.current = next.catch(() => {});
    return next;
  };

  const loadUserProfile = async (userId: string) => {
    const { data, error } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', userId)
      .single();
    if (error || !data) {
      setUserProfile(null);
      return;
    }
    let profile = data as UserProfile;
    // Coach chosen before a Google sign-up → claim the coach account now.
    if (takePendingAccountType() === 'coach' && profile.account_type !== 'coach') {
      const { data: claimed } = await (supabase.rpc as any)('claim_coach_account');
      if (claimed) profile = { ...profile, account_type: 'coach' };
    }
    clearPendingAccountType();
    // Signed up from a fan invite (rally-hub.com/fan/CODE): link it before routing,
    // so a new fan lands in the fan view instead of parent onboarding.
    const metaCode = (profile.role as string) !== 'fan' ? ((await supabase.auth.getSession()).data.session?.user.user_metadata?.fan_code as string | undefined) : undefined;
    const fanCode = takeFanCode() ?? metaCode ?? null;
    if (fanCode) {
      const r = await acceptFanInvite(fanCode);
      if (!r.error) {
        const { data: again } = await supabase.from('user_profiles').select('*').eq('id', userId).single();
        if (again) profile = again as UserProfile;
      }
    }
    // Invite code typed on the sign-in screen before Apple/Google (or email
    // sign-in): applied now that the account exists. Same routing as
    // acceptInvite: 8-character codes are fan invites, the rest athlete invites.
    const invite = takeInviteCode();
    if (invite) {
      const r = invite.replace(/[^a-zA-Z0-9]/g, '').length === 8
        ? await acceptFanInvite(invite)
        : await (supabase.rpc as any)('accept_athlete_invite', { code: invite }).then(
            ({ data: res, error: e }: any) => ({ error: e?.message ?? ((res as any)?.success ? null : (res as any)?.error ?? 'invite failed') }),
          );
      if (r.error) {
        console.warn('[Auth] invite code not applied:', r.error);
        showToast(`Your invite wasn't applied: ${r.error}`);
      } else {
        // The family's data loaded before this login could see it. Reload before
        // routing, or a co-parent looks like a new parent and gets family setup.
        useSeasonStore.getState().requestReload();
        const { data: again } = await supabase.from('user_profiles').select('*').eq('id', userId).single();
        if (again) profile = again as UserProfile;
      }
    }
    setUserProfile(profile);
    // Marketing checkbox from sign-up (email or Google) — recorded once.
    applyPendingMarketing().catch(() => {});
    applyPendingAgeConfirm();
  };

  useEffect(() => {
    // Step 1: Validate cached session server-side before trusting it
    const init = async () => {
      try {
        const { data: { session: cached } } = await supabase.auth.getSession();

        if (cached) {
          // Verify the user actually still exists on the server
          const { data: { user }, error } = await supabase.auth.getUser();
          console.log('[Auth] getUser result:', { hasUser: !!user, error: error?.message });
          if (error || !user) {
            // Stale session — user was deleted. Force clear everything.
            console.log('[Auth] Stale session detected, signing out');
            await supabase.auth.signOut();
            setSession(null);
            setUserProfile(null);
          } else {
            console.log('[Auth] Valid session for user:', user.email);
            setSession(cached);
            userIdRef.current = cached.user?.id ?? null;
            await fetchUserProfile(user.id);

          }
        } else {
          console.log('[Auth] No cached session');
          setSession(null);
          setUserProfile(null);
        }
      } catch (err) {
        console.error('[Auth] Init error, clearing session:', err);
        await supabase.auth.signOut().catch(() => {});
        setSession(null);
        setUserProfile(null);
      }

      validatedRef.current = true;
      setIsLoading(false);
    };

    init();

    // Step 2: Listen for FUTURE auth changes (sign in, sign out, token refresh)
    // But ignore events until initial validation is done
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (validatedRef.current) {
        // A different account (or none): drop the previous account's data.
        const nextId = newSession?.user?.id ?? null;
        if (nextId !== userIdRef.current) resetStores();
        userIdRef.current = nextId;
        setSession(newSession);
        if (newSession?.user) {
          fetchUserProfile(newSession.user.id);

        } else {
          setUserProfile(null);
        }
        // Navigate to change-password screen on password recovery
        if (event === 'PASSWORD_RECOVERY') {
          router.replace('/settings/change-password');
        }
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  };

  const signUp = async (email: string, password: string, accountType: AccountType = 'parent', fanCode?: string, ageConfirmed?: string) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      // A fan's code rides on the account, so it's applied at first sign-in
      // even after the email confirmation round-trip.
      options: { data: { account_type: accountType, ...(fanCode ? { fan_code: fanCode } : {}), ...(ageConfirmed ? { age_confirmed: ageConfirmed, age_confirmed_at: new Date().toISOString() } : {}) } },
    });
    return { error: error?.message ?? null };
  };

  /**
   * Sign in with Apple (iPhone). Native sheet → Apple identity token → Supabase.
   * Required by App Store guideline 4.8 because the app also offers Google.
   * Apple shares the person's name only on the first sign-in, so save it then.
   */
  const signInWithApple = async (accountType?: AccountType) => {
    if (Platform.OS !== 'ios') return { error: 'Sign in with Apple is available in the iPhone app.' };
    if (accountType === 'coach') savePendingAccountType('coach');
    else clearPendingAccountType();
    try {
      const cred = await getAppleCredential();
      if (!cred) return { error: "Apple didn't return a sign-in token. Try again." };
      const { data, error } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: cred.identityToken, nonce: cred.rawNonce });
      if (error) return { error: error.message };
      // Keep Apple's refresh token server-side so account deletion can revoke it.
      storeAppleAuthorizationCode(cred.authorizationCode);
      if (cred.fullName && data.user) {
        await (supabase.from('user_profiles') as any).update({ display_name: cred.fullName }).eq('id', data.user.id).is('display_name', null);
        if (!data.user.user_metadata?.full_name) supabase.auth.updateUser({ data: { full_name: cred.fullName } }).catch(() => {});
      }
      // Brand-new account on a Hide My Email address: may be a duplicate of an existing login.
      const isNew = !!data.user?.created_at && Date.now() - new Date(data.user.created_at).getTime() < 5 * 60 * 1000;
      return { error: null, isNewRelayUser: isNew && isAppleRelayEmail(data.user?.email) };
    } catch (e: any) {
      if (e?.code === 'ERR_REQUEST_CANCELED') return { error: null }; // closed the sheet
      return { error: e?.message ?? 'Sign in with Apple failed' };
    }
  };

  const signInWithGoogle = async (accountType?: AccountType) => {
    if (accountType === 'coach') savePendingAccountType('coach');
    else clearPendingAccountType();
    try {
      const redirectUrl = Platform.OS === 'web'
        ? `${window.location.origin}/auth`
        : Linking.createURL('google-callback');
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          // Always show Google's account chooser. Otherwise, after signing out,
          // Google silently signs back into the last account (e.g. the coach
          // one) with no way to pick a different one.
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) return { error: error.message };
      if (data.url) {
        if (Platform.OS === 'web') {
          window.location.href = data.url;
        } else {
          const result = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);
          if (result.type !== 'success') {
            return { error: 'Google sign-in was cancelled' };
          }
          // The auth session hands the callback URL back here (no Linking event),
          // so finish sign-in from it: PKCE ?code=… or implicit #access_token=….
          const cb = new URL(result.url);
          const hash = new URLSearchParams(cb.hash.replace(/^#/, ''));
          const code = cb.searchParams.get('code');
          const errDesc = cb.searchParams.get('error_description') ?? hash.get('error_description');
          if (errDesc) return { error: errDesc };
          if (code) {
            const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
            if (exErr) return { error: exErr.message };
          } else if (hash.get('access_token') && hash.get('refresh_token')) {
            const { error: setErr } = await supabase.auth.setSession({
              access_token: hash.get('access_token')!,
              refresh_token: hash.get('refresh_token')!,
            });
            if (setErr) return { error: setErr.message };
          } else {
            return { error: 'Google sign-in did not return to the app. Please try again.' };
          }
        }
      }
      return { error: null };
    } catch (err: any) {
      return { error: err?.message ?? 'Google sign-in failed' };
    }
  };

  const signOut = async () => {
    // Close modals BEFORE clearing the session. Sign Out lives in the Account
    // sheet; if the session clears first, the layout's redirect to /auth runs
    // while the sheet is still open and login renders as a card over the app.
    try { if (router.canDismiss()) router.dismissAll(); } catch { /* nothing open */ }
    setUserProfile(null);
    // 'local' clears this device's session without a network round-trip.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      console.warn('[Auth] signOut error (clearing session anyway):', err);
    }
    setSession(null);
    resetStores();
    userIdRef.current = null;
    router.replace('/auth');
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: 'rally://reset-callback',
    });
    return { error: error?.message ?? null };
  };

  const updatePassword = async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error?.message ?? null };
  };

  const refreshProfile = async () => {
    if (session?.user) await fetchUserProfile(session.user.id);
  };

  const acceptInvite = async (code: string) => {
    // Fan codes are 8 letters/numbers; co-parent and athlete codes are 12 hex.
    // A grandparent who signed up as a parent types their fan code here.
    if (parseFanCode(code).length === 8) {
      const r = await acceptFanInvite(code);
      if (r.error) return { error: r.error };
      await refreshProfile();
      return { error: null, fan: true };
    }
    const { data, error } = await supabase.rpc('accept_athlete_invite', { code });
    if (error) return { error: error.message };
    const result = data as { success: boolean; error?: string; message?: string };
    if (!result.success) return { error: result.error ?? 'Failed to accept invite' };
    // Refresh profile after accepting invite (role may have changed)
    if (session?.user) {
      await fetchUserProfile(session.user.id);
    }
    return { error: null };
  };

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, userProfile, isLoading, signIn, signUp, signInWithGoogle, signInWithApple, signOut, resetPassword, updatePassword, acceptInvite, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}
