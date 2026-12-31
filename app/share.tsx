import { Platform } from 'react-native';
import { router } from 'expo-router';
import InviteLanding from '@/components/InviteLanding';
import { useAuth } from '@/providers/AuthProvider';

/** rally-hub.com/share — a family tells another family about RallyHUB. No code: they start their own account. */
export default function ShareRallyHub() {
  const { session } = useAuth();
  return (
    <InviteLanding
      path="/share"
      hasCode={false}
      loading={false}
      title="Your volleyball season, all in one place"
      subtitle="Another volleyball family thinks you'd like RallyHUB. Set it up for your own athletes. Free."
      bullets={[
        ['calendar', 'Every tournament, game and lesson'],
        ['bed', 'Hotels, flights and cancellation deadlines'],
        ['key', 'Team codes and live stream links'],
        ['people', 'Share it with a co-parent, your athletes and grandparents'],
      ]}
      continueLabel={session ? 'Go to RallyHUB' : Platform.OS === 'web' ? 'Continue on the web' : 'Create my free account'}
      onContinue={() => { if (session) router.replace('/(tabs)'); else router.push({ pathname: '/auth', params: { signup: 'true' } }); }}
    />
  );
}
