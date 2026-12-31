import { supabase } from '@/lib/supabase';

// Who an invite is from, for its page (00115). Works signed out.
export interface FamilyInvitePreview { invite_type: 'admin' | 'athlete'; inviter_first_name: string | null; athlete_first_names: string | null }
export interface CoachInvitePreview { display_name: string; slug: string | null }

/** data null + known true = no such invite. known false = couldn't check (offline, or 00115 not applied). */
async function preview<T>(fn: string, code: string): Promise<{ data: T | null; known: boolean }> {
  const { data, error } = await (supabase.rpc as any)(fn, { p_code: code });
  return { data: (data as T | null) ?? null, known: !error };
}
export const fetchFamilyInvite = (code: string) => preview<FamilyInvitePreview>('get_family_invite', code);
export const fetchCoachInvite = (code: string) => preview<CoachInvitePreview>('get_coach_client_invite', code);
