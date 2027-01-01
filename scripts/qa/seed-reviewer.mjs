#!/usr/bin/env node
// Seed the App Store reviewer demo accounts: a parent with an upcoming season
// (tournaments, hotels, flights, guests, saved logins) and a coach with a
// published booking page, lesson types, open times and booked lessons with
// that parent. Safe to rerun: finds what exists, creates what's missing, and
// moves tournament/travel dates so the demo always looks upcoming.
//
// Usage (values come from the environment; nothing is stored in this file):
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… \
//   DEMO_PARENT_EMAIL=… DEMO_PARENT_PASSWORD=… \
//   DEMO_COACH_EMAIL=… DEMO_COACH_PASSWORD=… \
//   node scripts/qa/seed-reviewer.mjs --yes
// or keep them in an untracked file:  node --env-file=.env.reviewer scripts/qa/seed-reviewer.mjs --yes
// (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY work as fallbacks.)
//
// SUPABASE_SERVICE_ROLE_KEY is optional: without it the two users are made with
// a normal sign-up (or signed in, if they exist). All data
// is written signed in as those users with the anon key, so RLS and triggers
// run exactly as in the app (e.g. saved-login passwords go into the Vault).
// Without --yes it only prints which project it would write to.
import { createClient } from '@supabase/supabase-js';

const env = (k, ...alts) => [k, ...alts].map((x) => process.env[x]).find(Boolean);
const URL = env('SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL');
const SERVICE = env('SUPABASE_SERVICE_ROLE_KEY');
const ANON = env('SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_ANON_KEY');
const PARENT = { email: env('DEMO_PARENT_EMAIL'), password: env('DEMO_PARENT_PASSWORD') };
const COACH = { email: env('DEMO_COACH_EMAIL'), password: env('DEMO_COACH_PASSWORD') };

const missing = Object.entries({ SUPABASE_URL: URL, SUPABASE_ANON_KEY: ANON,
  DEMO_PARENT_EMAIL: PARENT.email, DEMO_PARENT_PASSWORD: PARENT.password, DEMO_COACH_EMAIL: COACH.email, DEMO_COACH_PASSWORD: COACH.password })
  .filter(([, v]) => !v).map(([k]) => k);
if (missing.length) { console.error(`Missing env: ${missing.join(', ')}`); process.exit(1); }
console.log(`Target project: ${URL}\nParent: ${PARENT.email}\nCoach:  ${COACH.email}`);
if (!process.argv.includes('--yes')) { console.log('\nDry run. Re-run with --yes to write.'); process.exit(0); }

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = SERVICE ? createClient(URL, SERVICE, opts) : null;
const anon = () => createClient(URL, ANON, opts);
let failures = 0;
const ok = (b, m) => { console.log(`${b ? '✓' : '✗'} ${m}`); if (!b) failures++; return b; };
const must = (r, m) => { if (r.error) { ok(false, `${m} — ${r.error.message}`); process.exit(1); } return r.data; };

// ---------- dates (local calendar days, relative to today) ----------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const nextSat = (weeksOut) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7) + 7 * weeksOut); return ymd(d); };
const seasonYear = (() => { const d = new Date(); const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${y + 1}`; })();
// Lesson times: 5 PM US Central (23:00 UTC in winter, 22:00 in summer is close enough).
const lessonAt = (daysFromNow, hourUtc = 23) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + daysFromNow); d.setUTCHours(hourUtc, 0, 0, 0); return d; };

// ---------- users ----------
async function findUser(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const u = data.users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
    if (u || data.users.length < 200) return u ?? null;
  }
  return null;
}

async function ensureUser({ email, password }, accountType, displayName) {
  const meta = { account_type: accountType, full_name: displayName };
  if (!admin) {
    const c = anon();
    let s = await c.auth.signInWithPassword({ email, password });
    if (s.error) {
      must(await c.auth.signUp({ email, password, options: { data: meta } }), `create ${accountType} user`);
      s = await c.auth.signInWithPassword({ email, password });
    }
    must(s, `${accountType} sign-in`);
    ok(true, `${accountType} user ready`);
    return { c, uid: s.data.user.id };
  }
  const found = await findUser(email);
  if (found) {
    const r = await admin.auth.admin.updateUserById(found.id, { password, email_confirm: true, user_metadata: { ...found.user_metadata, ...meta } });
    must(r, `update ${accountType} user`);
    ok(true, `${accountType} user exists (confirmed, password set from env)`);
  } else {
    const r = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: meta });
    must(r, `create ${accountType} user`);
    ok(true, `${accountType} user created`);
  }
  const c = anon();
  const s = await c.auth.signInWithPassword({ email, password });
  must(s, `${accountType} sign-in`);
  return { c, uid: s.data.user.id };
}

// =====================================================================
// PARENT
// =====================================================================
const { c: parent, uid: parentId } = await ensureUser(PARENT, 'parent', 'Jordan Carter');

const t1 = nextSat(1), t2 = nextSat(3), t3 = nextSat(6);
const TOURNAMENTS = [
  { name: 'Lone Star Classic', start_date: t1, end_date: plus(t1, 1), location_city: 'Dallas, TX',
    venues: [{ label: 'Kay Bailey Hutchison Convention Center', address: '650 S Griffin St, Dallas, TX 75202', is_confirmed: true }] },
  { name: 'Salt Lake Showdown', start_date: t2, end_date: plus(t2, 2), location_city: 'Salt Lake City, UT',
    venues: [{ label: 'Salt Palace Convention Center', address: '100 S West Temple, Salt Lake City, UT 84101', is_confirmed: true }] },
  { name: 'Music City Invitational', start_date: t3, end_date: plus(t3, 1), location_city: 'Nashville, TN',
    venues: [{ label: 'Music City Center', address: '201 Rep. John Lewis Way S, Nashville, TN 37203', is_confirmed: true }] },
].map((t) => ({ ...t, travel_required: true }));

const { data: athletesNow } = await parent.from('athletes').select('id').limit(1);
if (!athletesNow?.length) {
  // Same RPC the app's onboarding uses. It resets the family's data, so only on first run.
  const r = await parent.rpc('setup_onboarding', {
    p_athlete_name: 'Avery Carter', p_team_name: 'Hill Country 14 Black', p_club_name: 'Hill Country Volleyball',
    p_season_year: seasonYear, p_team_code: null, p_streaming_url: null,
    p_gmail_connected: false, p_gmail_email: null, p_trusted_sender_emails: [],
    p_tournaments: TOURNAMENTS, p_additional_athletes: [],
    p_guests: [
      { name: 'Grandma Carter', relationship: 'Grandparent', phone: '5125550101' },
      { name: 'Grandpa Carter', relationship: 'Grandparent', phone: '5125550102' },
      { name: 'Aunt Sam', relationship: 'Family', phone: '5125550103' },
    ],
  });
  ok(!r.error, `family, team, 3 tournaments and guests${r.error ? ' — ' + r.error.message : ''}`);
} else ok(true, 'family already set up');

// After onboarding, which clears it.
await parent.from('user_profiles').update({ display_name: 'Jordan Carter' }).eq('id', parentId);
const athlete = must(await parent.from('athletes').select('id, first_name').order('created_at').limit(1).single(), 'read athlete');
const season = must(await parent.from('seasons').select('id').eq('athlete_id', athlete.id).order('created_at', { ascending: false }).limit(1).single(), 'read season');
await parent.from('seasons').update({ team_code: 'HC14BLK' }).eq('id', season.id);
await parent.from('athletes').update({ grad_year: Number(seasonYear.slice(0, 4)) + 4 }).eq('id', athlete.id); // a 14U player
await parent.from('admin_config').update({ active_season_id: season.id }).eq('user_id', parentId);

// Tournaments: find by name in this season; create, or move dates forward if they've passed.
const tours = {};
for (const t of TOURNAMENTS) {
  const { data: found } = await parent.from('tournaments').select('id, start_date').eq('season_id', season.id).eq('name', t.name).limit(1);
  if (found?.length) {
    const upd = { travel_required: true, location_city: t.location_city, venues: t.venues };
    if (found[0].start_date < ymd(new Date())) Object.assign(upd, { start_date: t.start_date, end_date: t.end_date });
    await parent.from('tournaments').update(upd).eq('id', found[0].id);
    tours[t.name] = { id: found[0].id, ...t, ...(upd.start_date ? {} : { start_date: found[0].start_date }) };
  } else {
    const r = await parent.from('tournaments').insert({ season_id: season.id, status: 'upcoming', streaming_links: [], ...t }).select('id').single();
    if (ok(!r.error, `tournament ${t.name}${r.error ? ' — ' + r.error.message : ''}`)) tours[t.name] = { id: r.data.id, ...t };
  }
}
// Re-read actual dates (an existing future tournament keeps its own).
for (const t of Object.values(tours)) {
  const { data } = await parent.from('tournaments').select('start_date, end_date').eq('id', t.id).single();
  if (data) Object.assign(t, data);
}
ok(Object.keys(tours).length === 3, '3 upcoming travel tournaments');
await parent.from('tournaments').update({
  schedule_link: 'https://www.advancedeventsystems.com', ticket_link: 'https://www.advancedeventsystems.com',
  streaming_links: [{ label: 'BallerTV', url: 'https://www.ballertv.com' }],
}).eq('id', tours['Lone Star Classic']?.id);

// Hotels (find by reservation number).
const dal = tours['Lone Star Classic'], slc = tours['Salt Lake Showdown'];
const HOTELS = [
  dal && { tournament_id: dal.id, hotel_name: 'Hilton Garden Inn Dallas Downtown', platform: 'Direct', reservation_number: 'DEMO84213307',
    check_in: plus(dal.start_date, -1), check_out: dal.end_date,
    // A few days out, so the cancel-by countdown shows on Home and Travel.
    cancellation_deadline: plus(ymd(new Date()), 4),
    cost: 389, address: '1600 Commerce St, Dallas, TX 75201', notes: 'King room · free cancellation until the deadline' },
  slc && { tournament_id: slc.id, hotel_name: 'Hyatt Regency Salt Lake City', platform: 'Bonvoy', reservation_number: 'DEMO55120948',
    check_in: plus(slc.start_date, -1), check_out: slc.end_date, cancellation_deadline: plus(slc.start_date, -7),
    cost: 612, address: '170 S West Temple, Salt Lake City, UT 84101', notes: 'Two queens · team block' },
].filter(Boolean);
for (const h of HOTELS) {
  const row = { created_by_user_id: parentId, booking_name: 'Jordan Carter', booked_by: 'Jordan Carter', is_backup: false, status: 'confirmed', ...h };
  const { data: found } = await parent.from('hotel_bookings').select('id').eq('reservation_number', h.reservation_number).limit(1);
  const r = found?.length
    ? await parent.from('hotel_bookings').update(row).eq('id', found[0].id)
    : await parent.from('hotel_bookings').insert(row);
  ok(!r.error, `hotel ${h.hotel_name}${r.error ? ' — ' + r.error.message : ''}`);
}

// Flights (find by confirmation code).
const FLIGHTS = [
  dal && { tournament_id: dal.id, airline: 'Southwest', confirmation_code: 'DEMOSW', flight_number: 'WN 1428',
    departure_date: plus(dal.start_date, -1), return_date: dal.end_date, departure_time: '4:35 PM', arrival_time: '5:45 PM', seat_number: null },
  slc && { tournament_id: slc.id, airline: 'Delta', confirmation_code: 'DEMODL', flight_number: 'DL 2291',
    departure_date: plus(slc.start_date, -1), return_date: slc.end_date, departure_time: '9:10 AM', arrival_time: '11:02 AM', seat_number: '22C' },
].filter(Boolean);
for (const f of FLIGHTS) {
  const row = { created_by_user_id: parentId, booked_by: 'Jordan Carter', traveler_names: ['Jordan Carter', 'Avery Carter'], cost: 642, ...f };
  const { data: found } = await parent.from('flight_bookings').select('id').eq('confirmation_code', f.confirmation_code).limit(1);
  const r = found?.length
    ? await parent.from('flight_bookings').update(row).eq('id', found[0].id)
    : await parent.from('flight_bookings').insert(row);
  ok(!r.error, `flight ${f.airline} ${f.flight_number}${r.error ? ' — ' + r.error.message : ''}`);
}

// Guests + RSVPs.
const GUESTS = [['Grandma Carter', 'Grandparent', '5125550101'], ['Grandpa Carter', 'Grandparent', '5125550102'], ['Aunt Sam', 'Family', '5125550103']];
const guestIds = {};
for (const [name, relationship, phone] of GUESTS) {
  const { data: found } = await parent.from('guests').select('id').eq('user_id', parentId).eq('name', name).limit(1);
  if (found?.length) { guestIds[name] = found[0].id; continue; }
  const r = await parent.from('guests').insert({ user_id: parentId, athlete_id: athlete.id, name, relationship, phone, notification_pref: 'sms', default_invited: true }).select('id').single();
  if (ok(!r.error, `guest ${name}${r.error ? ' — ' + r.error.message : ''}`)) guestIds[name] = r.data.id;
}
const RSVPS = [
  [dal, 'Grandma Carter', 'yes'], [dal, 'Grandpa Carter', 'yes'], [dal, 'Aunt Sam', 'maybe'],
  [slc, 'Grandma Carter', 'no'], [slc, 'Aunt Sam', 'pending'],
];
const rows = RSVPS.filter(([t, g]) => t && guestIds[g]).map(([t, g, rsvp]) => ({ tournament_id: t.id, guest_id: guestIds[g], invited: true, rsvp_status: rsvp, attending_in_person: rsvp === 'yes' }));
const rs = await parent.from('tournament_guests').upsert(rows, { onConflict: 'tournament_id,guest_id' });
ok(!rs.error, `guest RSVPs (${rows.length})${rs.error ? ' — ' + rs.error.message : ''}`);

// Saved logins (fake). A trigger moves passwords into the Vault.
const cfg = must(await parent.from('admin_config').select('id, external_links').eq('user_id', parentId).single(), 'read admin_config');
const links = Array.isArray(cfg.external_links) ? [...cfg.external_links] : [];
const VAULT = [
  { label: 'AES / SportsEngine', url: 'https://www.advancedeventsystems.com', icon_name: 'globe-outline', username: 'jordan.carter.demo', password: 'Demo-Only-1' },
  { label: 'Hudl', url: 'https://www.hudl.com/login', icon_name: 'videocam', username: 'avery.carter.demo', password: 'Demo-Only-2' },
  { label: 'GroupMe', url: 'https://web.groupme.com', icon_name: 'chatbubbles-outline', username: null, password: null },
];
let added = 0;
for (const v of VAULT) {
  const i = links.findIndex((l) => l.label === v.label);
  if (i === -1) { links.push({ ...v, scope: 'admin', athlete_id: null }); added++; }
  else if (!links[i].url) { links[i] = { ...links[i], url: v.url }; added++; }
}
if (added) {
  const r = await parent.from('admin_config').update({ external_links: links }).eq('id', cfg.id);
  ok(!r.error, `saved logins (${added} added)${r.error ? ' — ' + r.error.message : ''}`);
} else ok(true, 'saved logins already there');

// =====================================================================
// COACH
// =====================================================================
const { c: coach, uid: coachUid } = await ensureUser(COACH, 'coach', 'Coach Riley Brooks');
await coach.rpc('claim_coach_account'); // no-op when the account is already a coach

let me = (await coach.from('coaches').select('*').eq('user_id', coachUid).maybeSingle()).data;
if (!me) {
  const code = Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  me = must(await coach.from('coaches').insert({
    user_id: coachUid, display_name: 'Coach Riley Brooks', sport: 'volleyball', visibility: 'private', // the booking page still works; never listed to real families
    bio: 'Former college setter. Private and small-group lessons focused on setting, serve receive and court IQ.',
    specialties: ['setting', 'serve receive', 'defense'], cost_tier: '$$', fee_handling: 'absorb',
    slug: `riley-brooks-${Math.random().toString(36).slice(2, 8)}`, invite_code: code,
    phone: '5125550199', primary_city: 'Austin, TX',
  }).select('*').single(), 'create coach listing');
  ok(true, 'coach listing created');
} else ok(true, 'coach listing exists');
await coach.from('coaches').update({ onboarding_complete: true }).eq('id', me.id);

const pa = await coach.rpc('accept_coach_platform_agreement');
ok(!pa.error, `platform agreement accepted${pa.error ? ' — ' + pa.error.message : ''}`);
const page = await coach.rpc('set_my_booking_page', { p_published: true, p_slug: me.slug, p_headline: 'Setting and serve-receive lessons in Austin', p_accent: '#3B82B0' });
ok(!page.error, `booking page published${page.error ? ' — ' + page.error.message : ` (/book/${page.data?.slug})`}`);
const slug = page.data?.slug ?? me.slug;

// Facility.
let facility = (await coach.from('facilities').select('id').eq('coach_id', me.id).eq('label', 'Hill Country Sports Center').maybeSingle()).data;
if (!facility) {
  facility = must(await coach.from('facilities').insert({ coach_id: me.id, label: 'Hill Country Sports Center', address: '425 Woodward St, Austin, TX 78704', city: 'Austin, TX', sort_order: 0 }).select('id').single(), 'create facility');
  ok(true, 'facility created');
} else ok(true, 'facility exists');

// Lesson types.
const TYPES = [
  { kind: 'private_1', name: 'Private Lesson', description: 'One athlete, one hour.', price_cents: 8500, duration_min: 60, capacity: 1, booking_mode: 'request', is_active: true },
  { kind: 'semi_2', name: 'Semi-Private (2 athletes)', description: 'Bring a teammate. Price is per athlete.', price_cents: 6000, duration_min: 60, capacity: 2, booking_mode: 'request', is_active: true },
];
const typeIds = [];
for (const t of TYPES) {
  let row = (await coach.from('session_types').select('id').eq('coach_id', me.id).eq('name', t.name).maybeSingle()).data;
  if (!row) row = must(await coach.from('session_types').insert({ coach_id: me.id, ...t }).select('id').single(), `create ${t.name}`);
  typeIds.push(row.id);
}
ok(typeIds.length === 2, 'lesson types: Private $85, Semi-Private $60');

// Open times over the next four weeks (find by start time).
const slotRow = (startsAt, seats = 1) => ({
  coach_id: me.id, facility_id: facility.id, facility_status: 'not_booked',
  session_type_id: typeIds[0], eligible_session_type_ids: typeIds,
  starts_at: startsAt.toISOString(), ends_at: new Date(startsAt.getTime() + 3600e3).toISOString(),
  status: 'open', seats_total: seats, seats_taken: 0, visibility: 'all',
});
let createdSlots = 0;
for (const d of [2, 4, 6, 8, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27]) { // long enough for a slow review
  const at = lessonAt(d);
  const { data: found } = await coach.from('slots').select('id').eq('coach_id', me.id).eq('starts_at', at.toISOString()).limit(1);
  if (found?.length) continue;
  const r = await coach.from('slots').insert(slotRow(at));
  if (ok(!r.error, `open time ${at.toISOString()}${r.error ? ' — ' + r.error.message : ''}`)) createdSlots++;
}
if (!createdSlots) ok(true, 'open times already there');

// Parent connects, signs the coach's terms, and books.
const conn = await parent.rpc('connect_via_booking_page', { p_slug: slug });
ok(!conn.error, `parent connected to coach${conn.error ? ' — ' + conn.error.message : ''}`);
await parent.rpc('accept_coach_policies', { p_coach_id: me.id, p_athlete_id: athlete.id, p_signer_name: 'Jordan Carter' });
await parent.rpc('set_athlete_health', { p_athlete_id: athlete.id, p_allergies: 'None', p_medical_notes: '', p_ec_name: 'Jordan Carter', p_ec_phone: '5125550142' });

async function bookAndAccept(slotId, note) {
  const r = await parent.rpc('request_booking', { p_slot_id: slotId, p_session_type_id: typeIds[0], p_athlete_id: athlete.id, p_terms_version: 'v1-standard', p_notes: note, p_film_links: [] });
  if (r.error) return { error: r.error };
  if (r.data.booking_mode === 'instant') return { data: r.data };
  const a = await coach.rpc('accept_booking_request', { p_request_id: r.data.request_id });
  return a.error ? { error: a.error } : { data: a.data };
}

const nowIso = new Date().toISOString();
const { data: myBookings } = await coach.from('bookings').select('id, status, payment_status, slots!bookings_slot_id_fkey!inner(starts_at)')
  .eq('coach_id', me.id).eq('parent_user_id', parentId);
const upcoming = (myBookings ?? []).filter((b) => b.slots.starts_at > nowIso && b.status === 'confirmed');
const past = (myBookings ?? []).filter((b) => b.slots.starts_at <= nowIso);

if (upcoming.length) ok(true, `upcoming lesson already booked (${upcoming.length})`);
else {
  const { data: open } = await coach.from('slots').select('id, starts_at').eq('coach_id', me.id).eq('status', 'open')
    .gt('starts_at', lessonAt(3, 0).toISOString()).order('starts_at').limit(1);
  if (ok(!!open?.length, 'open time 3+ days out for the demo lesson')) {
    const b = await bookAndAccept(open[0].id, 'Working on serve receive');
    ok(!b.error, `upcoming lesson booked and confirmed ${open[0].starts_at}${b.error ? ' — ' + b.error.message : ''}`);
  }
}

// A past lesson, paid by Venmo, so lesson history and earnings aren't empty.
if (past.length) ok(true, 'past paid lesson already there');
else {
  const at = lessonAt(-3);
  const s = await coach.from('slots').insert(slotRow(at)).select('id').single();
  if (ok(!s.error, `past lesson time ${at.toISOString()}${s.error ? ' — ' + s.error.message : ''}`)) {
    const b = await bookAndAccept(s.data.id, 'Setting footwork');
    if (ok(!b.error, `past lesson booked${b.error ? ' — ' + b.error.message : ''}`)) {
      const bookingId = b.data?.booking_id
        ?? (await coach.from('bookings').select('id').eq('slot_id', s.data.id).eq('parent_user_id', parentId).maybeSingle()).data?.id;
      const p = bookingId ? await coach.rpc('mark_booking_paid', { p_booking_id: bookingId, p_method: 'venmo' }) : { error: { message: 'booking not found' } };
      ok(!p.error, `past lesson marked paid (Venmo)${p.error ? ' — ' + p.error.message : ''}`);
    }
  }
}

console.log(`\n${failures ? `${failures} step(s) failed — see ✗ above.` : 'Reviewer demo is ready.'}`);
console.log(`Parent: ${PARENT.email}\nCoach:  ${COACH.email}  (booking page /book/${slug})\nPasswords: the DEMO_*_PASSWORD values you passed in.`);
process.exit(failures ? 1 : 0);
