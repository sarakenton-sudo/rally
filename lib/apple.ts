import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { supabase } from '@/lib/supabase';

// Sign in with Apple helpers shared by sign-in (AuthProvider) and
// "Link Sign in with Apple" (Settings → Account). iPhone only.

export interface AppleCredential {
  identityToken: string;
  rawNonce: string;
  authorizationCode: string | null;
  fullName: string;
}

/** Native Apple sheet. Returns null when Apple gave no token. Throws ERR_REQUEST_CANCELED when closed. */
export async function getAppleCredential(): Promise<AppleCredential | null> {
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  const cred = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    nonce: hashedNonce,
  });
  if (!cred.identityToken) return null;
  return {
    identityToken: cred.identityToken,
    rawNonce,
    authorizationCode: cred.authorizationCode ?? null,
    fullName: [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' '),
  };
}

/** Hand Apple's one-time code to the server so the account's Apple token can be
 *  revoked if it's ever deleted (apple-token function). Fire-and-forget. */
export function storeAppleAuthorizationCode(code: string | null) {
  if (!code) return;
  supabase.functions.invoke('apple-token', { body: { code } }).catch(() => {});
}

/** Hide My Email address (…@privaterelay.appleid.com). */
export const isAppleRelayEmail = (email?: string | null) => !!email && /@privaterelay\.appleid\.com$/i.test(email);
