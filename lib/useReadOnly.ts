import { useAuth } from '@/providers/AuthProvider';
import { useSeasonStore } from '@/stores/useSeasonStore';

/**
 * Can this login only look? True for athletes and for co-parents invited as
 * "view only". The database refuses their changes either way; this hides
 * buttons that couldn't work.
 */
export function useReadOnly(): boolean {
  const { user, userProfile } = useAuth();
  const links = useSeasonStore((s) => s.adminAthletes);
  if (userProfile?.role === 'athlete') return true;
  const mine = links.filter((l) => l.admin_id === user?.id);
  return mine.length > 0 && mine.every((l) => l.permission === 'view');
}
