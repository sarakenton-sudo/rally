import { connectUrl, joinUrl } from '@/lib/inviteLink';
import { SITE_URL } from '@/lib/config';

/** Text for telling another family about RallyHUB. They start their own account, so there's no code. */
export const shareAppMessage = () =>
  `We use RallyHUB for our volleyball season: tournaments, hotels, team codes and stream links all in one place. It's free. Take a look:\n\n${SITE_URL}/share`;

/** Text for a co-parent or athlete invite. One link: its page has the app and the code. */
export function familyInviteMessage(kind: 'coparent' | 'athlete', who: string, code: string): string {
  const intro = kind === 'athlete'
    ? `You have your own RallyHUB login to see your schedule, team code and streams. Tap to set it up:`
    : `I added you to RallyHUB as a co-parent for ${who}: the schedule, travel and team info in one place. Tap to join:`;
  return `${intro}\n\n${joinUrl(code)}`;
}

/** Text a coach sends a family so they connect and book. */
export function coachClientInviteMessage(coachName: string, code: string): string {
  return `${coachName} invited you to book volleyball lessons on RallyHUB: open times, requests and reminders in one place. It's free. Tap to connect:\n\n${connectUrl(code)}`;
}
