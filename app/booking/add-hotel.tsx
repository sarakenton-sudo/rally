import { useState, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, Switch, Alert, KeyboardAvoidingView, Platform, Linking } from 'react-native';
import { SafeAreaView } from '@/components/SafeAreaView';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import FormField from '@/components/FormField';
import DatePickerField from '@/components/DatePickerField';
import DropdownField from '@/components/DropdownField';
import { useSeasonStore } from '@/stores/useSeasonStore';
import { useAuth } from '@/providers/AuthProvider';
import { insertHotelBooking, updateHotelBooking as updateHotelBookingDB, deleteHotelBooking as deleteHotelBookingDB } from '@/hooks/useSupabaseData';
import { daysUntil, toLocalYMD } from '@/lib/dates';
import { tournamentOptions as buildTournamentOptions } from '@/lib/tournamentMatch';
import { useIconColors } from '@/lib/colors';
import { notifySuccess, notifyError } from '@/lib/haptics';
import type { HotelBooking, BookingPlatform, BookingStatus } from '@/types/database';
import { showToast } from '@/components/Toast';

const PLATFORMS: BookingPlatform[] = ['Bonvoy', 'Booking.com', 'Travel Source', 'Expedia', 'Direct', 'Other'];

export default function AddHotelBookingScreen() {
  // notes: raw text from an unclassified paste in the + sheet
  // hotelName…address: pre-fill from a forwarded email (app/email/detail.tsx)
  const params = useLocalSearchParams<{
    tournamentId?: string; editId?: string; notes?: string;
    hotelName?: string; checkIn?: string; checkOut?: string; confirmationNumber?: string;
    cost?: string; cancellationDeadline?: string; address?: string;
  }>();
  const editId = params.editId;
  const existing = useSeasonStore((s) => s.hotelBookings.find((h) => h.id === editId));

  // Form state — pre-fill from existing booking when editing
  const ymdParam = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00') : null);
  const [hotelName, setHotelName] = useState(existing?.hotel_name ?? params.hotelName ?? '');
  const [platform, setPlatform] = useState<string>(existing?.platform ?? '');
  const [reservationNumber, setReservationNumber] = useState(existing?.reservation_number ?? params.confirmationNumber ?? '');
  const [checkIn, setCheckIn] = useState<Date | null>(existing ? new Date(existing.check_in + 'T12:00:00') : ymdParam(params.checkIn));
  const [checkOut, setCheckOut] = useState<Date | null>(existing ? new Date(existing.check_out + 'T12:00:00') : ymdParam(params.checkOut));
  const [bookedBy, setBookedBy] = useState(existing?.booked_by ?? '');
  const [bookingName, setBookingName] = useState(existing?.booking_name ?? '');
  const [cancellationDeadline, setCancellationDeadline] = useState<Date | null>(
    existing?.cancellation_deadline ? new Date(existing.cancellation_deadline + 'T12:00:00') : existing ? null : ymdParam(params.cancellationDeadline)
  );
  const [cost, setCost] = useState(existing?.cost != null ? String(existing.cost) : params.cost ?? '');
  const [address, setAddress] = useState(existing?.address ?? params.address ?? '');
  const [isBackup, setIsBackup] = useState(existing?.is_backup ?? false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedTournamentId, setSelectedTournamentId] = useState(
    existing?.tournament_id ?? params.tournamentId ?? ''
  );

  // Read from store
  const tournaments = useSeasonStore((s) => s.tournaments);
  const athletes = useSeasonStore((s) => s.athletes);
  const seasons = useSeasonStore((s) => s.seasons);
  const activeSeasonId = useSeasonStore((s) => s.activeSeasonId);
  const { user } = useAuth();

  // Athlete/season selection for filtering tournaments
  const hasMultipleAthletes = athletes.length > 1;
  const [selectedAthleteId, setSelectedAthleteId] = useState(() => {
    // Default to the athlete of the booking's (or passed-in) tournament, or active season's athlete
    const initialTid = existing?.tournament_id ?? params.tournamentId;
    if (initialTid) {
      const t = tournaments.find((tour) => tour.id === initialTid);
      const s = t ? seasons.find((se) => se.id === t.season_id) : null;
      if (s?.athlete_id) return s.athlete_id;
    }
    const activeSeason = seasons.find((s) => s.id === activeSeasonId);
    return activeSeason?.athlete_id ?? athletes[0]?.id ?? '';
  });

  const athleteSeasonIds = useMemo(() => {
    const athleteSeasons = seasons.filter((s) => s.athlete_id === selectedAthleteId);
    return new Set(athleteSeasons.map((s) => s.id));
  }, [seasons, selectedAthleteId]);

  // Every tournament for this athlete (travel ones first). Travel Required
  // defaults off, so filtering on it hid real trips. Picked by id: the same
  // name can recur across seasons.
  const tournamentChoices = useMemo(
    () => buildTournamentOptions(tournaments.filter((t) => athleteSeasonIds.has(t.season_id))),
    [tournaments, athleteSeasonIds]
  );
  const tournamentOptions = useMemo(() => tournamentChoices.map((o) => o.label), [tournamentChoices]);
  const selectedTournamentName = tournamentChoices.find((o) => o.id === selectedTournamentId)?.label
    ?? buildTournamentOptions(tournaments.filter((t) => t.id === selectedTournamentId))[0]?.label ?? '';

  const handleAthleteChange = (name: string) => {
    const a = athletes.find((ath) => `${ath.first_name}${ath.last_name ? ' ' + ath.last_name : ''}` === name);
    if (a) {
      setSelectedAthleteId(a.id);
      setSelectedTournamentId(''); // Reset tournament when athlete changes
    }
  };

  const handleTournamentChange = (label: string) => {
    const o = tournamentChoices.find((c) => c.label === label);
    if (o) setSelectedTournamentId(o.id);
  };

  // Cancellation deadline danger highlight
  const cancellationDaysAway = cancellationDeadline
    ? daysUntil(toLocalYMD(cancellationDeadline))
    : null;
  const cancellationDanger = cancellationDaysAway !== null && cancellationDaysAway <= 7 && cancellationDaysAway >= 0;

  const ic = useIconColors();
  const addHotelBooking = useSeasonStore((s) => s.addHotelBooking);
  const updateHotelBookingStore = useSeasonStore((s) => s.updateHotelBooking);
  const removeHotelBooking = useSeasonStore((s) => s.removeHotelBooking);

  const isSupabaseConfigured = !!(process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);

  const showAlert = (title: string, msg: string, onOk?: () => void) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}: ${msg}`);
      onOk?.();
    } else {
      Alert.alert(title, msg, onOk ? [{ text: 'OK', onPress: onOk }] : undefined);
    }
  };

  const handleSave = async () => {
    if (!hotelName.trim()) { showAlert('Missing field', 'Please enter a hotel name.'); return; }
    if (!platform) { showAlert('Missing field', 'Please select a booking platform.'); return; }
    if (!checkIn || !checkOut) { showAlert('Missing field', 'Please set check-in and check-out dates.'); return; }
    if (!selectedTournamentId) { showAlert('Missing field', 'Please select a tournament.'); return; }
    if (checkOut < checkIn) { showAlert('Check dates', 'Check-out is before check-in.'); return; }
    // Editing a booking that isn't loaded would otherwise insert a duplicate.
    if (editId && !existing) { showAlert('Not loaded', 'This hotel isn\'t loaded yet. Go back, pull to refresh, and try again.'); return; }

    setIsSaving(true);

    const bookingData = {
      created_by_user_id: user?.id ?? '00000000-0000-0000-0000-000000000001',
      tournament_id: selectedTournamentId,
      hotel_name: hotelName.trim(),
      platform: platform as BookingPlatform,
      booking_name: bookingName.trim(),
      booked_by: bookedBy.trim(),
      reservation_number: reservationNumber.trim(),
      check_in: toLocalYMD(checkIn),
      check_out: toLocalYMD(checkOut),
      cancellation_deadline: cancellationDeadline ? toLocalYMD(cancellationDeadline) : null,
      cost: cost ? parseFloat(cost) : null,
      is_backup: isBackup,
      status: (existing?.status ?? 'confirmed') as BookingStatus,
      notes: existing?.notes ?? params.notes ?? '',
      address: address.trim(),
    };

    try {
      if (editId && existing) {
        if (isSupabaseConfigured && user) {
          const { error } = await updateHotelBookingDB(editId, bookingData);
          if (error) { showAlert('Save failed', error.message); return; }
        }
        updateHotelBookingStore(editId, bookingData);
        notifySuccess();
      } else {
        if (isSupabaseConfigured && user) {
          const { data, error } = await insertHotelBooking(bookingData);
          if (error) { showAlert('Save failed', error.message); return; }
          if (data) { addHotelBooking(data); notifySuccess(); }
        } else {
          const booking: HotelBooking = {
            ...bookingData,
            id: `h-${Date.now()}`,
            created_at: new Date().toISOString(),
          };
          addHotelBooking(booking);
          notifySuccess();
        }
      }
      router.back();
      const tid = bookingData.tournament_id;
      showToast('Hotel saved', tid ? { actionLabel: 'View', onAction: () => router.push(`/tournament/${tid}`) } : {});
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (Platform.OS === 'web') {
      if (!window.confirm(`Delete "${existing?.hotel_name}"? This cannot be undone.`)) return;
    } else {
      return new Promise<void>((resolve) => {
        Alert.alert('Delete Hotel', `Delete "${existing?.hotel_name}"? This cannot be undone.`, [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve() },
          { text: 'Delete', style: 'destructive', onPress: async () => {
            if (isSupabaseConfigured && user && editId) await deleteHotelBookingDB(editId);
            removeHotelBooking(editId!);
            notifySuccess();
            router.back();
            resolve();
          }},
        ]);
      });
    }
    if (isSupabaseConfigured && user && editId) await deleteHotelBookingDB(editId);
    removeHotelBooking(editId!);
    notifySuccess();
    router.back();
  };

  return (
    <SafeAreaView className="flex-1 bg-warm-white dark:bg-bark" edges={['bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        {/* Header */}
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-parchment dark:border-bark-light">
          <Pressable onPress={() => router.back()} className="p-1">
            <Ionicons name="close" size={24} color={ic.muted} />
          </Pressable>
          <Text className="text-lg font-bold text-bark dark:text-cream">
            {editId ? 'Edit Hotel Booking' : 'Add Hotel Booking'}
          </Text>
          <Pressable
            onPress={handleSave}
            disabled={isSaving}
            className={`px-4 py-1.5 rounded-lg ${isSaving ? 'bg-parchment' : 'bg-rally-600 active:opacity-80'}`}
          >
            <Text className="text-sm font-semibold text-cream">{isSaving ? 'Saving...' : 'Save'}</Text>
          </Pressable>
        </View>

        <ScrollView className="flex-1 px-4 pt-4" keyboardShouldPersistTaps="handled">
          {hasMultipleAthletes && (
            <DropdownField
              label="Athlete"
              value={athletes.find((a) => a.id === selectedAthleteId)
                ? `${athletes.find((a) => a.id === selectedAthleteId)!.first_name}${athletes.find((a) => a.id === selectedAthleteId)!.last_name ? ' ' + athletes.find((a) => a.id === selectedAthleteId)!.last_name : ''}`
                : ''}
              options={athletes.map((a) => `${a.first_name}${a.last_name ? ' ' + a.last_name : ''}`)}
              onChange={handleAthleteChange}
            />
          )}
          <DropdownField
            label="Tournament"
            value={selectedTournamentName}
            options={tournamentOptions}
            onChange={handleTournamentChange}
          />
          <FormField label="Hotel Name" value={hotelName} onChangeText={setHotelName} placeholder="e.g. Marriott Marquis Houston" />
          <DropdownField label="Booking Platform" value={platform} options={PLATFORMS} onChange={setPlatform} />
          <FormField label="Reservation Number" value={reservationNumber} onChangeText={setReservationNumber} placeholder="e.g. 217759" />
          <FormField label="Address" value={address} onChangeText={setAddress} placeholder="e.g. 1777 Walker St, Houston, TX 77010" />
          {address.trim().length > 0 && (
            <Pressable
              className="flex-row items-center justify-center bg-rally-50 dark:bg-rally-900/20 rounded-lg py-2.5 mb-4 -mt-2 active:opacity-70"
              onPress={() => {
                const encoded = encodeURIComponent(address.trim());
                const url = Platform.select({
                  ios: `maps:?q=${encoded}`,
                  android: `geo:0,0?q=${encoded}`,
                  default: `https://maps.google.com/?q=${encoded}`,
                });
                if (url) Linking.openURL(url);
              }}
            >
              <Ionicons name="navigate" size={16} color="#3B82B0" />
              <Text className="text-sm font-semibold text-rally-600 ml-2">Directions</Text>
            </Pressable>
          )}

          <View className="flex-row gap-3">
            <View className="flex-1">
              <DatePickerField label="Check-in" value={checkIn} onChange={setCheckIn} />
            </View>
            <View className="flex-1">
              <DatePickerField label="Check-out" value={checkOut} onChange={setCheckOut} />
            </View>
          </View>

          <FormField label="Booked By" value={bookedBy} onChangeText={setBookedBy} placeholder="e.g. Sara" />
          <FormField label="Name on Reservation" value={bookingName} onChangeText={setBookingName} placeholder="e.g. Sara + Kenton" />

          <DatePickerField label="Cancellation Deadline" value={cancellationDeadline} onChange={setCancellationDeadline} highlightDanger={cancellationDanger} />
          {cancellationDanger && (
            <View className="bg-red-50 rounded-lg px-3 py-2 mb-4 flex-row items-center -mt-2">
              <Ionicons name="alert-circle" size={16} color="#dc2626" />
              <Text className="text-xs font-semibold text-red-600 ml-1.5">
                Cancellation deadline is {cancellationDaysAway} day{cancellationDaysAway !== 1 ? 's' : ''} away!
              </Text>
            </View>
          )}

          <FormField label="Estimated Cost" value={cost} onChangeText={setCost} placeholder="0.00" keyboardType="decimal-pad" />

          {/* Backup toggle */}
          <View className="flex-row items-center justify-between mb-6 bg-cream dark:bg-bark-light rounded-xl px-4 py-3">
            <View className="flex-1 mr-4">
              <Text className="text-sm font-medium text-bark dark:text-parchment">
                Backup Hotel
              </Text>
              <Text className="text-xs text-stone dark:text-stone mt-0.5">
                Mark as "just in case" — gets a distinct visual indicator and its own cancellation tracking
              </Text>
            </View>
            <Switch
              value={isBackup}
              onValueChange={setIsBackup}
              trackColor={{ false: '#D8E2EC', true: '#7DBDD9' }}
              thumbColor={isBackup ? '#3B82B0' : '#FEFEFE'}
            />
          </View>

          {/* Delete button when editing */}
          {editId && existing && (
            <Pressable
              className="bg-red-50 dark:bg-red-900/20 rounded-xl py-4 items-center mb-6 active:opacity-80"
              onPress={handleDelete}
            >
              <View className="flex-row items-center">
                <Ionicons name="trash-outline" size={18} color="#dc2626" />
                <Text className="text-sm font-semibold text-red-600 dark:text-red-400 ml-2">
                  Delete Hotel Booking
                </Text>
              </View>
            </Pressable>
          )}

          <View className="h-8" />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
