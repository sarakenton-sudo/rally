import { familyInviteMessage, coachClientInviteMessage, shareAppMessage } from '@/lib/inviteText';
import { parseInvite } from '@/lib/inviteLink';
import { fanInviteMessage } from '@/lib/fan';

describe('invite texts', () => {
  const texts = {
    coparent: familyInviteMessage('coparent', 'Ava & Mason', 'a1b2c3d4e5f6'),
    athlete: familyInviteMessage('athlete', 'Ava', 'a1b2c3d4e5f6'),
    coach: coachClientInviteMessage('Coach Ben', 'AB23CD45'),
    fan: fanInviteMessage('Linda', 'Ava', 'AB23CD45'),
  };
  it.each(Object.entries(texts))('%s: one link, at the end', (_k, m) => {
    expect(m.match(/https?:/g)).toHaveLength(1);
    expect(m).toMatch(/https:\/\/rally-hub\.com\/(join|connect|fan)\/[A-Za-z0-9]+$/);
  });
  it('pasting the whole text finds the invite', () => {
    expect(parseInvite(texts.coparent)).toEqual({ kind: 'family', code: 'a1b2c3d4e5f6' });
    expect(parseInvite(texts.athlete)).toEqual({ kind: 'family', code: 'a1b2c3d4e5f6' });
    expect(parseInvite(texts.coach)).toEqual({ kind: 'coach', code: 'AB23CD45' });
    expect(parseInvite(texts.fan)).toEqual({ kind: 'fan', code: 'AB23CD45' });
  });
});

it('sharing with another family: one link, no code', () => {
  expect(shareAppMessage().match(/https?:/g)).toHaveLength(1);
  expect(shareAppMessage().endsWith('https://rally-hub.com/share')).toBe(true);
  expect(parseInvite(shareAppMessage())).toBeNull();
});

describe('parseInvite', () => {
  it('reads texts sent before the links existed', () => {
    const app = 'https://testflight.apple.com/join/cfEYHwkd';
    expect(parseInvite(`I added you to RallyHUB as a co-parent for Ava: x.\n\n1. Get the app: ${app}\n2. Tap Create account, then "Have an invite code?" and enter:\n\na1b2c3d4e5f6\n\nOn a computer: https://rally-hub.com/auth?signup=true&invite=a1b2c3d4e5f6`))
      .toEqual({ kind: 'family', code: 'a1b2c3d4e5f6' });
    expect(parseInvite(`Follow Ava's season.\n\n1. Get the app: ${app}\n2. Sign up as a Fan and enter code AB23CD45\n\nOr tap https://rally-hub.com/fan/AB23CD45`))
      .toEqual({ kind: 'fan', code: 'AB23CD45' });
    expect(parseInvite(`Ben invited you to book volleyball lessons on RallyHUB.\n\n1. Get the free app: ${app}\n2. Sign up as a Parent\n3. Family tab → "Have a coach's link or code?" → enter AB23CD45`))
      .toEqual({ kind: 'coach', code: 'AB23CD45' });
    expect(parseInvite('Ben invited you to book lessons on RallyHUB! 🏐\n\n1) Sign up: https://rally-hub.com/auth?signup=true\n3) Enter code: AB23CD45'))
      .toEqual({ kind: 'coach', code: 'AB23CD45' });
  });
  it('reads bare codes, forgiving case, spaces and dashes', () => {
    expect(parseInvite('A1B2 C3D4 E5F6')).toEqual({ kind: 'family', code: 'a1b2c3d4e5f6' });
    expect(parseInvite('ab23-cd45')).toEqual({ kind: 'short', code: 'AB23CD45' });
  });
  it('ignores anything else, including the TestFlight link', () => {
    for (const t of ['', '  ', 'hello', 'See you at the gym on Saturday morning', 'https://testflight.apple.com/join/cfEYHwkd']) expect(parseInvite(t)).toBeNull();
  });
});
