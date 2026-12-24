// Who is calling an edge function? Shared checks for functions that run with
// the service-role key and must not act for anyone who merely holds the anon key.
import type { SupabaseClient, User } from 'https://esm.sh/@supabase/supabase-js@2';

const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

export function bearerToken(req: Request): string {
  const h = req.headers.get('authorization') ?? req.headers.get('Authorization') ?? '';
  return h.replace(/^Bearer\s+/i, '').trim();
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when another edge function called us with the service-role key. */
export function isServiceRoleCall(req: Request): boolean {
  return safeEqual(bearerToken(req), SERVICE_ROLE_KEY);
}

/** The signed-in user behind the request's JWT, or null. */
export async function getCaller(db: SupabaseClient, req: Request): Promise<User | null> {
  const token = bearerToken(req);
  if (!token || safeEqual(token, SERVICE_ROLE_KEY)) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

/** True when the user is a RallyHUB operator (row in admin_users, matched by email). */
export async function isOperator(db: SupabaseClient, user: User | null): Promise<boolean> {
  if (!user?.email) return false;
  const { data } = await db.from('admin_users').select('id').eq('email', user.email).maybeSingle();
  return !!data;
}
