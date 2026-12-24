import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/providers/AuthProvider';
import { useSeasonStore } from '@/stores/useSeasonStore';
import AiConsentSheet from '@/components/AiConsentSheet';
import { getAiConsent, setAiConsent } from '@/lib/aiConsent';

/**
 * One-time AI consent ask for parent / co-parent accounts that have never
 * answered (user_profiles.ai_consent IS NULL). Mounted in the parent tabs, so
 * it shows after sign-in. Coaches-only, fans and athletes are never asked here.
 */
export default function AiConsentPrompt() {
  const { user, userProfile } = useAuth();
  const hasAthletes = useSeasonStore((s) => s.athletes.length > 0);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const checkedFor = useRef<string | null>(null);

  const role = userProfile?.role as string | undefined;
  const isParent = !!userProfile && role !== 'athlete' && role !== 'fan'
    && (userProfile.account_type === 'parent' || hasAthletes);

  useEffect(() => {
    if (!user || !isParent || checkedFor.current === user.id) return;
    checkedFor.current = user.id;
    getAiConsent(user.id).then((v) => { if (v === null) setVisible(true); }).catch(() => {});
  }, [user?.id, isParent]);

  const answer = async (allow: boolean) => {
    if (!user) return;
    setBusy(true);
    await setAiConsent(user.id, allow, 'existing_user_prompt');
    setBusy(false);
    setVisible(false); // on a save error, we'll ask again next launch
  };

  if (!visible) return null;
  return <AiConsentSheet visible busy={busy} onAllow={() => answer(true)} onNotNow={() => answer(false)} />;
}
