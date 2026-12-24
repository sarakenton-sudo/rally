import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderNotification } from '../_shared/templates.ts';

const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_PHONE_NUMBER = Deno.env.get('TWILIO_PHONE_NUMBER') ?? '';

const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PER_HOUR = 20;

// Sara's phone number for new lead alerts
const ADMIN_PHONE = '+15122975280';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }

  try {
    const payload = await req.json();

    // Called by the on_new_lead_notify trigger (00053) with { type, table, record }.
    // It is reachable with the public anon key, so trust nothing in the payload
    // but the lead id: the lead must exist, be brand new and not yet notified,
    // the text uses the stored email/source, and texts are capped per hour.
    const record = payload?.record;
    const id = typeof record?.id === 'string' ? record.id : '';
    if (!UUID_RE.test(id)) {
      return new Response(JSON.stringify({ error: 'Missing lead id' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // Claim the lead once (leads.admin_notified_at, 00109): replays of the same
    // id never text again. Only leads created in the last 10 minutes qualify.
    const { data: lead } = await db.from('leads')
      .update({ admin_notified_at: new Date().toISOString() })
      .eq('id', id)
      .is('admin_notified_at', null)
      .gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
      .select('email, source')
      .maybeSingle();
    if (!lead) {
      return new Response(JSON.stringify({ success: true, skipped: 'unknown_or_old_lead' }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    const { count } = await db.from('leads').select('id', { count: 'exact', head: true })
      .gte('created_at', new Date(Date.now() - 3_600_000).toISOString());
    if ((count ?? 0) > MAX_PER_HOUR) {
      console.warn('[notify-new-lead] hourly cap reached, skipping SMS');
      return new Response(JSON.stringify({ success: true, skipped: 'rate_limited' }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    const email = String(lead.email).slice(0, 120);
    const source = String(lead.source || 'unknown').slice(0, 40);
    // Admin template 'new_lead_alert' (category operator): on/off, sms channel, wording.
    // The text is the template body; built-in wording is the fallback.
    const tpl = await renderNotification(db, 'new_lead_alert', { email, source }, {
      title: 'New RALLY lead', body: `New RALLY lead: ${email} (source: ${source})`, channels: ['sms'],
    });
    if (!tpl.sms) {
      return new Response(JSON.stringify({ success: true, skipped: 'off in admin' }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
    const smsBody = tpl.body;

    console.log('[notify-new-lead] Sending SMS to admin:', smsBody);

    const result = await sendTwilioSMS(ADMIN_PHONE, smsBody);
    if (!result.ok) {
      console.error('[notify-new-lead] Twilio error:', result.error);
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  } catch (err: any) {
    console.error('[notify-new-lead] Error:', err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
});

async function sendTwilioSMS(to: string, body: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;
    const auth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${auth}`,
      },
      body: new URLSearchParams({
        To: to,
        From: TWILIO_PHONE_NUMBER,
        Body: body,
      }).toString(),
    });

    if (!res.ok) {
      const errData = await res.json();
      return { ok: false, error: errData.message ?? 'Twilio error' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}
