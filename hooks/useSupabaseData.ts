import { track } from '@/lib/track-event';
import { useEffect, useCallback, useState, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/AuthProvider';
import { useSeasonStore } from '@/stores/useSeasonStore';
import { useGuestStore } from '@/stores/useGuestStore';
import type {
  Tournament,
  TournamentTicket,
  HotelBooking,
  FlightBooking,
  AdminConfig,
  TeamEvent,
  Guest,
  TournamentGuest,
  USAVProfile,
  ForwardedEmail,
  Athlete,
  Season,
  AdminAthlete,
} from '@/types/database';

const isConfigured = !!(
  process.env.EXPO_PUBLIC_SUPABASE_URL &&
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
);

/**
 * Fetches all season data from Supabase and populates Zustand stores.
 * Returns loading/error state and a refresh function.
 */
export function useSupabaseData() {
  const { user } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    setTournaments,
    setTournamentTickets,
    setHotelBookings,
    setFlightBookings,
    setAdminConfig,
    setUSAVProfiles,
    setForwardedEmails,
    setAthletes,
    setSeasons,
    setAdminAthletes,
    setActiveSeasonId,
    setLoading,
  } = useSeasonStore();

  const { setGuests, setTournamentGuests } = useGuestStore();
  const reloadToken = useSeasonStore((s) => s.reloadToken);
  const runRef = useRef(0);

  const fetchAll = useCallback(async () => {
    if (!isConfigured || !user) return;
    // A newer load, or an invite accepted meanwhile, makes this one out of date.
    const run = ++runRef.current;
    const token = useSeasonStore.getState().reloadToken;
    const stale = () => run !== runRef.current || token !== useSeasonStore.getState().reloadToken;

    setIsLoading(true);
    setLoading(true);
    setError(null);

    try {
      // Fetch all data in parallel
      const [
        tournamentsRes,
        hotelsRes,
        flightsRes,
        ticketsRes,
        configRes,
        guestsRes,
        tgRes,
        usavRes,
        emailsRes,
        athletesRes,
        seasonsRes,
        adminAthletesRes,
      ] = await Promise.all([
        supabase
          .from('tournaments')
          .select('*')
          .order('start_date', { ascending: true }),
        supabase
          .from('hotel_bookings')
          .select('*')
          .order('check_in', { ascending: true }),
        supabase
          .from('flight_bookings')
          .select('*')
          .order('departure_date', { ascending: true }),
        supabase
          .from('tournament_tickets')
          .select('*')
          .order('created_at', { ascending: true }),
        supabase
          .from('admin_config')
          .select('*')
          .eq('user_id', user.id)
          .single(),
        supabase
          .from('guests')
          .select('*')
          .order('name', { ascending: true }),
        supabase
          .from('tournament_guests')
          .select('*'),
        supabase
          .from('usav_profiles')
          .select('*')
          .order('member_name', { ascending: true }),
        supabase
          .from('forwarded_emails')
          .select('*')
          .order('received_at', { ascending: false })
          .limit(50),
        supabase
          .from('athletes')
          .select('*'),
        supabase
          .from('seasons')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('admin_athletes')
          .select('*'),
      ]);

      if (stale()) return;
      if (tournamentsRes.error) throw tournamentsRes.error;
      if (hotelsRes.error) throw hotelsRes.error;
      if (flightsRes.error) throw flightsRes.error;
      if (guestsRes.error) throw guestsRes.error;
      if (tgRes.error) throw tgRes.error;
      // configRes might be null (no config yet) — that's ok

      // Archived seasons (00103) and their tournaments stay out of the app's lists.
      const allSeasons = (seasonsRes.data as Season[] | null) ?? [];
      const archivedIds = new Set(allSeasons.filter((x) => x.archived_at).map((x) => x.id));
      setTournaments((tournamentsRes.data as Tournament[]).filter((t) => !archivedIds.has(t.season_id)));
      setHotelBookings(hotelsRes.data as HotelBooking[]);
      setFlightBookings(flightsRes.data as FlightBooking[]);
      if (!ticketsRes.error && ticketsRes.data) {
        setTournamentTickets(ticketsRes.data as TournamentTicket[]);
      }
      setAdminConfig((configRes.data as AdminConfig | null) ?? null);
      setGuests(guestsRes.data as Guest[]);
      setTournamentGuests(tgRes.data as TournamentGuest[]);
      if (!usavRes.error && usavRes.data) {
        setUSAVProfiles(usavRes.data as USAVProfile[]);
      }
      if (!emailsRes.error && emailsRes.data) {
        setForwardedEmails(emailsRes.data as ForwardedEmail[]);
      } else if (emailsRes.error) {
        console.error('[Data] Failed to fetch forwarded emails:', emailsRes.error);
      }
      if (!athletesRes.error && athletesRes.data) {
        setAthletes(athletesRes.data as Athlete[]);
      }
      if (!seasonsRes.error && seasonsRes.data) {
        setSeasons(allSeasons.filter((x) => !x.archived_at));
        useSeasonStore.getState().setArchivedSeasons(allSeasons.filter((x) => !!x.archived_at));
      }
      if (!adminAthletesRes.error && adminAthletesRes.data) {
        setAdminAthletes(adminAthletesRes.data as AdminAthlete[]);
      }

      // Set active season from admin_config
      let config = configRes.data as AdminConfig | null;

      // If no config for current user, try to read a shared primary admin's config (co-parent case)
      if (!config) {
        const { data: sharedConfigs } = await supabase
          .from('admin_config')
          .select('*')
          .neq('user_id', user.id)
          .limit(1);
        if (stale()) return;
        if (sharedConfigs && sharedConfigs.length > 0) {
          config = sharedConfigs[0] as AdminConfig;
          setAdminConfig(config);
        }
      }

      if (config?.active_season_id) {
        setActiveSeasonId(config.active_season_id);
      } else if (seasonsRes.data && seasonsRes.data.length > 0) {
        // Fallback: use first active season
        const activeSeason = (seasonsRes.data as Season[]).find(s => s.is_active);
        if (activeSeason) {
          setActiveSeasonId(activeSeason.id);
        }
      }
    } catch (err: any) {
      console.error('Failed to fetch data:', err);
      setError(err.message ?? 'Failed to load data');
    } finally {
      if (!stale()) {
        setIsLoading(false);
        setLoading(false);
      }
    }
  }, [user]);

  // Fetch on mount, when the user changes, and when their access changes
  useEffect(() => {
    fetchAll();
  }, [fetchAll, reloadToken]);

  return { isLoading, error, refresh: fetchAll, isConfigured };
}

/**
 * Hook to fetch team events for a specific tournament (or all).
 */
export function useTeamEvents(tournamentId?: string) {
  const { user } = useAuth();
  const [events, setEvents] = useState<TeamEvent[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isConfigured || !user) return;

    const fetch = async () => {
      setIsLoading(true);
      let query = supabase.from('team_events').select('*').order('date');
      if (tournamentId) {
        query = query.eq('tournament_id', tournamentId);
      }
      const { data, error } = await query;
      if (!error && data) {
        setEvents(data as TeamEvent[]);
      }
      setIsLoading(false);
    };

    fetch();
  }, [user, tournamentId]);

  return { events, isLoading };
}

// ============================================================
// Mutation helpers
// ============================================================

export async function insertTournament(tournament: Omit<Tournament, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('tournaments')
    .insert(tournament as any)
    .select()
    .single();
  if (data && !error) track('tournament_added', { tournament_id: (data as any).id });
  return { data: data as Tournament | null, error };
}

export async function updateTournament(id: string, updates: Partial<Tournament>) {
  const { data, error } = await (supabase
    .from('tournaments') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as Tournament | null, error };
}

export async function insertHotelBooking(booking: Omit<HotelBooking, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('hotel_bookings')
    .insert(booking as any)
    .select()
    .single();
  if (data && !error) track('hotel_added', { tournament_id: (data as any).tournament_id });
  return { data: data as HotelBooking | null, error };
}

export async function updateHotelBooking(id: string, updates: Partial<HotelBooking>) {
  const { data, error } = await (supabase
    .from('hotel_bookings') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as HotelBooking | null, error };
}

export async function deleteHotelBooking(id: string) {
  return supabase.from('hotel_bookings').delete().eq('id', id);
}

export async function deleteTournament(id: string) {
  track('tournament_deleted');
  return supabase.from('tournaments').delete().eq('id', id);
}

export async function deleteSeason(id: string) {
  return supabase.from('seasons').delete().eq('id', id);
}

export async function updateFlightBooking(id: string, updates: Partial<FlightBooking>) {
  const { data, error } = await (supabase
    .from('flight_bookings') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as FlightBooking | null, error };
}

export async function deleteFlightBooking(id: string) {
  return supabase.from('flight_bookings').delete().eq('id', id);
}

export async function insertFlightBooking(booking: Omit<FlightBooking, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('flight_bookings')
    .insert(booking as any)
    .select()
    .single();
  if (data && !error) track('flight_added', { tournament_id: (data as any).tournament_id });
  return { data: data as FlightBooking | null, error };
}

export async function insertGuest(guest: Omit<Guest, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('guests')
    .insert(guest as any)
    .select()
    .single();
  return { data: data as Guest | null, error };
}

export async function updateGuest(id: string, updates: Partial<Guest>) {
  const { data, error } = await (supabase
    .from('guests') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as Guest | null, error };
}

export async function deleteGuest(id: string) {
  return supabase.from('guests').delete().eq('id', id);
}

export async function upsertTournamentGuest(tg: TournamentGuest) {
  const { data, error } = await supabase
    .from('tournament_guests')
    .upsert(tg as any)
    .select()
    .single();
  return { data: data as TournamentGuest | null, error };
}

export async function updateAdminConfig(id: string, updates: Partial<AdminConfig>) {
  const { data, error } = await (supabase
    .from('admin_config') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as AdminConfig | null, error };
}

export async function updateSeason(id: string, updates: Partial<Season>) {
  const { data, error } = await (supabase
    .from('seasons') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as Season | null, error };
}

export async function updateAthlete(id: string, updates: Partial<Athlete>) {
  const { data, error } = await (supabase
    .from('athletes') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as Athlete | null, error };
}

export async function insertTeamEvent(event: Omit<TeamEvent, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('team_events')
    .insert(event as any)
    .select()
    .single();
  if (data && !error) track('team_event_added', { event_type: (data as any).event_type });
  return { data: data as TeamEvent | null, error };
}

export async function updateTeamEvent(id: string, updates: Partial<Omit<TeamEvent, 'id' | 'created_at'>>) {
  const { error } = await (supabase
    .from('team_events') as any)
    .update(updates)
    .eq('id', id);
  return { error };
}

export async function deleteTeamEvent(id: string) {
  const { error } = await supabase
    .from('team_events')
    .delete()
    .eq('id', id);
  return { error };
}

export async function insertUSAVProfile(profile: Omit<USAVProfile, 'id' | 'created_at'>) {
  const { data, error } = await supabase
    .from('usav_profiles')
    .insert(profile as any)
    .select()
    .single();
  return { data: data as USAVProfile | null, error };
}

export async function updateUSAVProfile(id: string, updates: Partial<USAVProfile>) {
  const { data, error } = await (supabase
    .from('usav_profiles') as any)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  return { data: data as USAVProfile | null, error };
}

export async function deleteUSAVProfile(id: string) {
  return supabase.from('usav_profiles').delete().eq('id', id);
}
