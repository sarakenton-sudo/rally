// delete-account: the signed-in person permanently deletes their RallyHUB account
// (App Store guideline 5.1.1(v)). Refuses while they have upcoming confirmed
// lessons (as a parent or a coach). Deletes athletes no one else is linked to;
// shared athletes (and the family's settings, fans and forwards) are handed to
// the parent who stays (prepare_account_deletion, 00113). Also removes their
// photos and revokes Google, Stripe and Sign in with Apple access.
//   POST {}  (JWT: the account being deleted)
// Needs migration 00113.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { revokeAppleToken } from '../_shared/apple.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', ...cors } });
const BUCKET = 'coach-photos'; // the only bucket: coach, parent and athlete photos (00059, 00075)
const FAIL = "We couldn't delete your account. Email hello@rally-hub.com and we'll do it within 48 hours.";

/** Public photo URL → object path inside the bucket (null if it's not ours). */
function photoPath(url: string | null | undefined): string | null {
  if (!url) return null;
  const i = url.indexOf(`/${BUCKET}/`);
  if (i < 0) return null;
  return decodeURIComponent(url.slice(i + BUCKET.length + 2).split('?')[0]) || null;
}

const logCleanup = (action: string, msg: string) =>
  admin.from('error_log').insert({ screen: 'delete-account', action, error_type: 'cleanup', severity: 'warning', error_message: msg }).then(() => {}, () => {});

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await admin.auth.getUser(jwt);
  const uid = auth?.user?.id;
  if (!uid) return json({ error: 'auth required' }, 401);
  const now = new Date().toISOString();

  // 1. Upcoming confirmed lessons block deletion (families/coaches would be left hanging).
  const { data: coach } = await admin.from('coaches').select('id').eq('user_id', uid).maybeSingle();
  const { data: asParent } = await admin.from('bookings').select('id, slots!bookings_slot_id_fkey!inner(starts_at)')
    .eq('parent_user_id', uid).eq('status', 'confirmed').gt('slots.starts_at', now).limit(1);
  const { data: asCoach } = coach
    ? await admin.from('bookings').select('id, slots!bookings_slot_id_fkey!inner(starts_at)').eq('coach_id', coach.id).eq('status', 'confirmed').gt('slots.starts_at', now).limit(1)
    : { data: [] as unknown[] };
  if ((asParent?.length ?? 0) + (asCoach?.length ?? 0) > 0) {
    return json({ error: 'You have upcoming lessons. Cancel them first, then delete your account.' }, 409);
  }

  // 2. Athletes no one else is linked to (any permission — a view-only
  //    co-parent keeps the family). Decided before the account goes.
  const { data: mine } = await admin.from('admin_athletes').select('athlete_id').eq('admin_id', uid);
  const soleAthletes: string[] = [];
  const keptAthletes: string[] = [];
  for (const { athlete_id } of mine ?? []) {
    const { count } = await admin.from('admin_athletes').select('admin_id', { count: 'exact', head: true })
      .eq('athlete_id', athlete_id).neq('admin_id', uid);
    (count ? keptAthletes : soleAthletes).push(athlete_id);
  }

  // 3. Hand shared athletes, family settings, fans and forwards to the parent who stays.
  const { error: prepErr } = await admin.rpc('prepare_account_deletion', { p_user: uid });
  if (prepErr) {
    console.error('[delete-account] prepare_account_deletion', prepErr.message);
    return json({ error: FAIL }, 500);
  }

  // 4. Revoke outside access (best effort; tokens are read before the cascade).
  const { data: gmail } = await admin.from('gmail_tokens').select('refresh_token').eq('user_id', uid).maybeSingle();
  if (gmail?.refresh_token) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(gmail.refresh_token)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }).catch((e) => logCleanup('google revoke', String(e)));
  }
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  if (stripeKey) {
    const { data: sc } = await admin.from('stripe_customers').select('stripe_customer_id').eq('user_id', uid).maybeSingle();
    if (sc?.stripe_customer_id) {
      const r = await fetch(`https://api.stripe.com/v1/customers/${encodeURIComponent(sc.stripe_customer_id)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${stripeKey}` },
      }).catch(() => null);
      if (!r?.ok) await logCleanup('stripe customer', `stripe customer not deleted: ${sc.stripe_customer_id}`);
    }
  }
  const { data: apple } = await admin.from('apple_tokens').select('refresh_token').eq('user_id', uid).maybeSingle();
  if (apple?.refresh_token) {
    const ok = await revokeAppleToken(apple.refresh_token).catch(() => false);
    if (!ok) await logCleanup('apple revoke', `apple token not revoked for ${uid}`);
  }

  // 5. Photos: everything under <uid>/ plus the photos of athletes being
  //    deleted, but not a photo a remaining athlete still shows.
  const keep = new Set<string>();
  if (keptAthletes.length) {
    const { data: kept } = await admin.from('athletes').select('photo_url').in('id', keptAthletes);
    for (const a of kept ?? []) { const p = photoPath(a.photo_url); if (p) keep.add(p); }
  }
  const remove = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data: objs } = await admin.storage.from(BUCKET).list(uid, { limit: 1000, offset });
    for (const o of objs ?? []) if (o.name) remove.add(`${uid}/${o.name}`);
    if (!objs || objs.length < 1000) break;
  }
  if (soleAthletes.length) {
    const { data: gone } = await admin.from('athletes').select('photo_url').in('id', soleAthletes);
    for (const a of gone ?? []) { const p = photoPath(a.photo_url); if (p) remove.add(p); }
  }
  const paths = [...remove].filter((p) => !keep.has(p));
  if (paths.length) {
    const { error } = await admin.storage.from(BUCKET).remove(paths);
    if (error) await logCleanup('photos', `photos not removed (${paths.length}): ${error.message}`);
  }

  // 6. Delete the account (cascades the rows keyed to the user), then their athletes.
  //    Lessons and signed documents stay with the coach (athlete/parent set NULL, 00113).
  const { error: delErr } = await admin.auth.admin.deleteUser(uid);
  if (delErr) {
    console.error('[delete-account] deleteUser', delErr.message);
    return json({ error: FAIL }, 500);
  }
  const leftovers: string[] = [];
  for (const id of soleAthletes) {
    const { error } = await admin.from('athletes').delete().eq('id', id);
    if (error) leftovers.push(id);
  }
  if (leftovers.length) await logCleanup('delete athletes', `athletes not deleted after account deletion: ${leftovers.join(',')}`);
  return json({ deleted: true, athletes_deleted: soleAthletes.length - leftovers.length });
});
