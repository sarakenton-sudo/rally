import { useEffect, useState } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import InviteLanding from '@/components/InviteLanding';
import { useAuth } from '@/providers/AuthProvider';
import { connectToCoach } from '@/lib/coach';
import { rememberNextPath } from '@/lib/bookingPage';
import { fetchCoachInvite, type CoachInvitePreview } from '@/lib/invitePreview';

/** rally-hub.com/connect/<code> — a coach invites a family to book lessons. Works signed out. */
export default function CoachClientInvite() {
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = String(raw ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const { session } = useAuth();
  const [state, setState] = useState<{ data: CoachInvitePreview | null; known: boolean } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { fetchCoachInvite(code).then(setState); }, [code]);

  const coach = state?.data?.display_name;
  const slug = state?.data?.slug;

  const onContinue = async () => {
    if (!session) {
      rememberNextPath(`/connect/${code}`); // back here after sign-up, to connect
      router.push({ pathname: '/auth', params: { signup: 'true' } });
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: e } = await connectToCoach(code);
    setBusy(false);
    if (e || !data) { setError(e?.message ?? "Couldn't connect. Try again."); return; }
    router.replace({ pathname: '/coaching/[coachId]', params: { coachId: data.coach_id } });
  };

  return (
    <InviteLanding
      path={`/connect/${code}`}
      loading={state === undefined}
      invalid={state && state.known && !state.data ? 'Ask your coach to send you a new invite from RallyHUB.' : null}
      title={`${coach ?? 'Your coach'} invited you to book lessons`}
      subtitle="See open times, request a lesson and get reminders. RallyHUB is free, and you pay your coach directly."
      bullets={[['time', 'Open lesson times'], ['notifications', 'Reminders before each lesson'], ['calendar', "Lessons next to your athlete's tournaments"]]}
      continueLabel={session ? `Connect with ${coach ?? 'my coach'}` : Platform.OS === 'web' ? 'Continue on the web' : 'Create my free account'}
      onContinue={onContinue}
      busy={busy}
      error={error}
    >
      {slug ? (
        <Pressable onPress={() => router.push({ pathname: '/book/[slug]', params: { slug } })} className="py-3 mt-1 items-center active:opacity-70" accessibilityRole="link">
          <Text className="text-sm font-semibold" style={{ color: '#7DBDD9' }}>See open times first</Text>
        </Pressable>
      ) : null}
    </InviteLanding>
  );
}
