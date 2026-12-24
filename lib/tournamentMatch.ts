/**
 * Which tournament does a hotel, flight or email belong to?
 *
 * Pure helpers (no React Native) shared by the email detail screen and the
 * travel import review. Matching is by date first (travel dates overlapping the
 * tournament, give or take a few days), then city, then name. The store holds
 * every non-archived season for every athlete, so the same tournament name can
 * appear more than once (it recurs each season, or two kids both play it):
 * always pick by id, never by name.
 */

export interface MatchTournament {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  location_city?: string | null;
  venues?: { address?: string | null; label?: string | null }[] | null;
  season_id: string;
  travel_required?: boolean;
}

export interface MatchSeason {
  id: string;
  athlete_id: string;
}

export interface MatchAthlete {
  id: string;
  first_name: string;
}

const DAY = 86400000;

// ---------- dates ----------

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Day number for a YYYY-MM-DD string (UTC, so no time-zone drift), or null. */
function dayNum(ymd: string | null | undefined): number | null {
  const m = YMD.exec(String(ymd ?? '').slice(0, 10));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(t) ? null : Math.round(t / DAY);
}

export function isYMD(s: unknown): s is string {
  return typeof s === 'string' && dayNum(s) !== null;
}

/** YYYY-MM-DD plus n days. */
export function addDaysYMD(ymd: string, n: number): string {
  const d = dayNum(ymd);
  if (d === null) return ymd;
  return new Date((d + n) * DAY).toISOString().slice(0, 10);
}

/**
 * Hotel dates for saving (check_in/check_out are DATE NOT NULL). A missing
 * check-out becomes check-in + 1 night and is flagged so the UI can ask the
 * parent to confirm it. Returns null when there's no usable check-in.
 */
export function hotelDates(checkIn: string | null | undefined, checkOut: string | null | undefined):
  { check_in: string; check_out: string; checkOutAssumed: boolean } | null {
  if (!isYMD(checkIn)) return null;
  if (isYMD(checkOut) && dayNum(checkOut)! >= dayNum(checkIn)!) {
    return { check_in: checkIn, check_out: checkOut, checkOutAssumed: false };
  }
  return { check_in: checkIn, check_out: addDaysYMD(checkIn, 1), checkOutAssumed: true };
}

/** Days between [aStart,aEnd] and [bStart,bEnd]; 0 when they overlap. */
function rangeGap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  if (aEnd < bStart) return bStart - aEnd;
  if (bEnd < aStart) return aStart - bEnd;
  return 0;
}

// ---------- places ----------

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
  connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID',
  illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA',
  maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
  pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD',
  tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC',
};
const STATE_CODES = new Set(Object.values(STATES));

/** Nicknames and airport codes people (and airline emails) use for host cities. */
const CITY_ALIASES: Record<string, { city: string; state: string }> = {
  slc: { city: 'salt lake city', state: 'UT' },
  'salt lake': { city: 'salt lake city', state: 'UT' },
  okc: { city: 'oklahoma city', state: 'OK' },
  vegas: { city: 'las vegas', state: 'NV' },
  las: { city: 'las vegas', state: 'NV' },
  indy: { city: 'indianapolis', state: 'IN' },
  ind: { city: 'indianapolis', state: 'IN' },
  atl: { city: 'atlanta', state: 'GA' },
  philly: { city: 'philadelphia', state: 'PA' },
  phl: { city: 'philadelphia', state: 'PA' },
  dfw: { city: 'dallas', state: 'TX' },
  dal: { city: 'dallas', state: 'TX' },
  iah: { city: 'houston', state: 'TX' },
  hou: { city: 'houston', state: 'TX' },
  aus: { city: 'austin', state: 'TX' },
  sat: { city: 'san antonio', state: 'TX' },
  den: { city: 'denver', state: 'CO' },
  phx: { city: 'phoenix', state: 'AZ' },
  mci: { city: 'kansas city', state: 'MO' },
  ord: { city: 'chicago', state: 'IL' },
  mdw: { city: 'chicago', state: 'IL' },
  msp: { city: 'minneapolis', state: 'MN' },
  mco: { city: 'orlando', state: 'FL' },
  stl: { city: 'saint louis', state: 'MO' },
  nola: { city: 'new orleans', state: 'LA' },
  msy: { city: 'new orleans', state: 'LA' },
  bna: { city: 'nashville', state: 'TN' },
  rno: { city: 'reno', state: 'NV' },
  sdf: { city: 'louisville', state: 'KY' },
  cvg: { city: 'cincinnati', state: 'OH' },
  cle: { city: 'cleveland', state: 'OH' },
  cmh: { city: 'columbus', state: 'OH' },
  dtw: { city: 'detroit', state: 'MI' },
};

function normCity(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.]/g, '')
    .replace(/\bst\b/g, 'saint')
    .replace(/\bft\b/g, 'fort')
    .replace(/\bmt\b/g, 'mount')
    .replace(/\s+/g, ' ')
    .trim();
}

function stateCode(s: string): string | null {
  const t = s.replace(/[.]/g, '').trim();
  // Two-letter codes only in capitals, so words like "in" or "or" aren't states.
  if (/^[A-Z]{2}$/.test(t)) return STATE_CODES.has(t) ? t : null;
  return STATES[t.toLowerCase()] ?? null;
}

export interface Place { city: string | null; state: string | null }

/**
 * City and state from free text: "Salt Lake City, UT", "Salt Lake City, Utah",
 * "SLC", or a full street address like "75 S West Temple, Salt Lake City, UT 84101, USA".
 */
export function parsePlace(text: string | null | undefined): Place {
  const raw = String(text ?? '').trim();
  if (!raw) return { city: null, state: null };

  const alias = CITY_ALIASES[normCity(raw)];
  if (alias) return { ...alias };

  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  // Drop a trailing country.
  while (parts.length > 1 && /^(usa|us|united states( of america)?)$/i.test(parts[parts.length - 1].replace(/[.]/g, ''))) parts.pop();

  for (let i = parts.length - 1; i >= 0; i--) {
    // "UT", "UT 84101", "Utah", "Salt Lake City UT 84101"
    const whole = parts[i].replace(/\s*\d{5}(?:-\d{4})?$/, '').trim();
    let st = stateCode(whole);
    let cityInSame: string | null = null;
    if (!st) {
      // State as the last word(s) of the segment: "Salt Lake City UT 84101"
      const words = whole.split(/\s+/);
      for (const n of [2, 1]) {
        if (words.length > n) {
          const cand = stateCode(words.slice(-n).join(' '));
          if (cand) { st = cand; cityInSame = words.slice(0, -n).join(' '); break; }
        }
      }
    }
    if (st) {
      const cityRaw = cityInSame ?? (i > 0 ? parts[i - 1] : null);
      // A street line ("75 S West Temple") is not a city.
      const city = cityRaw && !/^\d/.test(cityRaw) ? normCity(cityRaw) : null;
      if (city) {
        const a = CITY_ALIASES[city];
        if (a) return { ...a };
      }
      return { city, state: st };
    }
  }

  // No state anywhere: "Salt Lake City" or "123 Main St, Salt Lake City".
  const last = parts[parts.length - 1];
  if (/\d/.test(last)) return { city: null, state: null };
  return { city: normCity(last), state: null };
}

/** Where the tournament is: its city, else the first venue address that parses. */
export function tournamentPlace(t: MatchTournament): Place {
  const p = parsePlace(t.location_city);
  if (p.city && p.state) return p;
  for (const v of t.venues ?? []) {
    const vp = parsePlace(v?.address);
    if (vp.city || vp.state) {
      return { city: p.city ?? vp.city, state: p.state ?? vp.state };
    }
  }
  return p;
}

/** 20 = same city, 8 = same state (a suburb or nearby city), 0 = unknown, -10 = different state. */
export function placeScore(a: Place, b: Place): number {
  if (a.state && b.state && a.state !== b.state) return -10;
  if (a.city && b.city) {
    if (a.city === b.city || a.city.includes(b.city) || b.city.includes(a.city)) return 20;
    if (a.state && b.state) return 8;
    return 0;
  }
  if (a.state && b.state) return 8;
  return 0;
}

// ---------- scoring ----------

export interface MatchInput {
  /** Tournament name from the email, if any. */
  name?: string | null;
  /** Travel or event dates (YYYY-MM-DD). */
  start?: string | null;
  end?: string | null;
  /** Any place text: a city, "City, ST", an airport code or a full address. */
  places?: (string | null | undefined)[];
  /** Subject + body, used for name words when no name was extracted. */
  text?: string;
}

export interface MatchContext {
  activeSeasonId?: string | null;
  /** YYYY-MM-DD; defaults to today. */
  today?: string;
  /** Days of slack around the tournament dates. */
  slackDays?: number;
}

/** Fields from an email's extracted_data that say where/when the trip is. */
export function inputFromExtracted(extracted: Record<string, unknown>, subject = '', body = ''): MatchInput {
  const outbound = (extracted.outbound ?? {}) as Record<string, unknown>;
  const returnLeg = (extracted.return ?? extracted.return_flight ?? extracted.return_leg ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (v == null ? '' : String(v));
  const start = s(extracted.check_in_date) || s(extracted.check_in) || s(extracted.departure_date) || s(outbound.departure_date) || s(extracted.start_date);
  const end = s(extracted.check_out_date) || s(extracted.check_out) || s(extracted.return_date) || s(returnLeg.departure_date) || s(extracted.end_date);
  return {
    name: s(extracted.tournament_name) || null,
    start: start || null,
    end: end || null,
    places: [
      s(extracted.location_city), s(extracted.address), s(extracted.venue_address),
      s(extracted.arrival_city) || s(outbound.arrival_city),
      s(extracted.arrival_airport) || s(outbound.arrival_airport),
    ],
    text: `${subject} ${body}`,
  };
}

function nameScore(t: MatchTournament, input: MatchInput): number {
  const tName = t.name.toLowerCase();
  const eName = String(input.name ?? '').toLowerCase().trim();
  if (eName) {
    if (tName.includes(eName) || eName.includes(tName)) return 50;
    const tWords = tName.split(/\s+/).filter((w) => w.length > 2);
    const eWords = eName.split(/\s+/).filter((w) => w.length > 2);
    const overlap = tWords.filter((w) => eWords.some((ew) => ew.includes(w) || w.includes(ew)));
    return overlap.length > 0 ? Math.min(40, overlap.length * 15) : 0;
  }
  const fullText = String(input.text ?? '').toLowerCase();
  if (!fullText.trim()) return 0;
  const tWords = tName.split(/\s+/).filter((w) => w.length > 3);
  const hits = tWords.filter((w) => fullText.includes(w));
  return hits.length >= 2 ? Math.min(35, hits.length * 12) : 0;
}

/** 0-100: how well a hotel/flight/email matches a tournament. */
export function scoreTournament(t: MatchTournament, input: MatchInput, ctx: MatchContext = {}): number {
  const slack = ctx.slackDays ?? 3;
  let score = nameScore(t, input);

  const bStart = dayNum(input.start);
  const bEnd = dayNum(input.end) ?? bStart;
  const tStart = dayNum(t.start_date);
  const tEnd = dayNum(t.end_date) ?? tStart;

  if (bStart !== null) {
    // Plans for something long past aren't worth matching.
    const today = dayNum(ctx.today) ?? Math.floor(Date.now() / DAY);
    if (Math.max(bStart, bEnd ?? bStart) < today - 30) return 0;

    if (tStart !== null) {
      const gap = rangeGap(Math.min(bStart, bEnd!), Math.max(bStart, bEnd!), tStart, Math.max(tStart, tEnd!));
      if (gap === 0) score += 45;
      else if (gap <= 1) score += 40;
      else if (gap <= slack) score += 25;
      else if (gap <= 5) score += 10;
      else if (gap > 14) score -= 30;
      else if (gap > 7) score -= 15;
    }
  }

  const tp = tournamentPlace(t);
  let best = 0;
  let worst = 0;
  for (const p of input.places ?? []) {
    if (!p) continue;
    const s = placeScore(parsePlace(p), tp);
    best = Math.max(best, s);
    worst = Math.min(worst, s);
  }
  score += best > 0 ? best : worst;

  if (ctx.activeSeasonId && t.season_id === ctx.activeSeasonId) score += 5;

  return Math.max(0, Math.min(100, score));
}

/** Best-scoring tournament at or above minScore, or null. */
export function bestTournamentMatch<T extends MatchTournament>(
  tournaments: T[], input: MatchInput, ctx: MatchContext = {}, minScore = 20,
): { tournament: T; score: number } | null {
  let best: { tournament: T; score: number } | null = null;
  for (const t of tournaments) {
    const score = scoreTournament(t, input, ctx);
    if (score < minScore) continue;
    // Strictly greater: on a tie the earlier (sooner-listed) tournament stays.
    if (!best || score > best.score) best = { tournament: t, score };
  }
  return best;
}

// ---------- picker options ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Jan 16–18, 2027", "Jan 30 – Feb 1, 2027", "Jan 16, 2027". */
export function shortDateRange(start: string, end?: string | null): string {
  const a = YMD.exec(start ?? '');
  if (!a) return '';
  const b = YMD.exec(end ?? '') ?? a;
  const am = MONTHS[Number(a[2]) - 1];
  const bm = MONTHS[Number(b[2]) - 1];
  const ad = Number(a[3]);
  const bd = Number(b[3]);
  if (a[0] === b[0]) return `${am} ${ad}, ${a[1]}`;
  if (a[1] !== b[1]) return `${am} ${ad}, ${a[1]} – ${bm} ${bd}, ${b[1]}`;
  if (am === bm) return `${am} ${ad}–${bd}, ${b[1]}`;
  return `${am} ${ad} – ${bm} ${bd}, ${b[1]}`;
}

export interface TournamentOption { id: string; label: string }

/**
 * Picker rows for a tournament dropdown: label is name + dates (+ the athlete's
 * first name when the family has more than one). Travel tournaments first, then
 * by date. Labels are unique, so a label maps back to exactly one id.
 */
export function tournamentOptions(
  tournaments: MatchTournament[],
  opts: { seasons?: MatchSeason[]; athletes?: MatchAthlete[]; showAthlete?: boolean } = {},
): TournamentOption[] {
  const seasonAthlete = new Map((opts.seasons ?? []).map((s) => [s.id, s.athlete_id]));
  const athleteName = new Map((opts.athletes ?? []).map((a) => [a.id, a.first_name]));
  const showAthlete = opts.showAthlete ?? (opts.athletes?.length ?? 0) > 1;

  const sorted = [...tournaments].sort((x, y) => {
    const tx = x.travel_required ? 0 : 1;
    const ty = y.travel_required ? 0 : 1;
    if (tx !== ty) return tx - ty;
    return (x.start_date ?? '').localeCompare(y.start_date ?? '');
  });

  const seen = new Map<string, number>();
  return sorted.map((t) => {
    let label = t.name;
    const dates = shortDateRange(t.start_date, t.end_date);
    if (dates) label += ` · ${dates}`;
    if (showAthlete) {
      const who = athleteName.get(seasonAthlete.get(t.season_id) ?? '');
      if (who) label += ` (${who})`;
    }
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    if (n > 1) label += ` #${n}`;
    return { id: t.id, label };
  });
}
