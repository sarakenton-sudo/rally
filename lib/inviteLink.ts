import { SITE_URL } from '@/lib/config';

// One link per invite (the only link in the text). Each opens a page with
// "Get the free app" (copies the link first) or "Continue on the web".
//   /fan/CODE      family & friends who follow along (8 characters)
//   /join/CODE     co-parent or athlete (12 hex)
//   /connect/CODE  a coach's client family (the coach's client code)
export type InviteKind = 'fan' | 'family' | 'coach';

export const joinUrl = (code: string) => `${SITE_URL}/join/${code}`;
export const connectUrl = (code: string) => `${SITE_URL}/connect/${code}`;

const upper = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
const lower = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

/**
 * Finds the invite in whatever was pasted: the link, the bare code, or the
 * whole text (including texts sent before the links existed). A bare
 * 8-character code can be a fan or a coach code, so its kind is 'short'.
 */
export function parseInvite(input: string): { kind: InviteKind | 'short'; code: string } | null {
  const s = (input ?? '').trim();
  if (!s) return null;
  let m = s.match(/\/fan\/([A-Za-z0-9-]+)/i);
  if (m) return { kind: 'fan', code: upper(m[1]) };
  m = s.match(/\/join\/([0-9a-f]{12})\b/i) ?? s.match(/[?&]invite=([0-9a-f]{12})\b/i);
  if (m) return { kind: 'family', code: lower(m[1]) };
  m = s.match(/\/connect\/([A-Za-z0-9]+)/i);
  if (m) return { kind: 'coach', code: upper(m[1]) };
  // Older coach texts: "…invited you to book… enter ABCD1234" / "Enter code: ABCD1234"
  if (/invited you to book/i.test(s)) {
    m = s.match(/enter(?: code)?:?\s+([A-Z0-9]{6,12})\b/i);
    if (m) return { kind: 'coach', code: upper(m[1]) };
  }
  m = s.match(/\b([0-9a-f]{12})\b/i);
  if (m) return { kind: 'family', code: lower(m[1]) };
  // Bare codes, forgiving spaces and dashes ("ab23 cd45").
  if (s.length <= 20) {
    const bare = lower(s);
    if (/^[0-9a-f]{12}$/.test(bare)) return { kind: 'family', code: bare };
    if (bare.length === 8) return { kind: 'short', code: bare.toUpperCase() };
  }
  return null;
}

/** Longer than any code: the person pasted a link or the whole text. */
export const looksPasted = (t: string) => t.trim().length > 16;
