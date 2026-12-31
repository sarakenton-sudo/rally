import { useEffect, useState } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import InviteLanding from '@/components/InviteLanding';
import { useAuth } from '@/providers/AuthProvider';
import { useDataRefresh } from '@/providers/DataProvider';
import { fetchFamilyInvite, type FamilyInvitePreview } from '@/lib/invitePreview';

/** rally-hub.com/join/<code> — a co-parent's or athlete's invite. Works signed out. */
export default function FamilyInvite() {
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = String(raw ?? '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const { session, user, acceptInvite, refreshProfile, signOut } = useAuth();
  const { refresh } = useDataRefresh();
  const [state, setState] = useState<{ data: FamilyInvitePreview | null; known: boolean } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { fetchFamilyInvite(code).then(setState); }, [code]);

  const info = state?.data;
  const isAthlete = info?.invite_type === 'athlete';
  const from = info?.inviter_first_name;
  const names = info?.athlete_first_names;
  // Accepting an athlete invite turns the signed-in account into the athlete's
  // view-only login, so a parent testing the link must not accept it as themselves.
  // Unknown type (couldn't check): treat the same way.
  const needsOwnLogin = !!session && (isAthlete || !info);

  const signUpWithCode = () => router.push({ pathname: '/auth', params: { signup: 'true', invite: code } });
  const onContinue = async () => {
    if (!session) { signUpWithCode(); return; }
    setBusy(true);
    setError(null);
    if (needsOwnLogin) { await signOut(); setBusy(false); signUpWithCode(); return; }
    const { error: e } = await acceptInvite(code);
    if (!e) { await refreshProfile(); await refresh(); }
    setBusy(false);
    if (e) { setError(e); return; }
    router.replace('/(tabs)');
  };

  return (
    <InviteLanding
      path={`/join/${code}`}
      loading={state === undefined}
      invalid={state && state.known && !info ? 'It may have expired or already been used. Ask for a new invite from RallyHUB.' : null}
      title={isAthlete ? `${names ?? 'Hi'}, your season is on RallyHUB`
        : `${from ?? 'Your family'} invited you to ${names ? `follow and help with ${names}'s season` : 'join them on RallyHUB'}`}
      subtitle={isAthlete ? 'Get your own login to see your schedule, team code and streams. Free.'
        : 'The schedule, travel and team info in one place, shared with you. Free.'}
      bullets={isAthlete
        ? [['calendar', 'Your tournaments, games and lessons'], ['key', 'Your team code and logins'], ['videocam', 'Live stream links']]
        : [['calendar', 'Every tournament, game and lesson'], ['bed', 'Hotels, flights and cancellation deadlines'], ['key', 'Team codes and shared logins']]}
      continueLabel={needsOwnLogin ? 'Sign out and use a new login' : session ? 'Join the family' : Platform.OS === 'web' ? 'Continue on the web' : 'Create my account'}
      onContinue={onContinue}
      busy={busy}
      error={error}
    >
      {session ? (
        <Text className="text-xs mt-3 text-center" style={{ color: 'rgba(255,255,255,0.7)' }}>
          You're signed in as {user?.email}.{isAthlete ? ' This invite is for the athlete, who needs their own login.' : ''}
        </Text>
      ) : null}
      {needsOwnLogin ? (
        <Pressable onPress={() => router.replace('/(tabs)')} className="py-3 items-center active:opacity-70" accessibilityRole="button">
          <Text className="text-sm font-semibold" style={{ color: '#7DBDD9' }}>Stay signed in and go to RallyHUB</Text>
        </Pressable>
      ) : null}
    </InviteLanding>
  );
}
