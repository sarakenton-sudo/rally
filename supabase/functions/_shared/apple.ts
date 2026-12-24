// Sign in with Apple server calls (token exchange + revoke). No dependencies:
// the client secret is an ES256 JWT signed with WebCrypto.
// Env: APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (.p8 contents),
//      APPLE_CLIENT_ID (optional, defaults to the app's bundle id).
// Every helper returns null / false when the env isn't set, so callers no-op.

const CLIENT_ID = Deno.env.get('APPLE_CLIENT_ID') || 'com.rallyhub.app';

export function appleConfigured(): boolean {
  return !!(Deno.env.get('APPLE_TEAM_ID') && Deno.env.get('APPLE_KEY_ID') && Deno.env.get('APPLE_PRIVATE_KEY'));
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

async function clientSecret(): Promise<string | null> {
  if (!appleConfigured()) return null;
  const pem = (Deno.env.get('APPLE_PRIVATE_KEY') ?? '').replace(/\\n/g, '\n');
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: 'ES256', kid: Deno.env.get('APPLE_KEY_ID') })}.${b64urlJson({
    iss: Deno.env.get('APPLE_TEAM_ID'), iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: CLIENT_ID,
  })}`;
  // WebCrypto ECDSA returns raw r||s, which is the JWS ES256 format.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(input)));
  return `${input}.${b64url(sig)}`;
}

/** Exchange the authorization code from the native sheet for a refresh token. */
export async function exchangeAppleCode(code: string): Promise<{ refresh_token: string } | { error: string } | null> {
  const secret = await clientSecret();
  if (!secret) return null;
  const res = await fetch('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret, code, grant_type: 'authorization_code' }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.refresh_token) return { error: j.error ?? `apple token ${res.status}` };
  return { refresh_token: j.refresh_token as string };
}

/** Revoke a refresh token (account deletion). True when Apple accepted it. */
export async function revokeAppleToken(refreshToken: string): Promise<boolean> {
  const secret = await clientSecret();
  if (!secret) return false;
  const res = await fetch('https://appleid.apple.com/auth/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret, token: refreshToken, token_type_hint: 'refresh_token' }),
  });
  return res.ok;
}
