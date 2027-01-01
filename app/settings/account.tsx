import { useState, useEffect } from 'react';
import { View, Text, ScrollView, Pressable, Alert, Platform, TextInput } from 'react-native';
import { SafeAreaView } from '@/components/SafeAreaView';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/providers/AuthProvider';
import { useReadOnly } from '@/lib/useReadOnly';
import { useIconColors } from '@/lib/colors';
import { supabase } from '@/lib/supabase';
import { useSeasonStore } from '@/stores/useSeasonStore';
import type { AdminAthlete, AthleteInvite, Athlete } from '@/types/database';
import PhotoEditor from '@/components/PhotoEditor';
import { saveMyAvatar } from '@/lib/coach';
import * as AppleAuthentication from 'expo-apple-authentication';
import { getAppleCredential, storeAppleAuthorizationCode, isAppleRelayEmail } from '@/lib/apple';

export default function AccountScreen() {
  const ic = useIconColors();
  const { user, userProfile } = useAuth();
  const readOnly = useReadOnly();
  const { signOut } = useAuth();
  const adminConfig = useSeasonStore((s) => s.adminConfig);

  // Link Sign in with Apple to this login (iPhone), so Apple sign-in opens this
  // account instead of creating a second one. Needs "manual linking" on in Supabase Auth.
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleMsg, setAppleMsg] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => {});
  }, []);
  const appleLinked = !!user?.identities?.some((i) => i.provider === 'apple');
  const handleLinkApple = async () => {
    setAppleBusy(true);
    setAppleMsg(null);
    try {
      const cred = await getAppleCredential();
      if (!cred) { setAppleMsg("Apple didn't return a sign-in token. Try again."); return; }
      const { error } = await supabase.auth.linkIdentity({ provider: 'apple', token: cred.identityToken, nonce: cred.rawNonce });
      if (error) {
        setAppleMsg(/already|exists|linked/i.test(error.message)
          ? 'That Apple ID already has its own RallyHUB account. Sign in with Apple, delete that account (Settings > Account), then sign back in here and link again.'
          : error.message);
        return;
      }
      storeAppleAuthorizationCode(cred.authorizationCode);
      setAppleMsg('Linked. You can now sign in with Apple too.');
    } catch (e: any) {
      if (e?.code !== 'ERR_REQUEST_CANCELED') setAppleMsg(e?.message ?? 'Linking Apple failed');
    } finally {
      setAppleBusy(false);
    }
  };
  // Hide My Email parents: plans@ forwarding matches the sender, so they need
  // the address they actually send from in My Email Addresses.
  const isRelay = isAppleRelayEmail(user?.email);
  const needsTrustedEmail = isRelay && userProfile?.account_type !== 'coach' && (userProfile?.role as string) !== 'fan'
    && !(adminConfig?.trusted_sender_emails ?? []).some((e) => !isAppleRelayEmail(e));
  const adminAthletes = useSeasonStore((s) => s.adminAthletes);
  const athletes = useSeasonStore((s) => s.athletes);
  const [linkedAdmins, setLinkedAdmins] = useState<AdminAthlete[]>([]);
  const [invites, setInvites] = useState<AthleteInvite[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadSharing();
  }, []);

  const loadSharing = async () => {
    setLoading(true);

    // Load admin_athletes for athletes this user manages (to see other admins)
    const myAthleteIds = adminAthletes
      .filter((aa) => aa.admin_id === user?.id && aa.is_primary)
      .map((aa) => aa.athlete_id);

    if (myAthleteIds.length > 0) {
      // Get other admins linked to our athletes
      const { data: otherAdmins } = await supabase
        .from('admin_athletes')
        .select('*')
        .in('athlete_id', myAthleteIds)
        .neq('admin_id', user?.id ?? '');
      if (otherAdmins) setLinkedAdmins(otherAdmins as AdminAthlete[]);

      // Get pending invites we've sent
      const { data: pendingInvites } = await supabase
        .from('athlete_invites')
        .select('*')
        .eq('inviter_id', user?.id ?? '')
        .eq('status', 'pending');
      if (pendingInvites) setInvites(pendingInvites as AthleteInvite[]);
    }

    setLoading(false);
  };

  const [deleting, setDeleting] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const handleDeleteAccount = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    const { data, error } = await supabase.functions.invoke('delete-account', { body: {} });
    setDeleteBusy(false);
    if (error || !data?.deleted) {
      // functions.invoke puts the JSON error body on error.context for non-2xx.
      let msg = "We couldn't delete your account. Try again, or email hello@rally-hub.com.";
      try { const b = await (error as any)?.context?.json?.(); if (b?.error) msg = b.error; } catch {}
      setDeleteError(msg);
      return;
    }
    signOut();
  };

  const handleSignOut = () => {
    if (Platform.OS === 'web') {
      if (window.confirm('Are you sure you want to sign out?')) {
        signOut();
      }
    } else {
      Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: () => signOut() },
      ]);
    }
  };

  const handleRemoveAdmin = (aa: AdminAthlete) => {
    const athlete = athletes.find((a) => a.id === aa.athlete_id);
    Alert.alert('Remove Linked Admin', `They will lose access to ${athlete?.first_name ?? 'this athlete'}'s data.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await supabase.from('admin_athletes').delete().eq('id', aa.id);
          loadSharing();
        },
      },
    ]);
  };

  const handleRevokeInvite = async (invite: AthleteInvite) => {
    await (supabase.from('athlete_invites') as any).update({ status: 'revoked' }).eq('id', invite.id);
    loadSharing();
  };

  const isAdmin = userProfile?.role === 'admin';
  const isCoach = userProfile?.account_type === 'coach';
  const isFan = (userProfile?.role as string) === 'fan';
  const roleLabel = isCoach ? 'Coach' : isFan ? 'Fan' : (userProfile?.role ?? 'admin');
  // What deleting removes, in terms of this kind of account.
  const deleteCopy = isCoach
    ? "This permanently deletes your login, your coaching listing and booking page, your availability, session types, client list, and your lesson and payment history in RallyHUB. Families keep their own athlete records. This can't be undone."
    : isFan
      ? "This permanently deletes your login and stops you following the family. The family's schedule isn't affected. This can't be undone."
      : "This permanently deletes your login, your saved logins and notes, and any athletes that only you manage, with their teams and tournaments. Athletes shared with a co-parent stay with them, along with the family's travel and fans. Coaches keep the lesson records they need. This can't be undone.";
  const isPrimaryAdmin = adminAthletes.some((aa) => aa.admin_id === user?.id && aa.is_primary);

  return (
    <SafeAreaView className="flex-1 bg-warm-white dark:bg-bark" edges={['bottom']}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-parchment dark:border-bark-light">
        <Pressable onPress={() => router.back()} className="p-1">
          <Ionicons name="close" size={24} color={ic.muted} />
        </Pressable>
        <Text className="text-lg font-bold text-bark dark:text-cream">Account</Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView className="flex-1 px-4 pt-6" contentContainerStyle={{ paddingBottom: 40 }}>
        {/* Profile photo */}
        <View className="items-center mb-5">
          <PhotoEditor
            uri={userProfile?.avatar_url}
            name={userProfile?.display_name || user?.email || 'You'}
            colorKey={user?.id}
            onSaved={saveMyAvatar}
          />
        </View>

        {/* Email */}
        <View className="bg-cream dark:bg-bark-light rounded-xl p-4 border border-parchment dark:border-rally-900 mb-3">
          <Text className="text-xs text-stone uppercase tracking-wider mb-1">Email</Text>
          <Text className="text-base text-bark dark:text-cream font-semibold">
            {user?.email ?? '—'}
          </Text>
        </View>

        {/* Role badge */}
        <View className="bg-cream dark:bg-bark-light rounded-xl p-4 border border-parchment dark:border-rally-900 mb-3">
          <Text className="text-xs text-stone uppercase tracking-wider mb-1">Role</Text>
          <Text className="text-base text-bark dark:text-cream font-semibold capitalize">
            {roleLabel}
          </Text>
          {userProfile?.role === 'athlete' && (
            <Text className="text-xs text-stone mt-1">
              You have athlete access. View your schedule and team info.
            </Text>
          )}
        </View>

        {/* Hide My Email: add a real address so emails forwarded to plans@ are recognized */}
        {needsTrustedEmail && (
          <Pressable
            className="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 border border-amber-200 dark:border-amber-800 mb-3 flex-row items-center active:opacity-80"
            onPress={() => router.push('/settings/trusted-emails')}
            accessibilityLabel="Add the email you send from"
          >
            <Ionicons name="mail-outline" size={20} color="#B8924A" />
            <View className="ml-3 flex-1">
              <Text className="text-sm font-semibold text-bark dark:text-cream">Add the email you send from</Text>
              <Text className="text-xs text-stone mt-0.5">
                You signed in with Hide My Email. Add your real email address so plans you forward to plans@rally-hub.com reach your account.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={ic.subtle} />
          </Pressable>
        )}

        {/* Link Sign in with Apple (iPhone) */}
        {appleAvailable && !appleLinked && (
          <Pressable
            disabled={appleBusy}
            className="bg-warm-white dark:bg-bark-light rounded-xl p-4 border border-parchment dark:border-rally-900 mb-3 flex-row items-center active:opacity-80"
            onPress={handleLinkApple}
            accessibilityLabel="Link Sign in with Apple"
          >
            <Ionicons name="logo-apple" size={20} color={ic.muted} />
            <View className="ml-3 flex-1">
              <Text className="text-sm font-semibold text-bark dark:text-cream">{appleBusy ? 'Linking…' : 'Link Sign in with Apple'}</Text>
              <Text className="text-xs text-stone mt-0.5">Then Sign in with Apple opens this account.</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={ic.subtle} />
          </Pressable>
        )}
        {appleMsg ? <Text className="text-xs text-stone dark:text-parchment mb-3 px-1">{appleMsg}</Text> : null}

        {/* Change Password */}
        <Pressable
          className="bg-warm-white dark:bg-bark-light rounded-xl p-4 border border-parchment dark:border-rally-900 mb-3 flex-row items-center active:opacity-80"
          onPress={() => router.push('/settings/change-password')}
        >
          <Ionicons name="lock-closed-outline" size={20} color={ic.muted} />
          <Text className="text-sm font-semibold text-bark dark:text-cream ml-3 flex-1">Change Password</Text>
          <Ionicons name="chevron-forward" size={18} color={ic.subtle} />
        </Pressable>

        {/* Sharing Section (admin only) */}
        {isAdmin && isPrimaryAdmin && (
          <>
            <View className="mt-6 mb-3">
              <View className="flex-row items-center">
                <Ionicons name="people" size={16} color={ic.muted} />
                <Text className="text-sm font-semibold text-stone dark:text-parchment ml-1.5 uppercase tracking-wider">
                  Shared Access
                </Text>
              </View>
            </View>

            {/* Linked admins (co-parents who accepted invites) */}
            {linkedAdmins.map((aa) => (
              <View
                key={aa.id}
                className="bg-warm-white dark:bg-bark-light rounded-xl p-4 border border-parchment dark:border-rally-900 mb-2 flex-row items-center"
              >
                <Ionicons name="person-circle-outline" size={24} color="#6A9E8A" />
                <View className="ml-3 flex-1">
                  <Text className="text-sm font-semibold text-bark dark:text-cream">Linked Admin</Text>
                  <Text className="text-xs text-stone mt-0.5">Permission: {aa.permission}</Text>
                </View>
                <Pressable
                  onPress={() => handleRemoveAdmin(aa)}
                  className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-900/20 active:opacity-70"
                >
                  <Text className="text-xs font-semibold text-red-600">Remove</Text>
                </Pressable>
              </View>
            ))}

            {/* Pending invites */}
            {invites.map((invite) => (
              <View
                key={invite.id}
                className="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 border border-amber-200 dark:border-amber-800 mb-2"
              >
                <View className="flex-row items-center justify-between">
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-bark dark:text-cream">{invite.email}</Text>
                    <Text className="text-xs text-stone mt-0.5">
                      {invite.invite_type === 'athlete' ? 'Athlete invite' : 'Admin invite'} pending
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => handleRevokeInvite(invite)}
                    className="px-3 py-1.5 rounded-lg bg-red-50 active:opacity-70"
                  >
                    <Text className="text-xs font-semibold text-red-600">Revoke</Text>
                  </Pressable>
                </View>
              </View>
            ))}

            {/* Invite button */}
            {!readOnly && <Pressable
              className="bg-rally-600 rounded-xl py-3.5 items-center mt-1 active:opacity-80"
              onPress={() => router.push('/settings/invite-coparent')}
            >
              <Text className="text-sm font-semibold text-cream">Invite Admin or Athlete</Text>
            </Pressable>}
          </>
        )}

        {/* Non-primary admin info */}
        {isAdmin && !isPrimaryAdmin && adminAthletes.length > 0 && (
          <View className="bg-rally-50 dark:bg-rally-900/20 rounded-xl p-4 border border-rally-200 dark:border-rally-800 mt-6 mb-3">
            <Text className="text-xs text-stone uppercase tracking-wider mb-1">Linked to</Text>
            <Text className="text-sm text-bark dark:text-cream font-semibold">
              Shared athlete access
            </Text>
            <Text className="text-xs text-stone mt-1">
              You have {adminAthletes[0]?.permission ?? 'view'} access to this athlete's data.
            </Text>
          </View>
        )}

        {/* Sign Out */}
        <Pressable
          className="bg-red-50 dark:bg-red-900/20 rounded-xl py-3.5 items-center mt-8 active:opacity-80 border border-red-200 dark:border-red-800"
          onPress={handleSignOut}
        >
          <Text className="text-sm font-semibold text-red-600">Sign Out</Text>
        </Pressable>

        {/* Delete account (App Store 5.1.1(v)). Typed confirmation works on web and iOS. */}
        <View className="mt-10 mb-6">
          {!deleting ? (
            <Pressable onPress={() => { setDeleting(true); setDeleteError(null); }} className="items-center py-2" accessibilityLabel="Delete my account">
              <Text className="text-xs font-semibold text-stone underline">Delete my account</Text>
            </Pressable>
          ) : (
            <View className="rounded-xl p-4 border border-red-300 bg-red-50 dark:bg-red-900/20">
              <Text className="text-sm font-bold text-red-700">Delete your RallyHUB account?</Text>
              <Text className="text-xs text-red-700 mt-1 leading-4">
                {deleteCopy}
              </Text>
              <Text className="text-xs text-bark dark:text-cream mt-3 mb-1">Type DELETE to confirm</Text>
              <TextInput
                value={deleteText}
                onChangeText={setDeleteText}
                autoCapitalize="characters"
                autoCorrect={false}
                className="bg-white dark:bg-bark-light rounded-lg px-3 py-2 text-sm text-bark dark:text-cream border border-red-200"
                accessibilityLabel="Type DELETE to confirm"
              />
              {deleteError ? <Text className="text-xs text-red-700 mt-2">{deleteError}</Text> : null}
              <View className="flex-row mt-3">
                <Pressable
                  disabled={deleteText.trim().toUpperCase() !== 'DELETE' || deleteBusy}
                  onPress={handleDeleteAccount}
                  className={`rounded-lg px-4 py-2 mr-2 ${deleteText.trim().toUpperCase() === 'DELETE' ? 'bg-red-600' : 'bg-red-300'}`}
                >
                  <Text className="text-xs font-bold text-white">{deleteBusy ? 'Deleting…' : 'Delete account'}</Text>
                </Pressable>
                <Pressable onPress={() => { setDeleting(false); setDeleteText(''); }} className="rounded-lg px-4 py-2">
                  <Text className="text-xs font-semibold text-stone">Keep my account</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
