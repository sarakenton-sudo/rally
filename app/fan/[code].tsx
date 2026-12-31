import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import InviteLanding from '@/components/InviteLanding';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/AuthProvider';
import { parseFanCode, rememberFanCode, acceptFanInvite } from '@/lib/fan';

/**
 * rally-hub.com/fan/<code> — a guest's invite. Works signed out. Shows who
 * invited them, then: get the app (App Store) or continue on the web.
 * The code is remembered through sign-up and accepted on the fan home.
 */
export default function FanInvite() {
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = parseFanCode(String(raw ?? ''));
  const { session, refreshProfile } = useAuth();
  const [info, setInfo] = useState<{ guest_name: string | null; athlete_first_name: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    rememberFanCode(code);
    (supabase.rpc as any)('get_fan_invite', { p_code: code }).then(({ data }: any) => setInfo(data ?? null));
  }, [code]);

  const athlete = info?.athlete_first_name ?? 'the athlete';

  const onContinue = async () => {
    if (!session) { router.push({ pathname: '/auth', params: { signup: 'true', fan: code } }); return; }
    setBusy(true);
    const { error: e } = await acceptFanInvite(code);
    if (!e) await refreshProfile(); // role is now 'fan': otherwise routing bounces to parent onboarding
    setBusy(false);
    if (e) { setError(e); return; }
    router.replace('/fan-home' as any);
  };

  return (
    <InviteLanding
      path={`/fan/${code}`}
      loading={info === undefined}
      invalid={info === null ? 'Ask the family to send you a new invite from RallyHUB.' : null}
      title={`${info?.guest_name ? `${info.guest_name}, follow ` : 'Follow '}${athlete}'s volleyball season`}
      subtitle="Tournament dates and locations, live streams and tickets, all in one place. Free."
      bullets={[['calendar', 'Every upcoming tournament, by month'], ['navigate', 'Directions to each venue'], ['videocam', 'Live stream and ticket links']]}
      continueLabel={session ? `Follow ${athlete}` : Platform.OS === 'web' ? 'Continue on the web' : 'Create my free account'}
      onContinue={onContinue}
      busy={busy}
      error={error}
    />
  );
}
