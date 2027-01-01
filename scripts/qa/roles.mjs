#!/usr/bin/env node
// Role tests: what each kind of user can and can't do, plus a whole lesson.
//   node scripts/qa/roles.mjs setup     temporary accounts + "QA test" data in the test family
//   node scripts/qa/roles.mjs check     permissions by role, lesson start to finish
//                                      (or just: permissions | lesson)
//   node scripts/qa/roles.mjs cleanup   removes everything setup made
// Uses only the .env.qa test family and test coach. The website (roles.spec.ts)
// and iPhone (22-viewer, 30-fan) flows sign in with the accounts setup creates.
import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import fs from 'node:fs';

config({ path: '.env', quiet: true });
config({ path: '.env.qa', quiet: true });
const E = process.env, FILE = 'e2e/.auth/roles.json', mode = process.argv[2] ?? 'check';
const mk = () => createClient(E.EXPO_PUBLIC_SUPABASE_URL, E.EXPO_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const signIn = async (email, password) => {
  const c = mk(); const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${email.replace(/@.*/, '')}: ${error.message}`);
  c.uid = data.user.id; return c;
};
const role = (k) => signIn(E[`QA_${k}_EMAIL`], E[`QA_${k}_PASSWORD`]);
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data; };
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
let pass = 0, fail = 0;
const check = (name, ok, why = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${why}`}`); };

async function setup() {
  if (fs.existsSync(FILE)) throw new Error('Old test data still there. Run cleanup first.');
  const P = await role('PARENT');
  const s = { tag: Date.now().toString(36), users: {}, ids: {} };
  const save = () => { fs.mkdirSync('e2e/.auth', { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s)); };
  save();
  const season = must(await P.from('seasons').select('id, athlete_id').limit(1).single(), 'season');
  s.ids.athlete = season.athlete_id; s.ids.season = season.id;
  const t = must(await P.from('tournaments').insert({ season_id: season.id, status: 'upcoming', name: 'QA test Classic', start_date: day(20), end_date: day(22), location_city: 'Dallas, TX', streaming_links: [] }).select('id').single(), 'tournament');
  s.ids.tournament = t.id; save();
  const by = { tournament_id: t.id, created_by_user_id: P.uid, booked_by: 'QA test' };
  s.ids.hotel = must(await P.from('hotel_bookings').insert({ ...by, hotel_name: 'QA test Hotel', platform: 'Direct', reservation_number: 'QATEST1', check_in: day(19), check_out: day(22), cost: 100, address: '1600 Commerce St, Dallas, TX', booking_name: 'QA test', is_backup: false, status: 'confirmed' }).select('id').single(), 'hotel').id;
  s.ids.flight = must(await P.from('flight_bookings').insert({ ...by, airline: 'Southwest', confirmation_code: 'QATEST', flight_number: 'WN 1', departure_date: day(19), return_date: day(22), departure_time: '4:35 PM', arrival_time: '5:45 PM', traveler_names: ['QA test'], cost: 100 }).select('id').single(), 'flight').id;
  s.ids.game = must(await P.from('team_events').insert({ season_id: season.id, date: day(15), event_type: 'game', home_away: 'away', name: 'QA test', opponent: 'QA Lakeway', venue_name: 'Westlake HS', address: '4100 Westbank Dr, Austin, TX 78746', time: '18:30' }).select('id').single(), 'game').id;
  // An open time in the next two days, so the coach's Schedule isn't empty.
  const C = await role('COACH'), me = must(await C.from('coaches').select('id').eq('user_id', C.uid).single(), 'coach').id;
  const type = must(await C.from('session_types').select('id').eq('coach_id', me).eq('is_active', true).limit(1).single(), 'lesson type').id;
  const fac = (await C.from('facilities').select('id').eq('coach_id', me).limit(1).maybeSingle()).data?.id;
  const at = new Date(Date.now() + 2 * 864e5); at.setHours(17, 10, 0, 0);
  s.ids.slot = must(await C.from('slots').insert({ coach_id: me, facility_id: fac, facility_status: 'not_booked', session_type_id: type, eligible_session_type_ids: [type], starts_at: at.toISOString(), ends_at: new Date(+at + 36e5).toISOString(), status: 'open', seats_total: 1, seats_taken: 0, visibility: 'all' }).select('id').single(), 'open time').id;
  save();
  const [u, d] = E.QA_PARENT_EMAIL.split('@');
  for (const k of ['viewer', 'fan']) s.users[k] = { email: `${u.split('+')[0]}+qarole${s.tag}${k}@${d}`, password: `Qa-role-${s.tag}-77` };
  const inv = must(await P.from('athlete_invites').insert({ inviter_id: P.uid, athlete_id: season.athlete_id, email: s.users.viewer.email, invite_type: 'admin', permission: 'view' }).select('id, invite_code').single(), 'view-only invite');
  s.ids.invite = inv.id;
  const fan = must(await P.rpc('create_fan_invite', { p_name: 'QA role fan' }), 'fan invite');
  save();
  for (const [k, rpc, args] of [['viewer', 'accept_athlete_invite', { code: inv.invite_code }], ['fan', 'accept_fan_invite', { p_code: fan.code }]]) {
    const c = mk();
    must(await c.auth.signUp({ ...s.users[k], options: { data: { account_type: k === 'fan' ? 'fan' : 'parent' } } }), `${k} sign-up`);
    const r = must(await c.rpc(rpc, args), `${k} accepts invite`);
    if (r?.success === false) throw new Error(`${k} invite refused: ${r.error}`);
  }
  console.log('Ready: tournament, hotel, flight, game, view-only co-parent, fan.');
}

async function cleanup() {
  if (!fs.existsSync(FILE)) { console.log('Nothing to clean up.'); return; }
  const s = JSON.parse(fs.readFileSync(FILE, 'utf8')), P = await role('PARENT');
  for (const [k, u] of Object.entries(s.users)) {
    const c = await signIn(u.email, u.password).catch(() => null);
    if (!c) continue;
    const { error } = await c.functions.invoke('delete-account', { body: {} });
    const back = await signIn(u.email, u.password).then(() => true, () => false);
    check(`${k} deletes their own account and can't sign back in`, !error && !back, error?.message ?? 'still signs in');
  }
  check("family's data survives those deletions", (await P.from('tournaments').select('id').eq('id', s.ids.tournament)).data?.length === 1, 'tournament gone');
  for (const [t, k] of [['hotel_bookings', 'hotel'], ['flight_bookings', 'flight'], ['team_events', 'game'], ['tournaments', 'tournament'], ['athlete_invites', 'invite']]) if (s.ids[k]) await P.from(t).delete().eq('id', s.ids[k]);
  await P.from('fans').delete().eq('name', 'QA role fan');
  if (s.ids.slot) await (await role('COACH')).from('slots').delete().eq('id', s.ids.slot);
  const left = (await P.from('tournaments').select('id').eq('name', 'QA test Classic')).data?.length;
  check('test data removed', left === 0, `${left} left`);
  fs.unlinkSync(FILE);
}

async function permissions(s) {
  const [P, CO, AT, V, F] = await Promise.all([role('PARENT'), role('COADMIN'), role('ATHLETE'), signIn(s.users.viewer.email, s.users.viewer.password), signIn(s.users.fan.email, s.users.fan.password)]);
  const rows = { tournaments: [s.ids.tournament, 'location_city'], hotel_bookings: [s.ids.hotel, 'notes'], flight_bookings: [s.ids.flight, 'seat_number'], team_events: [s.ids.game, 'notes'] };
  for (const [who, c, sees, edits] of [['Parent', P, 1, 1], ['Full co-parent', CO, 1, 1], ['View-only co-parent', V, 1, 0], ['Athlete', AT, null, 0], ['Fan', F, 0, 0]]) {
    console.log(`\n${who}`);
    for (const [t, [id, col]] of Object.entries(rows)) {
      const seen = (await c.from(t).select('id').eq('id', id)).data?.length ?? 0;
      if (sees === null) console.log(`    ${t}: ${seen ? 'can' : "can't"} see it`);
      else check(`${sees ? 'sees' : "can't read"} ${t}`, seen === sees, `${seen} rows`);
      const up = (await c.from(t).update({ [col]: `QA ${who}` }).eq('id', id).select('id'));
      check(`${edits ? 'can' : "can't"} edit ${t}`, (up.data?.length ?? 0) === edits, up.error?.message ?? `${up.data?.length} changed`);
      if (!edits) {
        await c.from(t).delete().eq('id', id);
        check(`can't delete ${t}`, (await P.from(t).select('id').eq('id', id)).data?.length === 1, 'IT WAS DELETED');
      }
    }
    if (!edits) {
      const add = await c.from('tournaments').insert({ season_id: s.ids.season, status: 'upcoming', name: 'QA role intruder', start_date: day(30), end_date: day(31), streaming_links: [] }).select('id');
      check("can't add a tournament", !!add.error, 'it was added');
      if (!add.error) await P.from('tournaments').delete().eq('name', 'QA role intruder');
      const inv = await c.from('athlete_invites').insert({ inviter_id: c.uid, athlete_id: s.ids.athlete, email: 'qa-intruder@example.com', invite_type: 'admin', permission: 'manage' }).select('id');
      check("can't invite another co-parent", !!inv.error, 'invite created');
      if (inv.data?.length) await c.from('athlete_invites').delete().eq('id', inv.data[0].id);
    }
  }
  console.log('\nFan sees only what fans should');
  const fam = (await F.rpc('my_fan_family')).data ?? [], games = (await F.rpc('my_fan_games')).data ?? [];
  const t = fam.find((x) => x.name === 'QA test Classic');
  check('the tournament', !!t, `${fam.length} tournaments`);
  check('the game', games.some((g) => g.opponent === 'QA Lakeway'), `${games.length} games`);
  check('no hotel, cost or health details in what fans receive', !/hotel|cost|allerg|medical|password/i.test(Object.keys({ ...t, ...games[0] }).join()), Object.keys(t ?? {}).join());
  for (const tb of ['athletes', 'seasons', 'bookings', 'forwarded_emails', 'guests', 'fans', 'admin_config']) {
    const n = (await F.from(tb).select('*').neq(tb === 'admin_config' ? 'user_id' : 'id', F.uid)).data?.length ?? 0;
    check(`can't read the family's ${tb}`, n === 0, `${n} rows`);
  }
  const up = await P.rpc('post_tournament_update', { p_tournament_id: s.ids.tournament, p_message: 'QA test update' });
  check('family posts an update for fans', !up.error, up.error?.message);
  check('the fan receives it', JSON.stringify((await F.rpc('my_fan_family')).data).includes('QA test update'), 'not in their feed');
  for (const [n, c] of [['fan', F], ['view-only co-parent', V], ['athlete', AT]]) check(`${n} can't post updates`, !!(await c.rpc('post_tournament_update', { p_tournament_id: s.ids.tournament, p_message: 'QA intruder' })).error, 'posted');
}

async function lesson(s) {
  console.log('\nLesson from open time to paid and cancelled');
  const [P, C, AT, F] = await Promise.all([role('PARENT'), role('COACH'), role('ATHLETE'), signIn(s.users.fan.email, s.users.fan.password)]);
  const me = must(await C.from('coaches').select('*').eq('user_id', C.uid).single(), 'coach');
  const type = must(await C.from('session_types').select('id, name').eq('coach_id', me.id).eq('is_active', true).eq('booking_mode', 'request').limit(1).single(), 'lesson type');
  const fac = (await C.from('facilities').select('id').eq('coach_id', me.id).limit(1).maybeSingle()).data;
  const slot = async (n) => {
    const at = new Date(Date.now() + n * 864e5); at.setMinutes(7, 0, 0);
    return must(await C.from('slots').insert({ coach_id: me.id, facility_id: fac?.id, facility_status: 'not_booked', session_type_id: type.id, eligible_session_type_ids: [type.id], starts_at: at.toISOString(), ends_at: new Date(+at + 36e5).toISOString(), status: 'open', seats_total: 1, seats_taken: 0, visibility: 'all' }).select('id').single(), 'open time').id;
  };
  const made = [], reqs = [];
  const status = async (c, id) => (await c.from('bookings').select('status, payment_status, slot_id').eq('id', id).maybeSingle()).data;
  const request = async (slotId) => {
    const r = await P.rpc('request_booking', { p_slot_id: slotId, p_session_type_id: type.id, p_athlete_id: s.ids.athlete, p_terms_version: 'v1-standard', p_notes: 'QA test', p_film_links: [] });
    if (r.data?.request_id) reqs.push(r.data.request_id);
    return r;
  };
  try {
    for (const n of [25, 26, 27]) made.push(await slot(n));
    check('coach adds open times', made.length === 3);
    const con = await P.rpc('connect_to_coach', { p_code: me.invite_code ?? me.connect_code ?? me.code ?? '' });
    check('parent connects with the coach code', !con.error, con.error?.message);
    await P.rpc('accept_coach_policies', { p_coach_id: me.id, p_athlete_id: s.ids.athlete, p_signer_name: 'QA test' });
    const r = await request(made[0]);
    check('parent requests a lesson', !r.error, r.error?.message);
    if (r.error) return;
    if (r.data.booking_mode !== 'instant') {
      check("parent can't approve their own request", !!(await P.rpc('accept_booking_request', { p_request_id: r.data.request_id })).error, 'approved');
      const a = await C.rpc('accept_booking_request', { p_request_id: r.data.request_id });
      check('coach approves it', !a.error, a.error?.message);
    }
    const id = (await C.from('bookings').select('id').eq('slot_id', made[0]).maybeSingle()).data?.id;
    check('parent sees it confirmed', (await status(P, id))?.status === 'confirmed', JSON.stringify(await status(P, id)));
    check('athlete sees it', !!(await status(AT, id)), 'not visible');
    check("fan can't see lessons", !(await status(F, id)), 'visible');
    check("parent can't mark it paid", !!(await P.rpc('mark_booking_paid', { p_booking_id: id, p_method: 'cash' })).error, 'marked paid');
    const pd = await C.rpc('mark_booking_paid', { p_booking_id: id, p_method: 'cash' });
    check('coach marks it paid', !pd.error, pd.error?.message);
    check('parent sees it paid', (await status(P, id))?.payment_status === 'captured', JSON.stringify(await status(P, id)));
    const un = await C.rpc('mark_booking_unpaid', { p_booking_id: id });
    check('coach undoes the payment', !un.error, un.error?.message);
    const mv = await P.rpc('parent_propose_reschedule', { p_booking_id: id, p_new_slot_id: made[1], p_reason: 'QA test' });
    check('parent asks to move it', !mv.error, mv.error?.message);
    const ok = await C.rpc('coach_respond_to_reschedule', { p_booking_id: id, p_accept: true });
    check('coach accepts the move', !ok.error && (await status(P, id))?.slot_id === made[1], ok.error?.message ?? 'still at the old time');
    const cx = await C.rpc('coach_cancel_booking', { p_booking_id: id, p_reason: 'QA test' });
    check('coach cancels; parent sees it cancelled', !cx.error && /cancel/.test((await status(P, id))?.status ?? ''), cx.error?.message ?? JSON.stringify(await status(P, id)));
    const r2 = await request(made[2]);
    if (!r2.error && r2.data.booking_mode !== 'instant') {
      const dn = await C.rpc('decline_booking_request', { p_request_id: r2.data.request_id, p_reason: 'declined' });
      check('coach declines a second request', !dn.error, dn.error?.message);
    } else check('parent makes a second request', !r2.error, r2.error?.message);
  } finally {
    for (const q of reqs) await P.rpc('hide_family_lesson', { p_request_id: q });
    await C.from('bookings').delete().in('slot_id', made);
    await C.from('booking_requests').delete().in('slot_id', made);
    // Times with lesson history can't be deleted; block them so nobody can book them.
    for (const id of made) {
      const del = await C.from('slots').delete().eq('id', id).select('id');
      if (!del.data?.length) await C.from('slots').update({ status: 'blocked' }).eq('id', id);
    }
    const open = (await C.from('slots').select('id').in('id', made).eq('status', 'open')).data?.length;
    check('no test times left open', open === 0, `${open} still open`);
  }
}

try {
  if (mode === 'setup') await setup();
  else if (mode === 'cleanup') await cleanup();
  else { const s = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (mode !== 'lesson') await permissions(s); if (mode !== 'permissions') await lesson(s); }
} catch (e) { fail++; console.log(`✗ ${e.message}`); }
if (mode !== 'setup') console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
