import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { useAuth } from '@/providers/AuthProvider';
import AiConsentSheet from '@/components/AiConsentSheet';
import {
  cachedAiConsent, getAiConsent, setAiConsent, subscribeAiConsent,
  aiDeclinedThisSession, markAiDeclinedThisSession, type AiConsent, type AiConsentSource,
} from '@/lib/aiConsent';

/**
 * Ask before sending anything to Anthropic. Render `sheet` in the screen and
 * `await ensure()` right before an AI call: true = go ahead, false = use the
 * local parser / manual entry instead.
 *
 * After "Not now" the app doesn't ask again on automatic reads until the next
 * launch; pass { askIfDeclined: true } for an explicit "use AI" button.
 */
export function useAiConsent(source: AiConsentSource = 'first_use') {
  const { user } = useAuth();
  const userId = user?.id;
  const [consent, setConsent] = useState<AiConsent | undefined>(cachedAiConsent(userId));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    setConsent(cachedAiConsent(userId));
    const unsub = subscribeAiConsent(setConsent);
    if (userId && cachedAiConsent(userId) === undefined) getAiConsent(userId).catch(() => {});
    return unsub;
  }, [userId]);

  const ensure = useCallback(async (opts: { askIfDeclined?: boolean } = {}): Promise<boolean> => {
    if (!userId) return false;
    let value = cachedAiConsent(userId);
    if (value === undefined) value = await getAiConsent(userId).catch(() => null);
    if (value === true) return true;
    if (aiDeclinedThisSession() && !opts.askIfDeclined) return false;
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setAsking(true);
    });
  }, [userId]);

  const answer = async (allow: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    if (!userId) { setAsking(false); resolve?.(false); return; }
    if (!allow && cachedAiConsent(userId) === false) {
      // Already recorded as declined — don't log the same answer again.
      markAiDeclinedThisSession();
      setAsking(false);
      resolve?.(false);
      return;
    }
    setBusy(true);
    const { value, error } = await setAiConsent(userId, allow, source);
    setBusy(false);
    setAsking(false);
    if (error) {
      if (!allow) markAiDeclinedThisSession();
      const msg = "Couldn't save your choice. Please try again.";
      if (allow) { if (Platform.OS === 'web') window.alert(msg); else Alert.alert('Not saved', msg); }
    }
    resolve?.(value === true);
  };

  const sheet = (
    <AiConsentSheet visible={asking} busy={busy} onAllow={() => answer(true)} onNotNow={() => answer(false)} />
  );

  return { consent, ensure, sheet };
}
