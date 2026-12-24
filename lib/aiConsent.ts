import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';

// AI consent (00111). Nothing the person pastes or forwards goes to Anthropic
// until they tap Allow. The exact wording is stored with each consent event —
// change the version suffix when the text changes.
export const AI_CONSENT_BODY =
  'RallyHUB uses AI from Anthropic (Claude) to read what you paste or forward and pull out your booking details. The text is sent to Anthropic for this purpose. You can turn this off in Settings at any time.';
export const AI_CONSENT_TEXT = `${AI_CONSENT_BODY} (v1)`;

export type AiConsentSource = 'first_use' | 'existing_user_prompt' | 'settings';
export type AiConsent = boolean | null; // null = never asked

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

// Shared cache so the Settings toggle, prompts and paste screens agree.
let cached: { userId: string; value: AiConsent } | null = null;
const listeners = new Set<(v: AiConsent) => void>();
// "Not now" on a paste screen: don't ask again until the app restarts.
let declinedThisSession = false;

export function subscribeAiConsent(fn: (v: AiConsent) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function publish(userId: string, value: AiConsent) {
  cached = { userId, value };
  listeners.forEach((fn) => fn(value));
}

export function cachedAiConsent(userId: string | undefined): AiConsent | undefined {
  return userId && cached?.userId === userId ? cached.value : undefined;
}

export async function getAiConsent(userId: string): Promise<AiConsent> {
  const { data } = await (supabase.from('user_profiles') as any).select('ai_consent').eq('id', userId).maybeSingle();
  const value = (data?.ai_consent as boolean | null | undefined) ?? null;
  publish(userId, value);
  return value;
}

export async function setAiConsent(userId: string, consent: boolean, source: AiConsentSource): Promise<{ value: AiConsent; error: Error | null }> {
  const { data, error } = await (supabase.rpc as any)('set_ai_consent', {
    p_consent: consent, p_source: source, p_consent_text: AI_CONSENT_TEXT, p_platform: Platform.OS,
  });
  if (error) return { value: cachedAiConsent(userId) ?? null, error };
  const value = (data as boolean | null) ?? consent;
  if (!consent) declinedThisSession = true;
  else declinedThisSession = false;
  publish(userId, value);
  return { value, error: null };
}

export function aiDeclinedThisSession() { return declinedThisSession; }
export function markAiDeclinedThisSession() { declinedThisSession = true; }

/**
 * POST to an AI edge function as the signed-in user (the server checks who
 * is asking and whether they allowed AI). Falls back to the anon key only if
 * there's no session, which the server refuses once enforcement is on.
 */
export async function callAiFunction(name: string, body: unknown, opts: { timeoutMs?: number } = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token ?? SUPABASE_ANON_KEY;
  const controller = new AbortController();
  const timer = opts.timeoutMs ? setTimeout(() => controller.abort(), opts.timeoutMs) : null;
  try {
    return await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const aiConfigured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
