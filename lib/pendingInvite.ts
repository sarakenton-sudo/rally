import { Platform } from 'react-native';

// Co-parent / athlete invite code typed on the sign-in screen. Apple and Google
// sign-in (and email sign-in) can't apply it themselves, so it's remembered here
// and applied once the account is signed in (AuthProvider.fetchUserProfile).
// On web, Google reloads the page mid-flow, so it also goes in localStorage.
const KEY = 'rally.pendingInvite';
const TTL_MS = 30 * 60 * 1000;
let memory: { code: string; at: number } | null = null;

export function rememberInviteCode(code: string) {
  const c = code.trim();
  if (!c) return;
  memory = { code: c, at: Date.now() };
  if (Platform.OS === 'web') { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch {} }
}

export function takeInviteCode(): string | null {
  let v = memory;
  if (Platform.OS === 'web') {
    try { const raw = localStorage.getItem(KEY); if (raw) v = JSON.parse(raw); localStorage.removeItem(KEY); } catch {}
  }
  memory = null;
  if (!v || Date.now() - v.at > TTL_MS) return null;
  return v.code;
}
