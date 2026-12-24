import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCaller } from '../_shared/callerAuth.ts';

const SENDGRID_API_KEY = Deno.env.get('SENDGRID_API_KEY') ?? '';
const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_PHONE_NUMBER = Deno.env.get('TWILIO_PHONE_NUMBER') ?? '';
const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

interface SendReferralPayload {
  // Option A: pass a referral_id to look up
  referral_id?: string;
  // Option B: pass inline (consumer app creates referral first, then calls with these)
  referrer_user_id?: string;
  referred_email?: string | null;
  referred_phone?: string | null;
  // Optional: for co-parent invite emails
  invite_code?: string;
  invite_type?: 'referral' | 'coparent' | 'athlete';
}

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
    const payload: SendReferralPayload = await req.json();
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Signed-in callers only, and only for their own referral / invite rows.
    // The recipient always comes from the database, never from the payload alone.
    const caller = await getCaller(supabase, req);
    if (!caller) return jsonResponse({ error: 'Not authenticated' }, 401);

    const referrerUserId = caller.id;
    let referredEmail: string | null = null;
    let referralId: string | null = null;
    const inviteCode = payload.invite_code ?? null;
    let inviteType: 'referral' | 'coparent' | 'athlete' = 'referral';
    const norm = (e: string | null | undefined) => (e ?? '').trim().toLowerCase();

    if (inviteCode) {
      // Co-parent / athlete login invite: the caller must have sent it, or manage
      // the athlete it is for, and it must still be pending.
      const { data: invite } = await supabase
        .from('athlete_invites')
        .select('inviter_id, athlete_id, email, invite_type, status')
        .eq('invite_code', inviteCode)
        .maybeSingle();
      if (!invite || invite.status !== 'pending') return jsonResponse({ error: 'Invite not found' }, 404);
      if (invite.inviter_id !== caller.id) {
        const { data: perm } = await supabase
          .from('admin_athletes')
          .select('permission')
          .eq('admin_id', caller.id)
          .eq('athlete_id', invite.athlete_id)
          .maybeSingle();
        if (perm?.permission !== 'manage') return jsonResponse({ error: 'Forbidden' }, 403);
      }
      if (payload.referred_email && norm(payload.referred_email) !== norm(invite.email)) {
        return jsonResponse({ error: 'Email does not match the invite' }, 400);
      }
      referredEmail = invite.email;
      inviteType = invite.invite_type === 'athlete' ? 'athlete' : 'coparent';
    } else if (payload.referral_id) {
      referralId = payload.referral_id;
      // Refer-a-friend: the referral row must be the caller's own.
      const { data: referral } = await supabase
        .from('referrals')
        .select('referrer_user_id, referred_email')
        .eq('id', referralId)
        .maybeSingle();
      if (!referral || referral.referrer_user_id !== caller.id) {
        return jsonResponse({ error: 'Referral not found' }, 404);
      }
      // Cap refer-a-friend emails per user per day.
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const { count } = await supabase
        .from('referrals')
        .select('id', { count: 'exact', head: true })
        .eq('referrer_user_id', caller.id)
        .gte('created_at', since);
      if ((count ?? 0) > 20) return jsonResponse({ error: 'Too many invites today' }, 429);
      referredEmail = referral.referred_email;
    } else {
      return jsonResponse({ error: 'Missing referral_id or invite_code' }, 400);
    }

    if (!referredEmail) {
      return jsonResponse({ error: 'No email on the invite' }, 400);
    }

    // Look up referrer name
    const { data: userData } = await supabase.auth.admin.getUserById(referrerUserId);
    const referrerName =
      userData?.user?.user_metadata?.full_name ||
      userData?.user?.email?.split('@')[0] ||
      'A friend';

    const results: { channel: string; status: string; error?: string }[] = [];

    // Send email via SendGrid
    if (referredEmail && SENDGRID_API_KEY) {
      const slugMap: Record<string, string> = {
        referral: 'referral_invite',
        coparent: 'coparent_invite',
        athlete: 'athlete_invite',
      };
      const templateSlug = slugMap[inviteType] ?? 'referral_invite';

      // Try to load template from DB (editable via admin panel)
      const { data: tpl } = await supabase
        .from('email_templates')
        .select('subject, html_body')
        .eq('slug', templateSlug)
        .single();

      let subject: string;
      let html: string;
      if (tpl) {
        subject = tpl.subject;
        // Replace template variables
        const vars: Record<string, string> = {
          referrer_name: escapeHtml(referrerName),
          invite_code: inviteCode ? escapeHtml(inviteCode) : '',
          signup_url: inviteCode ? `https://rally-hub.com/auth?signup=true&amp;invite=${encodeURIComponent(inviteCode)}` : 'https://rally-hub.com/auth?signup=true',
        };
        html = tpl.html_body;
        for (const [key, val] of Object.entries(vars)) {
          html = html.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), val);
        }
      } else {
        // Fallback to hardcoded templates if DB lookup fails
        if (inviteType === 'athlete') {
          html = buildAthleteEmailHtml(referrerName, inviteCode!);
          subject = "You've been added to RALLY!";
        } else if (inviteType === 'coparent') {
          html = buildCoParentEmailHtml(referrerName, inviteCode!);
          subject = "You've been invited to join RALLY!";
        } else {
          html = buildReferralEmailHtml(referrerName);
          subject = "You've been invited to RALLY!";
        }
      }

      // Point the email's "Sign up" button at sign-up with the code pre-filled,
      // whichever template (admin-edited or built-in) was used.
      if (inviteCode) {
        const signup = `https://rally-hub.com/auth?signup=true&amp;invite=${encodeURIComponent(inviteCode)}`;
        html = html.replace(/href="https:\/\/rally-hub\.com\/?(auth\?signup=true)?"(?=[^>]*display:inline-block)/g, `href="${signup}"`);
      }

      const emailResult = await sendSendGridEmail(referredEmail, subject, html);
      results.push({ channel: 'email', status: emailResult.ok ? 'sent' : 'failed', error: emailResult.error });
    }

    // No SMS: RallyHUB never texts invites (parents copy and send from their own phone).

    // Update referral status if we have a referral_id
    if (referralId) {
      const hasSent = results.some((r) => r.status === 'sent');
      if (hasSent) {
        await supabase
          .from('referrals')
          .update({ status: 'sent' })
          .eq('id', referralId);
      }
    }

    return jsonResponse({ success: true, results });
  } catch (err) {
    console.error('send-referral edge function error:', err);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});

// ── SendGrid Email ────────────────────────────────────────

async function sendSendGridEmail(
  to: string,
  subject: string,
  html: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SENDGRID_API_KEY}`,
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: 'hello@rally-hub.com', name: 'RALLY' },
        subject,
        content: [{ type: 'text/html', value: html }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: errText };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}

// ── Twilio SMS ─────────────────────────────────────────────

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

// ── Email Templates ───────────────────────────────────────

function buildReferralEmailHtml(referrerName: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>You've been invited to RALLY!</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F3EE;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#F5F3EE;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" style="max-width:520px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 2px 8px rgba(30,58,95,0.06);">
          <!-- Header -->
          <tr>
            <td style="background-color:#1E3A5F;padding:28px 32px;text-align:center;">
              <a href="https://rally-hub.com" target="_blank" style="text-decoration:none;"><img src="https://rally-hub.com/rallyhub_lockup_white.png" alt="RallyHUB" style="height:100px;width:auto;" /></a>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 16px;color:#1E3A5F;font-size:22px;font-weight:700;">
                You've been invited to RALLY!
              </h2>
              <p style="margin:0 0 16px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                <strong>${escapeHtml(referrerName)}</strong> thinks you'd love RALLY — the volleyball family hub that keeps your tournament season organized.
              </p>
              <p style="margin:0 0 24px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                Track tournaments, manage travel bookings, coordinate with family — all in one place. No more digging through emails and group chats.
              </p>
              <!-- CTA Button -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="https://rally-hub.com" target="_blank" style="display:inline-block;background-color:#1E3A5F;color:#FFFFFF;text-decoration:none;font-size:16px;font-weight:700;padding:14px 40px;border-radius:12px;letter-spacing:0.3px;">
                      Get Started with RALLY
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #E8E2D8;text-align:center;">
              <p style="margin:0;color:#8FA8BF;font-size:12px;">
                RALLY by Quiet Standard LLC
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildAthleteEmailHtml(referrerName: string, inviteCode: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>You've been added to RALLY!</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F3EE;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#F5F3EE;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" style="max-width:520px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 2px 8px rgba(30,58,95,0.06);">
          <!-- Header -->
          <tr>
            <td style="background-color:#1E3A5F;padding:28px 32px;text-align:center;">
              <a href="https://rally-hub.com" target="_blank" style="text-decoration:none;"><img src="https://rally-hub.com/rallyhub_lockup_white.png" alt="RallyHUB" style="height:100px;width:auto;" /></a>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 16px;color:#1E3A5F;font-size:22px;font-weight:700;">
                You've been added to RALLY!
              </h2>
              <p style="margin:0 0 16px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                <strong>${escapeHtml(referrerName)}</strong> added you to RALLY so you can see your tournament schedule, team info, and travel details all in one place.
              </p>
              <p style="margin:0 0 8px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                Your invite code:
              </p>
              <!-- Invite Code -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center">
                    <div style="display:inline-block;background-color:#EFF6FF;border:2px solid #1E3A5F;border-radius:12px;padding:16px 32px;">
                      <span style="font-size:28px;font-weight:800;color:#1E3A5F;letter-spacing:4px;font-family:'Courier New',monospace;">
                        ${escapeHtml(inviteCode)}
                      </span>
                    </div>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 24px;color:#4A6B8A;font-size:14px;line-height:1.6;">
                Sign up at rally-hub.com and enter the code above to get started.
              </p>
              <!-- CTA Button -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="https://rally-hub.com" target="_blank" style="display:inline-block;background-color:#1E3A5F;color:#FFFFFF;text-decoration:none;font-size:16px;font-weight:700;padding:14px 40px;border-radius:12px;letter-spacing:0.3px;">
                      Join RALLY
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #E8E2D8;text-align:center;">
              <p style="margin:0;color:#8FA8BF;font-size:12px;">
                RALLY by Quiet Standard LLC
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildCoParentEmailHtml(referrerName: string, inviteCode: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>You've been invited to join RALLY!</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F3EE;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#F5F3EE;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" style="max-width:520px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 2px 8px rgba(30,58,95,0.06);">
          <!-- Header -->
          <tr>
            <td style="background-color:#1E3A5F;padding:28px 32px;text-align:center;">
              <a href="https://rally-hub.com" target="_blank" style="text-decoration:none;"><img src="https://rally-hub.com/rallyhub_lockup_white.png" alt="RallyHUB" style="height:100px;width:auto;" /></a>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 16px;color:#1E3A5F;font-size:22px;font-weight:700;">
                You've been invited to join RALLY!
              </h2>
              <p style="margin:0 0 16px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                <strong>${escapeHtml(referrerName)}</strong> has invited you to share access on RALLY — the volleyball family hub that keeps your tournament season organized.
              </p>
              <p style="margin:0 0 8px;color:#4A6B8A;font-size:15px;line-height:1.6;">
                Your invite code:
              </p>
              <!-- Invite Code -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center">
                    <div style="display:inline-block;background-color:#EFF6FF;border:2px solid #1E3A5F;border-radius:12px;padding:16px 32px;">
                      <span style="font-size:28px;font-weight:800;color:#1E3A5F;letter-spacing:4px;font-family:'Courier New',monospace;">
                        ${escapeHtml(inviteCode)}
                      </span>
                    </div>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 24px;color:#4A6B8A;font-size:14px;line-height:1.6;">
                Sign up at rally-hub.com, then enter the code above to link your account.
              </p>
              <!-- CTA Button -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="https://rally-hub.com" target="_blank" style="display:inline-block;background-color:#1E3A5F;color:#FFFFFF;text-decoration:none;font-size:16px;font-weight:700;padding:14px 40px;border-radius:12px;letter-spacing:0.3px;">
                      Join RALLY
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #E8E2D8;text-align:center;">
              <p style="margin:0;color:#8FA8BF;font-size:12px;">
                RALLY by Quiet Standard LLC
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Helpers ────────────────────────────────────────────────

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
