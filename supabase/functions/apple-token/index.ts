// apple-token: after Sign in with Apple, the app sends the one-time
// authorization code; we exchange it with Apple for a refresh token and keep
// it server-side (apple_tokens, 00113) so delete-account can revoke it
// (App Store 5.1.1(v) / Apple's token revocation requirement).
//   POST { code }  (JWT: the signed-in Apple user)
// No-ops ({ stored: false }) when APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_PRIVATE_KEY aren't set.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { appleConfigured, exchangeAppleCode } from '../_shared/apple.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', ...cors } });

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await admin.auth.getUser(jwt);
  const uid = auth?.user?.id;
  if (!uid) return json({ error: 'auth required' }, 401);
  const { code } = await req.json().catch(() => ({}));
  if (typeof code !== 'string' || !code || code.length > 2000) return json({ error: 'code required' }, 400);
  if (!appleConfigured()) return json({ stored: false, reason: 'not configured' });

  try {
    const r = await exchangeAppleCode(code);
    if (!r || 'error' in r) {
      console.error('[apple-token] exchange', r && 'error' in r ? r.error : 'no secret');
      return json({ stored: false }, 502);
    }
    const { error } = await admin.from('apple_tokens')
      .upsert({ user_id: uid, refresh_token: r.refresh_token, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) { console.error('[apple-token] store', error.message); return json({ stored: false }, 500); }
    return json({ stored: true });
  } catch (e) {
    console.error('[apple-token]', String(e));
    return json({ stored: false }, 500);
  }
});
