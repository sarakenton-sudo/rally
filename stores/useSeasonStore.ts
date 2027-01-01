import { create } from 'zustand';
import type { Tournament, TournamentTicket, HotelBooking, FlightBooking, AdminConfig, USAVProfile, ForwardedEmail, Athlete, Season, AdminAthlete } from '@/types/database';

interface SeasonState {
  tournaments: Tournament[];
  hotelBookings: HotelBooking[];
  flightBookings: FlightBooking[];
  adminConfig: AdminConfig | null;
  usavProfiles: USAVProfile[];
  forwardedEmails: ForwardedEmail[];
  athletes: Athlete[];
  seasons: Season[];
  /** Archived seasons (hidden from Home, Schedule, Travel). */
  archivedSeasons: Season[];
  setArchivedSeasons: (seasons: Season[]) => void;
  adminAthletes: AdminAthlete[];
  tournamentTickets: TournamentTicket[];
  activeSeasonId: string | null;
  isLoading: boolean;
  /** Changing it reloads the family's data (useSupabaseData). See requestReload. */
  reloadToken: number;
  hideTravelCosts: boolean;

  setTournamentTickets: (tickets: TournamentTicket[]) => void;
  setTournaments: (tournaments: Tournament[]) => void;
  addTournament: (tournament: Tournament) => void;
  updateTournament: (id: string, updates: Partial<Tournament>) => void;

  setHotelBookings: (bookings: HotelBooking[]) => void;
  addHotelBooking: (booking: HotelBooking) => void;
  updateHotelBooking: (id: string, updates: Partial<HotelBooking>) => void;
  removeHotelBooking: (id: string) => void;

  setFlightBookings: (bookings: FlightBooking[]) => void;
  addFlightBooking: (booking: FlightBooking) => void;
  updateFlightBooking: (id: string, updates: Partial<FlightBooking>) => void;
  removeFlightBooking: (id: string) => void;

  removeTournament: (id: string) => void;

  setAdminConfig: (config: AdminConfig | null) => void;
  setUSAVProfiles: (profiles: USAVProfile[]) => void;
  addUSAVProfile: (profile: USAVProfile) => void;
  updateUSAVProfile: (id: string, updates: Partial<USAVProfile>) => void;
  removeUSAVProfile: (id: string) => void;
  setForwardedEmails: (emails: ForwardedEmail[]) => void;
  addForwardedEmail: (email: ForwardedEmail) => void;
  updateForwardedEmail: (id: string, updates: Partial<ForwardedEmail>) => void;
  removeForwardedEmail: (id: string) => void;
  setAthletes: (athletes: Athlete[]) => void;
  setSeasons: (seasons: Season[]) => void;
  removeSeason: (id: string) => void;
  setAdminAthletes: (adminAthletes: AdminAthlete[]) => void;
  setActiveSeasonId: (id: string | null) => void;
  /** Schedule tab filter (header switcher): 'all' or an athlete id / a team (season) id. */
  scheduleAthlete: string;
  scheduleTeam: string;
  setScheduleFilter: (f: { athlete?: string; team?: string }) => void;
  setLoading: (loading: boolean) => void;
  /** This login's access just changed (invite accepted): reload, and count as loading until it's done. */
  requestReload: () => void;
  setHideTravelCosts: (hide: boolean) => void;
}

export const useSeasonStore = create<SeasonState>((set) => ({
  tournaments: [],
  hotelBookings: [],
  flightBookings: [],
  adminConfig: null,
  usavProfiles: [],
  forwardedEmails: [],
  athletes: [],
  seasons: [],
  archivedSeasons: [],
  adminAthletes: [],
  tournamentTickets: [],
  activeSeasonId: null,
  isLoading: false,
  reloadToken: 0,
  hideTravelCosts: false,

  setTournamentTickets: (tournamentTickets) => set({ tournamentTickets }),
  setTournaments: (tournaments) => set({ tournaments }),
  addTournament: (tournament) =>
    set((state) => ({ tournaments: [...state.tournaments, tournament] })),
  updateTournament: (id, updates) =>
    set((state) => ({
      tournaments: state.tournaments.map((t) =>
        t.id === id ? { ...t, ...updates } : t
      ),
    })),

  setHotelBookings: (hotelBookings) => set({ hotelBookings }),
  addHotelBooking: (booking) =>
    set((state) => ({ hotelBookings: [...state.hotelBookings, booking] })),
  updateHotelBooking: (id, updates) =>
    set((state) => ({
      hotelBookings: state.hotelBookings.map((h) =>
        h.id === id ? { ...h, ...updates } : h
      ),
    })),
  removeHotelBooking: (id) =>
    set((state) => ({ hotelBookings: state.hotelBookings.filter((h) => h.id !== id) })),

  setFlightBookings: (flightBookings) => set({ flightBookings }),
  addFlightBooking: (booking) =>
    set((state) => ({ flightBookings: [...state.flightBookings, booking] })),
  updateFlightBooking: (id, updates) =>
    set((state) => ({
      flightBookings: state.flightBookings.map((f) =>
        f.id === id ? { ...f, ...updates } : f
      ),
    })),
  removeFlightBooking: (id) =>
    set((state) => ({ flightBookings: state.flightBookings.filter((f) => f.id !== id) })),

  removeTournament: (id) =>
    set((state) => ({ tournaments: state.tournaments.filter((t) => t.id !== id) })),

  setAdminConfig: (adminConfig) => set({ adminConfig }),
  setUSAVProfiles: (usavProfiles) => set({ usavProfiles }),
  addUSAVProfile: (profile) =>
    set((state) => ({ usavProfiles: [...state.usavProfiles, profile] })),
  updateUSAVProfile: (id, updates) =>
    set((state) => ({
      usavProfiles: state.usavProfiles.map((p) =>
        p.id === id ? { ...p, ...updates } : p
      ),
    })),
  removeUSAVProfile: (id) =>
    set((state) => ({ usavProfiles: state.usavProfiles.filter((p) => p.id !== id) })),
  setForwardedEmails: (forwardedEmails) => set({ forwardedEmails }),
  addForwardedEmail: (email) =>
    set((state) => ({ forwardedEmails: [email, ...state.forwardedEmails] })),
  updateForwardedEmail: (id, updates) =>
    set((state) => ({
      forwardedEmails: state.forwardedEmails.map((e) =>
        e.id === id ? { ...e, ...updates } : e
      ),
    })),
  removeForwardedEmail: (id) =>
    set((state) => ({ forwardedEmails: state.forwardedEmails.filter((e) => e.id !== id) })),
  setAthletes: (athletes) => set({ athletes }),
  setSeasons: (seasons) => set({ seasons }),
  setArchivedSeasons: (archivedSeasons) => set({ archivedSeasons }),
  removeSeason: (id) =>
    set((state) => ({ seasons: state.seasons.filter((s) => s.id !== id) })),
  setAdminAthletes: (adminAthletes) => set({ adminAthletes }),
  setActiveSeasonId: (activeSeasonId) => set({ activeSeasonId }),
  scheduleAthlete: 'all',
  scheduleTeam: 'all',
  setScheduleFilter: (f) => set((st) => ({ scheduleAthlete: f.athlete ?? st.scheduleAthlete, scheduleTeam: f.team ?? st.scheduleTeam })),
  setLoading: (isLoading) => set({ isLoading }),
  requestReload: () => set((s) => ({ isLoading: true, reloadToken: s.reloadToken + 1 })),
  setHideTravelCosts: (hideTravelCosts) => set({ hideTravelCosts }),
}));
