import { Platform } from 'react-native';
import { track } from '@/lib/track-event';

// Age rules (Terms 1-2, Privacy 8): accounts are 18+, except an athlete 13+ whose
// parent invited them. The wording is saved with each confirmation as proof.
export const ADULT_CONFIRM = "I'm 18 or older.";
/** Co-parents and athletes use the same kind of code, so this covers both. */
export const INVITED_CONFIRM = "I'm 18 or older, or I'm an athlete 13 or older and my parent invited me.";
export const athleteConfirm = (name: string) =>
  `I'm ${name}'s parent or guardian. ${name} is 13 or older, and I agree to them having this login.`;

const KEY = 'rally.pendingAgeConfirm';
let memory: { text: string; at: number } | null = null;

/** Apple/Google sign-up: keep the ticked wording until the account exists (Google reloads the page on web). */
export function savePendingAgeConfirm(text: string) {
  memory = { text, at: Date.now() };
  if (Platform.OS === 'web') { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch {} }
}

export function applyPendingAgeConfirm() {
  let v = memory;
  if (Platform.OS === 'web') {
    try { const raw = localStorage.getItem(KEY); if (raw) v = JSON.parse(raw); localStorage.removeItem(KEY); } catch {}
  }
  memory = null;
  if (v && Date.now() - v.at < 30 * 60 * 1000) track('age_confirmed', { text: v.text });
}
