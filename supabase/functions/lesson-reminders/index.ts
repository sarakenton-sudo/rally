// lesson-reminders: called every 15 min by pg_cron (header x-cron-secret = CRON_SECRET).
//   Parents  — 24h (push + email) and 2h (push) before each confirmed lesson.
//   Players  — day-before confirmation to the athlete's own login (00089).
//   Coaches  — morning summary (7–11am local), 1h heads-up per lesson,
//              evening nudge (8–10pm local) about lessons that ended unpaid,
//              nightly 7pm tomorrow's schedule, Sunday 7pm week ahead (00089).
// Coaches turn any of these off for themselves or their families in
// coach_notification_settings (missing key = on).
// Each send is claimed with a conditional UPDATE first, so overlapping or
// retried runs never double-send. Opt-out: coaching_notification_prefs
// (lesson_reminders=false or push_enabled=false).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  parentReminderAction, coachHeadsUpDue, morningSummaryDue, eveningNudgeDue, needsUnpaidNudge, localParts,
  parentReminderText, coachHeadsUpText, morningSummaryText, unpaidNudgeText, fmtTime, dayWord,
  settingOn, athleteReminderAction, athleteDayBeforeText, weekAheadDue, tomorrowScheduleDue, tomorrowYmd,
  tomorrowScheduleText, weekAheadText, scheduleLine, localWeekday, type SlotSummary,
} from '../_shared/reminders.ts';
import { nightBeforeDue, weekAheadDue as familyWeekDue, nightBeforeText, weekAheadText as familyWeekText, gameTimeLabel, type FamilyItem } from '../_shared/familyAlerts.ts';
import { gameDayDue, gameDayText, streamDue, streamText, newTournamentsText, dayNumber, shortRange } from '../_shared/fanAlerts.ts';
import { renderNotification, emailHtml, sendEmail, type Fallback, type Vars } from '../_shared/templates.ts';

const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const SENDGRID_API_KEY = Deno.env.get('SENDGRID_API_KEY') ?? '';
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const DEFAULT_TZ = 'America/Chicago';
const H = 3_600_000;

const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

type Push = { userId: string; title: string; body: string; data: Record<string, unknown> };

/** Users who turned lesson reminders (or all coaching pushes) off. */
async function optedOut(userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const { data } = await db.from('coaching_notification_prefs').select('user_id, lesson_reminders, push_enabled').in('user_id', userIds);
  return new Set((data ?? []).filter((p: any) => p.lesson_reminders === false || p.push_enabled === false).map((p: any) => p.user_id));
}

async function sendPushes(pushes: Push[]) {
  if (!pushes.length) return 0;
  const ids = [...new Set(pushes.map((p) => p.userId))];
  const { data: tokens } = await db.from('push_tokens').select('user_id, token').in('user_id', ids);
  const byUser = new Map<string, string[]>();
  for (const t of (tokens ?? []) as any[]) byUser.set(t.user_id, [...(byUser.get(t.user_id) ?? []), t.token]);
  const messages = pushes.flatMap((p) => (byUser.get(p.userId) ?? []).map((to) => ({ to, title: p.title, body: p.body, sound: 'default', data: p.data })));
  for (let i = 0; i < messages.length; i += 100) {
    await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(messages.slice(i, i + 100)),
    }).catch((e) => console.error('[lesson-reminders] push', e));
  }
  return messages.length;
}

async function email(userId: string, subject: string, text: string): Promise<boolean> {
  if (!SENDGRID_API_KEY) return false;
  const { data } = await db.auth.admin.getUserById(userId);
  const to = data?.user?.email;
  if (!to) return false;
  return (await sendEmail(SENDGRID_API_KEY, to, subject, emailHtml(text))) === true;
}

/**
 * Render a notification from its admin template (falls back to built-in copy),
 * then queue the push and/or send the email per the template's channels.
 */
async function notify(
  userId: string, slug: string, vars: Vars, fallback: Fallback, data: Record<string, unknown>,
  pushes: Push[], counts: { emails: number },
): Promise<boolean> {
  const r = await renderNotification(db, slug, vars, fallback);
  if (r.push) pushes.push({ userId, title: r.title, body: r.body, data });
  if (r.email && (await email(userId, r.title, r.body))) counts.emails++;
  return r.push || r.email;
}

/** Claim a boolean flag on a booking; true only for the run that flipped it. */
async function claim(bookingId: string, column: 'reminder_sent_24h' | 'reminder_sent_2h' | 'coach_reminder_sent' | 'athlete_reminder_sent') {
  const { data } = await db.from('bookings').update({ [column]: true }).eq('id', bookingId).eq(column, false).select('id');
  return (data ?? []).length > 0;
}

/** Claim a once-per-day coach send for local date `ymd`. */
async function claimCoachDay(coachId: string, column: 'last_summary_date' | 'last_unpaid_nudge_date' | 'last_week_ahead_date' | 'last_tomorrow_date', ymd: string) {
  const { data } = await db.from('coaches').update({ [column]: ymd }).eq('id', coachId)
    .or(`${column}.is.null,${column}.neq.${ymd}`).select('id');
  return (data ?? []).length > 0;
}

type CoachSettings = { self?: Record<string, unknown>; clients?: Record<string, unknown> } | undefined;

/** Coach notification settings (00089) by coach id. */
async function coachSettings(coachIds: string[]): Promise<Map<string, CoachSettings>> {
  if (!coachIds.length) return new Map();
  const { data } = await db.from('coach_notification_settings').select('coach_id, self, clients').in('coach_id', coachIds);
  return new Map(((data ?? []) as any[]).map((r) => [r.coach_id, { self: r.self, clients: r.clients }]));
}

// ── Families: Sunday "week ahead" and night-before reminders (tournaments,
// games, lessons), by kid. Parents and co-parents of each athlete. ──
async function familyReminders(now: Date, pushes: Push[], counts: { emails: number }) {
  const out = { familyWeek: 0, familyNight: 0 };
  const tz = DEFAULT_TZ;
  const { ymd: today, hour } = localParts(now, tz);
  const weekday = localWeekday(now, tz);
  const doWeek = familyWeekDue(weekday, hour), doNight = nightBeforeDue(hour);
  if (!doWeek && !doNight) return out;
  const tomorrow = tomorrowYmd(now, tz);
  const end = localParts(new Date(now.getTime() + 7 * 24 * H), tz).ymd;
  const from = doWeek ? tomorrow : tomorrow, to = doWeek ? end : tomorrow;

  const items: (FamilyItem & { athleteId: string })[] = [];
  const { data: tours } = await db.from('tournaments')
    .select('name, start_date, seasons!inner(athlete_id, archived_at, athletes(first_name))')
    .gte('start_date', from).lte('start_date', to).limit(1000);
  for (const t of (tours ?? []) as any[]) {
    if (t.seasons?.archived_at) continue;
    items.push({ kind: 'tournament', athleteId: t.seasons.athlete_id, athlete: t.seasons.athletes?.first_name ?? '', title: t.name, day: t.start_date });
  }
  const { data: games } = await db.from('team_events')
    .select('*, seasons!inner(athlete_id, archived_at, athletes(first_name))')
    .gte('date', from).lte('date', to).neq('event_type', 'practice').limit(2000);
  for (const g of (games ?? []) as any[]) {
    if (g.seasons?.archived_at) continue;
    const title = g.event_type === 'game' && g.opponent ? `${g.home_away === 'away' ? '@' : 'vs'} ${g.opponent}` : g.name;
    items.push({ kind: 'game', athleteId: g.seasons.athlete_id, athlete: g.seasons.athletes?.first_name ?? '', title, day: g.date, time: gameTimeLabel(g.time, g.timezone) });
  }
  if (doWeek) {
    const { data: lessons } = await db.from('booking_requests')
      .select('athlete_id, athletes(first_name), session_types(name), coaches(display_name), slots!inner(starts_at), bookings(status)')
      .eq('status', 'accepted').gte('slots.starts_at', `${tomorrow}T00:00:00Z`).lte('slots.starts_at', `${end}T23:59:59Z`).limit(2000);
    for (const l of (lessons ?? []) as any[]) {
      if ((l.bookings ?? []).some((b: any) => b.status === 'cancelled')) continue;
      const at = new Date(l.slots.starts_at);
      items.push({ kind: 'lesson', athleteId: l.athlete_id, athlete: l.athletes?.first_name ?? '', title: `${l.session_types?.name ?? 'Lesson'} with ${l.coaches?.display_name ?? 'coach'}`, day: localParts(at, tz).ymd, time: fmtTime(at, tz) });
    }
  }
  if (!items.length) return out;

  // Who hears about each athlete: their parents and co-parents.
  const athleteIds = [...new Set(items.map((i) => i.athleteId))];
  const { data: links } = await db.from('admin_athletes').select('admin_id, athlete_id').in('athlete_id', athleteIds);
  const byUser = new Map<string, typeof items>();
  for (const l of (links ?? []) as any[]) {
    for (const i of items.filter((x) => x.athleteId === l.athlete_id)) byUser.set(l.admin_id, [...(byUser.get(l.admin_id) ?? []), i]);
  }
  const { data: prefs } = await db.from('coaching_notification_prefs').select('user_id, push_enabled').in('user_id', [...byUser.keys()]);
  const off = new Set(((prefs ?? []) as any[]).filter((p) => p.push_enabled === false).map((p) => p.user_id));

  for (const [userId, list] of byUser) {
    if (off.has(userId)) continue;
    const kind = doWeek ? 'week_ahead' : 'night_before';
    const mine = doWeek ? list : list.filter((i) => i.day === tomorrow);
    if (!mine.length) continue;
    // Claim first so overlapping runs never double-send.
    const { error } = await db.from('family_reminders_sent').insert({ user_id: userId, kind, ref_day: doWeek ? today : tomorrow });
    if (error) continue;
    const data = { type: 'family_reminder' };
    let sent: boolean;
    if (doWeek) {
      const fb = familyWeekText(mine);
      sent = await notify(userId, 'family_week_ahead', fb.vars, { title: fb.title, body: fb.body, channels: ['push'] }, data, pushes, counts);
    } else {
      const fb = nightBeforeText(mine);
      sent = await notify(userId, 'family_night_before', { items: fb.body }, { ...fb, channels: ['push'] }, data, pushes, counts);
    }
    if (!sent) continue;
    if (doWeek) out.familyWeek++; else out.familyNight++;
  }
  return out;
}

// ── Guests on the app (fans): game day, live stream, new tournaments ──
async function fanAlerts(now: Date, pushes: Push[], counts: { emails: number }) {
  const out = { fanGameDay: 0, fanStream: 0, fanNew: 0 };
  const { ymd: today, hour } = localParts(now, DEFAULT_TZ);
  const fansOf = async (rpc: string, args: Record<string, string>) =>
    (((await db.rpc(rpc, args)).data as string[] | null) ?? []).filter(Boolean);
  const cols = 'id, name, start_date, end_date, venues, streaming_links, created_at, fan_gameday_sent_on, fan_stream_sent_url, fan_new_sent_at, seasons!inner(athlete_id, default_stream_url, athletes(first_name))';

  const { data: live } = await db.from('tournaments').select(cols).lte('start_date', today).gte('end_date', today).limit(500);
  for (const t of (live ?? []) as any[]) {
    const athlete = t.seasons?.athletes?.first_name ?? 'Your athlete';
    const link = t.streaming_links?.[0];
    const stream = link?.url ?? t.seasons?.default_stream_url ?? null;
    const label = link?.label || (stream ? 'the stream' : null);
    const data = { type: 'fan_update', tournamentId: t.id };
    if (gameDayDue(today, hour, t)) {
      const { data: claimed } = await db.from('tournaments').update({ fan_gameday_sent_on: today, fan_stream_sent_url: stream })
        .eq('id', t.id).or(`fan_gameday_sent_on.is.null,fan_gameday_sent_on.neq.${today}`).select('id');
      if (!claimed?.length) continue;
      const venue = (t.venues ?? []).find((v: any) => v.is_confirmed) ?? t.venues?.[0];
      const dayNum = dayNumber(t.start_date, today);
      const fb = gameDayText({ athlete, name: t.name, dayNum, days: dayNumber(t.start_date, t.end_date || t.start_date), venue: venue?.label, stream: label });
      const vars = {
        athlete, tournament: t.name, day_number: dayNum,
        venue: venue?.label ? ` · ${venue.label}` : '', watch: label ? ` · Watch on ${label}` : '',
      };
      const slug = dayNum === 1 ? 'fan_game_day_first' : 'fan_game_day_next';
      for (const u of await fansOf('tournament_fan_user_ids', { p_tournament_id: t.id })) {
        await notify(u, slug, vars, { ...fb, channels: ['push'] }, data, pushes, counts);
      }
      out.fanGameDay++;
    } else if (streamDue(today, t, stream)) {
      const q = db.from('tournaments').update({ fan_stream_sent_url: stream }).eq('id', t.id);
      const { data: claimed } = await (t.fan_stream_sent_url == null ? q.is('fan_stream_sent_url', null) : q.eq('fan_stream_sent_url', t.fan_stream_sent_url)).select('id');
      if (!claimed?.length) continue;
      const fb = streamText({ athlete, name: t.name, label: label! });
      for (const u of await fansOf('tournament_fan_user_ids', { p_tournament_id: t.id })) {
        await notify(u, 'fan_stream_live', { athlete, tournament: t.name, stream: label }, { ...fb, channels: ['push'] }, data, pushes, counts);
      }
      out.fanStream++;
    }
  }

  // New tournaments: wait 30 min so an import or a few quick adds become one push per athlete.
  const { data: added } = await db.from('tournaments').select(cols).is('fan_new_sent_at', null)
    .lt('created_at', new Date(now.getTime() - 0.5 * H).toISOString()).limit(500);
  const byAthlete = new Map<string, any[]>();
  for (const t of (added ?? []) as any[]) byAthlete.set(t.seasons.athlete_id, [...(byAthlete.get(t.seasons.athlete_id) ?? []), t]);
  for (const [athleteId, ts] of byAthlete) {
    const { data: claimed } = await db.from('tournaments').update({ fan_new_sent_at: now.toISOString() })
      .in('id', ts.map((t) => t.id)).is('fan_new_sent_at', null).select('id, name, start_date, end_date');
    const upcoming = ((claimed ?? []) as any[]).filter((t) => (t.end_date || t.start_date) >= today);
    if (!upcoming.length) continue;
    const athlete = ts[0].seasons?.athletes?.first_name ?? 'your athlete';
    const fb = newTournamentsText(athlete, upcoming);
    const first = [...upcoming].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
    const vars = { athlete, count: upcoming.length, tournament: first.name, dates: shortRange(first.start_date, first.end_date) };
    const slug = upcoming.length === 1 ? 'fan_new_tournament' : 'fan_new_tournaments';
    const data = upcoming.length === 1 ? { type: 'fan_update', tournamentId: upcoming[0].id } : { type: 'fan_update' };
    for (const u of await fansOf('athlete_fan_user_ids', { p_athlete_id: athleteId })) {
      await notify(u, slug, vars, { ...fb, channels: ['push'] }, data, pushes, counts);
    }
    out.fanNew++;
  }
  return out;
}

serve(async (req: Request) => {
  if (!CRON_SECRET || req.headers.get('x-cron-secret') !== CRON_SECRET) return json({ error: 'forbidden' }, 403);

  const now = new Date();
  const pushes: Push[] = [];
  const counts = { parent24h: 0, parent2h: 0, athleteDayBefore: 0, coachHeadsUp: 0, summaries: 0, unpaidNudges: 0, weekAhead: 0, tomorrow: 0, emails: 0 };

  // ── Upcoming confirmed lessons (next 26h): parent reminders, coach heads-up, morning summary ──
  const { data: upcoming, error } = await db
    .from('bookings')
    .select(`
      id, parent_user_id, price_cents, created_at, reminder_sent_24h, reminder_sent_2h, coach_reminder_sent, athlete_reminder_sent,
      coaches(id, user_id, display_name, default_timezone, last_summary_date),
      athletes(first_name, user_id),
      slots!bookings_slot_id_fkey!inner(id, starts_at, facilities(label))
    `)
    .eq('status', 'confirmed')
    .gt('slots.starts_at', now.toISOString())
    .lte('slots.starts_at', new Date(now.getTime() + 26 * H).toISOString())
    .limit(1000);
  if (error) return json({ error: error.message }, 500);
  const rows = (upcoming ?? []) as any[];

  const out = await optedOut([...new Set(rows.flatMap((b) => [b.parent_user_id, b.coaches?.user_id, b.athletes?.user_id]).filter(Boolean))]);
  const settings = await coachSettings([...new Set(rows.map((b) => b.coaches?.id).filter(Boolean))]);

  // Parents
  for (const b of rows) {
    const tz = b.coaches?.default_timezone || DEFAULT_TZ;
    const startsAt = new Date(b.slots.starts_at);
    const action = parentReminderAction(now, {
      startsAt, createdAt: new Date(b.created_at), sent24h: b.reminder_sent_24h, sent2h: b.reminder_sent_2h,
    }, tz);
    if (!action) continue;
    const column = action.endsWith('24h') ? 'reminder_sent_24h' : 'reminder_sent_2h';
    if (!(await claim(b.id, column))) continue;
    // Within 2h the 24h reminder is moot: mark it too so it never fires late.
    if (column === 'reminder_sent_2h' && !b.reminder_sent_24h) await claim(b.id, 'reminder_sent_24h');
    const kind = action.endsWith('24h') ? '24h' : '2h';
    // The coach can turn either reminder off for all their families.
    const clientOn = settingOn(settings.get(b.coaches?.id), 'clients', kind === '24h' ? 'reminder_24h' : 'reminder_2h');
    if (action.startsWith('skip') || out.has(b.parent_user_id) || !clientOn) continue;

    const facility = b.slots.facilities?.label ?? null;
    const athlete = b.athletes?.first_name ?? 'Your athlete';
    const coachName = b.coaches?.display_name ?? 'your coach';
    const fb = parentReminderText(kind, { athlete, coach: coachName, facility, startsAt, now, tz });
    await notify(b.parent_user_id, kind === '24h' ? 'lesson_reminder_24h' : 'lesson_reminder_2h', {
      athlete, coach: coachName, time: fmtTime(startsAt, tz), where: facility ? ` · ${facility}` : '', facility: facility ?? '',
      day: dayWord(now, startsAt, tz).replace(/^./, (c) => c.toUpperCase()),
    }, { ...fb, channels: kind === '24h' ? ['push', 'email'] : ['push'] }, { type: 'lesson_reminder', bookingId: b.id }, pushes, counts);
    if (kind === '24h') counts.parent24h++; else counts.parent2h++;
  }

  // Players: day-before confirmation to the athlete's own login (not a second copy to the parent).
  for (const b of rows) {
    const athleteUser = b.athletes?.user_id;
    if (!athleteUser || athleteUser === b.parent_user_id || b.athlete_reminder_sent) continue;
    const tz = b.coaches?.default_timezone || DEFAULT_TZ;
    const startsAt = new Date(b.slots.starts_at);
    const action = athleteReminderAction(now, { startsAt, createdAt: new Date(b.created_at), sent: b.athlete_reminder_sent }, tz);
    if (!action || !(await claim(b.id, 'athlete_reminder_sent'))) continue;
    if (action === 'skip' || out.has(athleteUser) || !settingOn(settings.get(b.coaches?.id), 'clients', 'day_before_athlete')) continue;
    const facility = b.slots.facilities?.label ?? null;
    const coachName = b.coaches?.display_name ?? 'your coach';
    const fb = athleteDayBeforeText({ coach: coachName, facility, startsAt, now, tz });
    await notify(athleteUser, 'lesson_day_before_athlete', {
      day: dayWord(now, startsAt, tz), time: fmtTime(startsAt, tz), coach: coachName,
      where: facility ? ` · ${facility}` : '', facility: facility ?? '',
    }, { ...fb, channels: ['push'] }, { type: 'lesson_reminder', bookingId: b.id }, pushes, counts);
    counts.athleteDayBefore++;
  }

  // Coaches: group by coach, then by slot (a group lesson is one heads-up).
  const byCoach = new Map<string, { coach: any; bookings: any[] }>();
  for (const b of rows) {
    if (!b.coaches?.id) continue;
    const e = byCoach.get(b.coaches.id) ?? { coach: b.coaches, bookings: [] };
    e.bookings.push(b);
    byCoach.set(b.coaches.id, e);
  }
  for (const { coach, bookings } of byCoach.values()) {
    if (out.has(coach.user_id)) continue;
    const tz = coach.default_timezone || DEFAULT_TZ;
    const cs = settings.get(coach.id);

    // 1h heads-up per slot
    const bySlot = new Map<string, any[]>();
    for (const b of bookings) bySlot.set(b.slots.id, [...(bySlot.get(b.slots.id) ?? []), b]);
    for (const group of bySlot.values()) {
      const startsAt = new Date(group[0].slots.starts_at);
      const due = group.filter((b) => coachHeadsUpDue(now, startsAt, b.coach_reminder_sent));
      if (!due.length) continue;
      const claimed: any[] = [];
      for (const b of due) if (await claim(b.id, 'coach_reminder_sent')) claimed.push(b);
      if (!claimed.length || !settingOn(cs, 'self', 'heads_up')) continue;
      const names = group.map((b) => b.athletes?.first_name ?? 'athlete');
      const facility = group[0].slots.facilities?.label ?? null;
      const fb = coachHeadsUpText({ athletes: names, facility, startsAt, tz });
      await notify(coach.user_id, 'coach_lesson_heads_up', {
        athletes: names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(' & '),
        time: fmtTime(startsAt, tz), where: facility ? ` · ${facility}` : '', facility: facility ?? '',
      }, { ...fb, channels: ['push'] }, { type: 'coach_lesson_reminder', bookingId: claimed[0].id }, pushes, counts);
      counts.coachHeadsUp++;
    }

    // Morning summary of today's lessons
    if (settingOn(cs, 'self', 'morning_summary') && morningSummaryDue(now, tz, coach.last_summary_date)) {
      const today = localParts(now, tz).ymd;
      const todays = bookings.filter((b) => localParts(new Date(b.slots.starts_at), tz).ymd === today);
      if (todays.length && (await claimCoachDay(coach.id, 'last_summary_date', today))) {
        const slots = new Set(todays.map((b) => b.slots.id));
        const firstAt = new Date(Math.min(...todays.map((b) => new Date(b.slots.starts_at).getTime())));
        const totalCents = todays.reduce((s, b) => s + (b.price_cents ?? 0), 0);
        const fb = morningSummaryText({ lessons: slots.size, firstAt, totalCents, tz });
        await notify(coach.user_id, 'coach_daily_summary', {
          lessons: plural(slots.size, 'lesson'), first_time: fmtTime(firstAt, tz),
          total: totalCents ? ` · ${money(totalCents)}` : '', amount: totalCents ? money(totalCents) : '',
        }, { ...fb, channels: ['push'] }, { type: 'coach_daily_summary' }, pushes, counts);
        counts.summaries++;
      }
    }
  }

  // ── Evening nudge: lessons that ended in the last 48h and are still unpaid ──
  const { data: unpaid } = await db
    .from('bookings')
    .select(`
      id, status, payment_status, price_cents, charge_due_at, unpaid_nudge_count,
      coaches(id, user_id, default_timezone, last_unpaid_nudge_date),
      slots!bookings_slot_id_fkey!inner(ends_at)
    `)
    .in('status', ['confirmed', 'completed'])
    .in('payment_status', ['pending', 'authorized', 'failed'])
    .lt('unpaid_nudge_count', 2)
    .lte('slots.ends_at', now.toISOString())
    .gte('slots.ends_at', new Date(now.getTime() - 48 * H).toISOString())
    .limit(1000);
  const unpaidByCoach = new Map<string, { coach: any; lessons: any[] }>();
  for (const b of (unpaid ?? []) as any[]) {
    if (!b.coaches?.id) continue;
    const ok = needsUnpaidNudge(now, {
      status: b.status, paymentStatus: b.payment_status, endsAt: new Date(b.slots.ends_at),
      chargeDueAt: b.charge_due_at ? new Date(b.charge_due_at) : null, nudgeCount: b.unpaid_nudge_count, priceCents: b.price_cents,
    });
    if (!ok) continue;
    const e = unpaidByCoach.get(b.coaches.id) ?? { coach: b.coaches, lessons: [] };
    e.lessons.push(b);
    unpaidByCoach.set(b.coaches.id, e);
  }
  const unpaidOut = await optedOut([...unpaidByCoach.values()].map((e) => e.coach.user_id));
  const unpaidSettings = await coachSettings([...unpaidByCoach.keys()]);
  for (const { coach, lessons } of unpaidByCoach.values()) {
    const tz = coach.default_timezone || DEFAULT_TZ;
    if (unpaidOut.has(coach.user_id) || !settingOn(unpaidSettings.get(coach.id), 'self', 'unpaid_nudge')) continue;
    if (!eveningNudgeDue(now, tz, coach.last_unpaid_nudge_date)) continue;
    if (!(await claimCoachDay(coach.id, 'last_unpaid_nudge_date', localParts(now, tz).ymd))) continue;
    for (const l of lessons) {
      await db.from('bookings').update({ unpaid_nudge_count: l.unpaid_nudge_count + 1 }).eq('id', l.id).eq('unpaid_nudge_count', l.unpaid_nudge_count);
    }
    const totalCents = lessons.reduce((s, l) => s + (l.price_cents ?? 0), 0);
    const fb = unpaidNudgeText({ lessons: lessons.length, totalCents });
    await notify(coach.user_id, 'coach_unpaid_nudge', {
      lessons: plural(lessons.length, 'lesson'), total: money(totalCents),
    }, { ...fb, channels: ['push', 'email'] }, { type: 'unpaid_lessons' }, pushes, counts);
    counts.unpaidNudges++;
  }

  // ── Coach evenings (7–10pm local): tomorrow's schedule; on Sundays the week ahead (tomorrow folded in) ──
  const { data: week } = await db
    .from('bookings')
    .select(`
      id, price_cents,
      coaches(id, user_id, default_timezone, last_week_ahead_date, last_tomorrow_date),
      athletes(first_name),
      slots!bookings_slot_id_fkey!inner(id, starts_at, facility_status)
    `)
    .eq('status', 'confirmed')
    .gt('slots.starts_at', now.toISOString())
    .lte('slots.starts_at', new Date(now.getTime() + 8 * 24 * H).toISOString())
    .limit(5000);
  const weekByCoach = new Map<string, { coach: any; slots: Map<string, SlotSummary> }>();
  for (const b of (week ?? []) as any[]) {
    if (!b.coaches?.id) continue;
    const e = weekByCoach.get(b.coaches.id) ?? { coach: b.coaches, slots: new Map() };
    const s0 = e.slots.get(b.slots.id) ?? { startsAt: new Date(b.slots.starts_at), athletes: [], priceCents: 0, gymReserved: b.slots.facility_status === 'reserved' };
    s0.athletes.push(b.athletes?.first_name ?? 'athlete');
    s0.priceCents += b.price_cents ?? 0;
    e.slots.set(b.slots.id, s0);
    weekByCoach.set(b.coaches.id, e);
  }
  const eveningOut = await optedOut([...weekByCoach.values()].map((e) => e.coach.user_id));
  const eveningSettings = await coachSettings([...weekByCoach.keys()]);
  for (const { coach, slots } of weekByCoach.values()) {
    if (eveningOut.has(coach.user_id)) continue;
    const tz = coach.default_timezone || DEFAULT_TZ;
    const cs = eveningSettings.get(coach.id);
    const all = [...slots.values()];
    const tmrYmd = tomorrowYmd(now, tz);
    const tomorrow = all.filter((x) => localParts(x.startsAt, tz).ymd === tmrYmd);
    const sevenDays = all.filter((x) => x.startsAt.getTime() <= now.getTime() + 7 * 24 * H);
    const today = localParts(now, tz).ymd;
    const wantTomorrow = tomorrow.length > 0 && settingOn(cs, 'self', 'tomorrow_schedule') && tomorrowScheduleDue(now, tz, coach.last_tomorrow_date);

    if (sevenDays.length && settingOn(cs, 'self', 'week_ahead') && weekAheadDue(now, tz, coach.last_week_ahead_date)) {
      if (!(await claimCoachDay(coach.id, 'last_week_ahead_date', today))) continue;
      const folded = wantTomorrow && (await claimCoachDay(coach.id, 'last_tomorrow_date', today));
      const fb = weekAheadText(sevenDays, folded ? tomorrow : [], tz);
      await notify(coach.user_id, 'coach_week_ahead', fb.vars, { title: fb.title, body: fb.body, channels: ['push'] },
        { type: 'coach_week_ahead' }, pushes, counts);
      counts.weekAhead++;
      continue;
    }
    if (wantTomorrow && (await claimCoachDay(coach.id, 'last_tomorrow_date', today))) {
      const fb = tomorrowScheduleText(tomorrow, tz);
      await notify(coach.user_id, 'coach_tomorrow_schedule', {
        lessons: plural(tomorrow.length, 'lesson'), schedule: scheduleLine(tomorrow, tz),
      }, { ...fb, channels: ['push'] }, { type: 'coach_tomorrow_schedule' }, pushes, counts);
      counts.tomorrow++;
    }
  }

  const fans = await fanAlerts(now, pushes, counts);
  const family = await familyReminders(now, pushes, counts).catch((e) => { console.error('[family reminders]', e); return {}; });
  const delivered = await sendPushes(pushes);
  return json({ ...counts, ...fans, ...family, pushes: pushes.length, delivered });
});
