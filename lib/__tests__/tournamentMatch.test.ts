import {
  parsePlace, placeScore, scoreTournament, bestTournamentMatch, inputFromExtracted,
  hotelDates, addDaysYMD, tournamentOptions, shortDateRange, type MatchTournament,
} from '@/lib/tournamentMatch';

const T = (p: Partial<MatchTournament> & { id: string }): MatchTournament => ({
  name: 'Tournament', start_date: '2027-01-16', end_date: '2027-01-18',
  location_city: '', venues: [], season_id: 's27', travel_required: false, ...p,
});

const TODAY = '2026-12-23';

describe('parsePlace', () => {
  it('reads city and state from a street address', () => {
    expect(parsePlace('75 S West Temple, Salt Lake City, UT 84101')).toEqual({ city: 'salt lake city', state: 'UT' });
    expect(parsePlace('75 S West Temple, Salt Lake City, UT 84101, USA')).toEqual({ city: 'salt lake city', state: 'UT' });
    expect(parsePlace('75 S West Temple, Salt Lake City UT 84101')).toEqual({ city: 'salt lake city', state: 'UT' });
  });
  it('normalizes nicknames, airport codes and state names', () => {
    expect(parsePlace('SLC')).toEqual({ city: 'salt lake city', state: 'UT' });
    expect(parsePlace('Salt Lake City, Utah')).toEqual({ city: 'salt lake city', state: 'UT' });
    expect(parsePlace('St. Louis, MO')).toEqual({ city: 'saint louis', state: 'MO' });
    expect(parsePlace('Salt Lake City')).toEqual({ city: 'salt lake city', state: null });
  });
  it('does not mistake lowercase words for states', () => {
    expect(parsePlace('hotel in town').state).toBeNull();
  });
  it('nearby city in the same state is a partial match; another state is a miss', () => {
    const slc = parsePlace('Salt Lake City, UT');
    expect(placeScore(parsePlace('Sandy, UT'), slc)).toBe(8);
    expect(placeScore(parsePlace('SLC'), slc)).toBe(20);
    expect(placeScore(parsePlace('Denver, CO'), slc)).toBeLessThan(0);
  });
});

describe('scoreTournament / bestTournamentMatch', () => {
  const slc = T({ id: 'slc', name: 'Salt Lake Showdown', location_city: 'Salt Lake City, UT', start_date: '2027-01-16', end_date: '2027-01-18', travel_required: false });
  const dallas = T({ id: 'dal', name: 'Lone Star Classic', location_city: 'Dallas, TX', start_date: '2027-01-16', end_date: '2027-01-17' });
  const later = T({ id: 'late', name: 'Spring Fling', location_city: 'Austin, TX', start_date: '2027-03-06', end_date: '2027-03-07' });

  it('matches an address-only hotel email to the Salt Lake City tournament (regression)', () => {
    // What classify-email returns for a hotel: an address, no location_city, no tournament name.
    const extracted = {
      hotel_name: 'Hyatt Regency Salt Lake City',
      check_in_date: '2027-01-15',
      check_out_date: '2027-01-18',
      address: '170 S West Temple, Salt Lake City, UT 84101',
    };
    const m = bestTournamentMatch([dallas, slc, later], inputFromExtracted(extracted, 'Your reservation', ''), { today: TODAY });
    expect(m?.tournament.id).toBe('slc');
    // Travel not required (the default) must not stop the match.
    expect(slc.travel_required).toBe(false);
  });

  it('a hotel with no check-out still matches by check-in', () => {
    const m = bestTournamentMatch([slc, later], { start: '2027-01-15', places: ['Salt Lake City, UT'] }, { today: TODAY });
    expect(m?.tournament.id).toBe('slc');
  });

  it('same name in two seasons: picks the one whose dates fit', () => {
    const lastYear = T({ id: 'slc26', name: 'Salt Lake Showdown', location_city: 'Salt Lake City, UT', start_date: '2026-01-17', end_date: '2026-01-19', season_id: 's26' });
    const input = { name: 'Salt Lake Showdown', start: '2027-01-15', end: '2027-01-18' };
    expect(bestTournamentMatch([lastYear, slc], input, { today: TODAY })?.tournament.id).toBe('slc');
    expect(bestTournamentMatch([slc, lastYear], input, { today: TODAY })?.tournament.id).toBe('slc');
  });

  it('same name, no dates: the active season wins', () => {
    const sibling = T({ id: 'slc-sib', name: 'Salt Lake Showdown', location_city: 'Salt Lake City, UT', season_id: 'other' });
    const input = { name: 'Salt Lake Showdown' };
    expect(bestTournamentMatch([sibling, slc], input, { today: TODAY, activeSeasonId: 's27' })?.tournament.id).toBe('slc');
    expect(bestTournamentMatch([slc, sibling], input, { today: TODAY, activeSeasonId: 'other' })?.tournament.id).toBe('slc-sib');
  });

  it('uses venue addresses when the tournament has no city', () => {
    const noCity = T({ id: 'v', location_city: '', venues: [{ address: '100 S West Temple, Salt Lake City, UT 84101', label: 'Salt Palace' }] });
    expect(scoreTournament(noCity, { places: ['SLC'] }, { today: TODAY })).toBeGreaterThanOrEqual(20);
  });

  it('drops long-past travel and far-off dates', () => {
    expect(scoreTournament(slc, { start: '2026-06-01', places: ['SLC'] }, { today: TODAY })).toBe(0);
    expect(bestTournamentMatch([later], { start: '2027-01-15', end: '2027-01-18' }, { today: TODAY })).toBeNull();
  });
});

describe('hotelDates', () => {
  it('missing check-out defaults to check-in + 1 night and is flagged', () => {
    expect(hotelDates('2027-01-15', '')).toEqual({ check_in: '2027-01-15', check_out: '2027-01-16', checkOutAssumed: true });
    expect(hotelDates('2027-01-31', undefined)?.check_out).toBe('2027-02-01');
    expect(hotelDates('2026-12-31', null)?.check_out).toBe('2027-01-01');
  });
  it('keeps a real check-out; no check-in means nothing to save', () => {
    expect(hotelDates('2027-01-15', '2027-01-18')).toEqual({ check_in: '2027-01-15', check_out: '2027-01-18', checkOutAssumed: false });
    expect(hotelDates('', '2027-01-18')).toBeNull();
  });
  it('addDaysYMD crosses month and leap boundaries', () => {
    expect(addDaysYMD('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysYMD('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('tournamentOptions', () => {
  const seasons = [{ id: 'a1s', athlete_id: 'a1' }, { id: 'a2s', athlete_id: 'a2' }];
  const athletes = [{ id: 'a1', first_name: 'Drue' }, { id: 'a2', first_name: 'Miles' }];
  it('lists every tournament, travel first, with unique labels and ids as values', () => {
    const list = [
      T({ id: 'x', name: 'Local', start_date: '2027-01-02', end_date: '2027-01-02', season_id: 'a1s' }),
      T({ id: 'y', name: 'SLC', start_date: '2027-01-16', end_date: '2027-01-18', season_id: 'a1s', travel_required: true }),
      T({ id: 'z', name: 'SLC', start_date: '2027-01-16', end_date: '2027-01-18', season_id: 'a2s', travel_required: true }),
    ];
    const opts = tournamentOptions(list, { seasons, athletes });
    expect(opts.map((o) => o.id)).toEqual(['y', 'z', 'x']);
    expect(opts[0].label).toBe('SLC · Jan 16–18, 2027 (Drue)');
    expect(opts[1].label).toBe('SLC · Jan 16–18, 2027 (Miles)');
    expect(new Set(opts.map((o) => o.label)).size).toBe(3);
  });
  it('one athlete: no name; exact duplicates still get unique labels', () => {
    const list = [T({ id: 'p', name: 'A', season_id: 'a1s' }), T({ id: 'q', name: 'A', season_id: 'a1s' })];
    const opts = tournamentOptions(list, { seasons, athletes: [athletes[0]] });
    expect(opts.map((o) => o.label)).toEqual(['A · Jan 16–18, 2027', 'A · Jan 16–18, 2027 #2']);
  });
  it('shortDateRange formats across months and years', () => {
    expect(shortDateRange('2027-01-30', '2027-02-01')).toBe('Jan 30 – Feb 1, 2027');
    expect(shortDateRange('2026-12-30', '2027-01-01')).toBe('Dec 30, 2026 – Jan 1, 2027');
    expect(shortDateRange('2027-01-16', '2027-01-16')).toBe('Jan 16, 2027');
  });
});
