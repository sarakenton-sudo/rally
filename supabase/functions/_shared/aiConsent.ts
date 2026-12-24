// AI consent (00111). Nothing a person pasted or forwarded goes to Anthropic
// unless user_profiles.ai_consent = true — but only once enforcement is on
// (platform_settings.ai_consent_enforced, or env AI_CONSENT_ENFORCED=true),
// so app builds that don't ask yet keep working until the new build ships.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// deno-lint-ignore no-explicit-any
type Db = any;

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

let serviceDb: Db | null = null;
export function adminDb(): Db {
  if (!serviceDb) serviceDb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return serviceDb;
}

/** True when the server refuses AI work for people without consent. */
export async function isEnforced(db: Db): Promise<boolean> {
  const env = (Deno.env.get('AI_CONSENT_ENFORCED') ?? '').toLowerCase();
  if (env === 'true' || env === '1') return true;
  const { data, error } = await db.from('platform_settings').select('ai_consent_enforced').eq('id', true).maybeSingle();
  if (error) {
    // Before 00111 the column doesn't exist — that means "off".
    console.warn('[aiConsent] platform_settings read failed:', error.message);
    return false;
  }
  return data?.ai_consent_enforced === true;
}

/** True only if the person explicitly allowed AI (NULL / false = no). */
export async function hasAiConsent(db: Db, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const { data, error } = await db.from('user_profiles').select('ai_consent').eq('id', userId).maybeSingle();
  if (error) { console.error('[aiConsent] profile read failed:', error.message); return false; }
  return data?.ai_consent === true;
}

/**
 * Gate for the AI endpoints the app calls directly. Returns a Response to send
 * back (401 no signed-in user / 403 no consent) or null to carry on. When
 * enforcement is off it always returns null (old builds send the anon key).
 */
export async function aiRequestGate(req: Request): Promise<Response | null> {
  const db = adminDb();
  if (!(await isEnforced(db))) return null;
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const userId = data?.user?.id;
  if (!userId) return new Response(JSON.stringify({ error: 'auth_required' }), { status: 401, headers: CORS });
  if (!(await hasAiConsent(db, userId))) return new Response(JSON.stringify({ error: 'ai_consent_required' }), { status: 403, headers: CORS });
  return null;
}
