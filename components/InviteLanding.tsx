import { useEffect, useState, type ReactNode } from 'react';
import { View, Text, Pressable, Linking, Platform, ActivityIndicator, ScrollView } from 'react-native';
import { SafeAreaView } from '@/components/SafeAreaView';
import { Ionicons } from '@expo/vector-icons';
import { SITE_URL } from '@/lib/config';
import { APP_STORE_URL } from '@/lib/fan';

/**
 * The page every invite link opens (/fan, /join, /connect, and /share). On the web: get the
 * app (the invite code is copied first, ready to paste at sign-up) or continue
 * in the browser. In the app: just continue.
 */
export default function InviteLanding({ path, hasCode = true, loading, invalid, title, subtitle, bullets, continueLabel, onContinue, busy, error, children }: {
  /** e.g. /join/a1b2c3d4e5f6 */
  path: string;
  /** false: nothing to copy (the general /share page). */
  hasCode?: boolean;
  loading: boolean;
  /** Message when the link can't be used. */
  invalid?: string | null;
  title: string;
  subtitle: string;
  bullets: [icon: string, label: string][];
  continueLabel: string;
  onContinue: () => void;
  busy?: boolean;
  error?: string | null;
  children?: ReactNode;
}) {
  const web = Platform.OS === 'web';
  // Just the code, not the link: every version of the app accepts it when pasted.
  const code = path.split('/').pop() ?? '';
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  // Set after mount: these pages are pre-rendered, where there's no browser to ask.
  const [device, setDevice] = useState<'iphone' | 'android' | 'other'>('other');
  useEffect(() => {
    if (!web) return;
    const ua = navigator.userAgent;
    setDevice(/iPhone|iPod/.test(ua) ? 'iphone' : /Android/.test(ua) ? 'android' : 'other');
  }, [web]);

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(code); setCopied('yes'); }
    catch { setCopied('failed'); }
  };
  const getApp = async () => {
    if (hasCode) await copyCode(); // must finish before leaving the page
    window.location.assign(APP_STORE_URL);
  };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: '#1E3A5F' }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 32, maxWidth: 520, width: '100%', alignSelf: 'center' }}>
        {loading ? <ActivityIndicator color="#7DBDD9" /> : invalid ? (
          <>
            <Text className="text-2xl font-extrabold text-white">This invite link isn't valid</Text>
            <Text className="text-sm mt-2" style={{ color: 'rgba(255,255,255,0.7)' }}>{invalid}</Text>
          </>
        ) : (
          <>
            <Text className="text-xs font-bold uppercase tracking-widest" style={{ color: '#7DBDD9' }}>You're invited</Text>
            <Text className="text-3xl font-extrabold text-white mt-2">{title}</Text>
            <Text className="text-base mt-3 leading-6" style={{ color: 'rgba(255,255,255,0.8)' }}>{subtitle}</Text>
            {bullets.map(([icon, label]) => (
              <View key={label} className="flex-row items-center mt-3">
                <Ionicons name={icon as any} size={18} color="#7DBDD9" />
                <Text className="text-sm text-white ml-3 flex-1">{label}</Text>
              </View>
            ))}

            <View className="mt-8">
              {web && device !== 'android' && (
                <>
                  <Pressable onPress={getApp} className="rounded-xl py-3.5 items-center active:opacity-80" style={{ backgroundColor: '#FEFEFE' }} accessibilityRole="button" accessibilityLabel="Get the free app">
                    <Text className="text-base font-bold" style={{ color: '#1E3A5F' }}>Get the free iPhone app</Text>
                  </Pressable>
                  {hasCode ? (
                  <Text className="text-xs mt-2 mb-3 text-center" style={{ color: 'rgba(255,255,255,0.7)' }}>
                    {copied === 'yes' ? 'Code copied. Paste it in the app when you sign up.'
                      : copied === 'failed' ? "Couldn't copy your code. Enter it in the app when you sign up:"
                      : 'This also copies your invite code. Paste it in the app when you sign up.'}
                    {'\n'}<Text selectable style={{ fontWeight: '700', color: '#FEFEFE', letterSpacing: 1 }}>{code}</Text>
                  </Text>
                  ) : <View className="h-3" />}
                </>
              )}
              <Pressable onPress={onContinue} disabled={busy} className="rounded-xl py-3.5 items-center active:opacity-80" style={{ backgroundColor: '#3B82B0' }} accessibilityRole="button" accessibilityLabel={continueLabel}>
                <Text className="text-base font-bold text-white">{busy ? 'One moment…' : continueLabel}</Text>
              </Pressable>
            </View>
            {error ? <Text className="text-sm mt-3" style={{ color: '#fca5a5' }}>{error}</Text> : null}
            {children}
            {web && device === 'iphone' && (
              <Pressable onPress={() => { window.location.href = `rally:/${path}`; }} className="py-3 mt-2 items-center active:opacity-70" accessibilityRole="link">
                <Text className="text-sm font-semibold" style={{ color: '#7DBDD9' }}>{hasCode ? 'Already have the app? Open this invite in it' : 'Already have the app? Open it'}</Text>
              </Pressable>
            )}
            <Text className="text-xs mt-5 text-center" style={{ color: 'rgba(255,255,255,0.55)' }}>
              <Text onPress={() => Linking.openURL(`${SITE_URL}/terms`)} style={{ textDecorationLine: 'underline' }}>Terms of Use</Text>
              {'  ·  '}
              <Text onPress={() => Linking.openURL(`${SITE_URL}/privacy`)} style={{ textDecorationLine: 'underline' }}>Privacy Policy</Text>
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
