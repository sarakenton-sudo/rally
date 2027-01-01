import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers';

// Signed-out checks: homepage, auth screen, public booking page, admin routes.

test('homepage loads with sign-up links (AD-03)', async ({ page, request }) => {
  const res = await page.goto('/');
  expect(res?.status()).toBe(200);
  await expect(page.locator('a[href="/auth?signup=true"]').first()).toBeVisible();
  await expect(page.locator('a[href="/coaches"]').first()).toBeAttached();
  for (const path of ['/privacy', '/terms', '/about.html']) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
});

test('coach landing page: pitch, pricing, FAQ, sign-up keeps the invite code', async ({ page }) => {
  const done = watchErrors(page);
  await page.goto('/coaches?i=TESTCODE');
  await expect(page.getByText('Run your private lessons from your phone').first()).toBeVisible();
  await expect(page.getByText(/Do my families need the app/i).first()).toBeVisible();
  const cta = page.getByRole('link', { name: /Set up my coach page/i }).first();
  await expect(cta).toHaveAttribute('href', /\/auth\?signup=true&role=coach&i=TESTCODE/);
  done();
});

test('early access is gone and redirects to sign-up (AD-03)', async ({ page }) => {
  await page.goto('/early-access');
  await expect(page).toHaveURL(/\/auth\?signup=true/);
});

test('coach sign-up link preselects Coach (A-08)', async ({ page }) => {
  const done = watchErrors(page);
  await page.goto('/auth?signup=true&role=coach');
  await expect(page.getByText('Create Account', { exact: true })).toBeVisible();
  await expect(page.getByText('Coach', { exact: true })).toBeVisible();
  await expect(page.getByText('Parent', { exact: true })).toBeVisible();
  done();
});

test('sign-up has a pre-checked marketing email box that can be unchecked', async ({ page }) => {
  await page.goto('/auth?signup=true');
  const box = page.getByRole('checkbox', { name: /Email me RallyHUB tips/ });
  await expect(box).toBeVisible();
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await page.getByText('Coach', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /Email me RallyHUB tips/ })).toBeVisible(); // coaches too
});

test('show password toggle (A-05)', async ({ page }) => {
  await page.goto('/auth');
  const pw = page.getByPlaceholder('••••••••');
  await pw.fill('secret123');
  await expect(pw).toHaveAttribute('type', 'password');
  await page.getByText('Show password').click();
  await expect(pw).not.toHaveAttribute('type', 'password'); // RN Web drops type when shown
  await page.getByText('Hide password').click();
  await expect(pw).toHaveAttribute('type', 'password');
});

test('invite code field accepts any case and spaces (CO-02)', async ({ page }) => {
  await page.goto('/auth?signup=true');
  const code = page.getByLabel('Invite code'); // open by default on sign-up
  await code.pressSequentially('AB12 cd34');
  await expect(code).toHaveValue('AB12cd34');
});

test('wrong password shows an error, not a crash (A-01)', async ({ page }) => {
  const done = watchErrors(page);
  await page.goto('/auth');
  await page.getByPlaceholder('you@example.com').fill('qa-nobody@rally-hub.com');
  await page.getByPlaceholder('••••••••').fill('definitely-wrong-1');
  await page.getByText('Sign In', { exact: true }).click();
  await expect(page.getByText(/invalid|incorrect|not found/i).first()).toBeVisible();
  await expect(page.getByText(/Supabase not configured/i)).toHaveCount(0);
  done();
});

test('signed-out app routes go to sign-in', async ({ page }) => {
  await page.goto('/hub');
  await expect(page).toHaveURL(/\/auth/);
});

test.describe('public booking page (B-01, B-05)', () => {
  const slug = process.env.QA_COACH_SLUG;

  test('published coach page loads signed out', async ({ page }) => {
    test.skip(!slug, 'Set QA_COACH_SLUG in .env.qa');
    const done = watchErrors(page);
    await page.goto(`/book/${slug}`);
    await expect(page.getByText('Booking page not found')).toHaveCount(0);
    await expect(page.getByText(/\$\d+/).first()).toBeVisible(); // lesson prices
    done();
  });

  test('embed mode renders', async ({ page }) => {
    test.skip(!slug, 'Set QA_COACH_SLUG in .env.qa');
    await page.goto(`/book/${slug}?embed=1&theme=dark&accent=3B82B0`);
    await expect(page.getByText('Booking page not found')).toHaveCount(0);
  });

  test('unknown page says not found', async ({ page }) => {
    await page.goto('/book/qa-no-such-coach-zz9');
    await expect(page.getByText('Booking page not found')).toBeVisible();
  });
});

test('admin deep links load, not 404 (AD-02)', async ({ request }) => {
  for (const path of ['/admin', '/admin/leads', '/admin/settings']) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
});

// ---- Invite pages. Made-up invites: lookups are answered here and every other
// backend call is blocked, so nothing is read from or written to the database. ----
const INVITES = {
  get_fan_invite: { guest_name: 'Linda', athlete_first_name: 'Ava', joined: false },
  get_family_invite: { invite_type: 'admin', inviter_first_name: 'Jordan', athlete_first_names: 'Ava & Mason' },
  get_coach_client_invite: { display_name: 'Coach Ben', slug: null },
};
async function mockInvites(page: import('@playwright/test').Page, answers: Record<string, unknown> = INVITES) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { sessionStorage.setItem('copied', t); } } });
  });
  await page.route(/\/(rest|auth|functions)\/v1\//, (route) => {
    const fn = route.request().url().match(/\/rpc\/(\w+)/)?.[1];
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return fn && fn in answers ? route.fulfill({ status: 200, headers, json: answers[fn] }) : route.abort();
  });
  await page.route(/rally-hub\.com\/get$/, (route) => route.fulfill({ contentType: 'text/html', body: 'app store' }));
}

for (const [name, path, heading] of [
  ['fan', '/fan/AB23CD45', "Linda, follow Ava's volleyball season"],
  ['co-parent', '/join/a1b2c3d4e5f6', "Jordan invited you to follow and help with Ava & Mason's season"],
  ['coach client', '/connect/AB23CD45', 'Coach Ben invited you to book lessons'],
] as const) {
  test(`${name} invite page: get the app copies the code first`, async ({ page }) => {
    await mockInvites(page);
    await page.goto(path);
    await expect(page.getByText(heading)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue on the web' })).toBeVisible();
    await page.getByRole('button', { name: 'Get the free app' }).click();
    await expect(page).toHaveURL(/rally-hub\.com\/get$/);
    await page.goto('/privacy'); // back on our site to read what was copied
    expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(path.split('/').pop());
  });
}

test('athlete invite page is worded for the athlete', async ({ page }) => {
  await mockInvites(page, { get_family_invite: { invite_type: 'athlete', inviter_first_name: 'Jordan', athlete_first_names: 'Ava' } });
  await page.goto('/join/a1b2c3d4e5f6');
  await expect(page.getByText('Ava, your season is on RallyHUB')).toBeVisible();
});

test('continue on the web: the code is filled in', async ({ page }) => {
  await mockInvites(page);
  await page.goto('/join/a1b2c3d4e5f6');
  await page.getByRole('button', { name: 'Continue on the web' }).click();
  await expect(page.getByLabel('Invite code')).toHaveValue('a1b2c3d4e5f6');
  await page.goto('/fan/AB23CD45');
  await page.getByRole('button', { name: 'Continue on the web' }).click();
  await expect(page.getByLabel('Invite code')).toHaveValue('AB23CD45');
});

test('coach invite: sign-up remembers to come back and connect', async ({ page }) => {
  await mockInvites(page);
  await page.goto('/connect/AB23CD45');
  await page.getByRole('button', { name: 'Continue on the web' }).click();
  await expect(page.getByText('I am a...')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('rally.nextAfterAuth'))).toContain('/connect/AB23CD45');
});

test('pasting a whole invite text into the code box finds the code', async ({ page }) => {
  await mockInvites(page);
  await page.goto('/auth?signup=true');
  await page.getByLabel('Invite code').fill('I added you to RallyHUB. Tap to join: https://rally-hub.com/join/a1b2c3d4e5f6');
  await expect(page.getByLabel('Invite code')).toHaveValue('a1b2c3d4e5f6');
  await expect(page.getByText(/Invite code added/)).toBeVisible();
});

test('used or expired invite says so; a failed lookup still lets people continue', async ({ page }) => {
  await mockInvites(page, { get_family_invite: null });
  await page.goto('/join/a1b2c3d4e5f6');
  await expect(page.getByText("This invite link isn't valid")).toBeVisible();
  await page.goto('/connect/AB23CD45'); // not answered above: the lookup fails
  await expect(page.getByText('Your coach invited you to book lessons')).toBeVisible({ timeout: 20_000 });
});

test('sign-up with a code: a bad one is refused, a co-parent code goes through', async ({ page }) => {
  await mockInvites(page, { get_fan_invite: null, get_coach_client_invite: null });
  let signUps = 0;
  await page.route(/\/auth\/v1\/signup/, (route) => { if (route.request().method() === 'POST') signUps++; return route.abort(); });
  await page.goto('/auth?signup=true');
  await page.getByPlaceholder('you@example.com').fill('made-up@example.com');
  await page.getByPlaceholder('••••••••').fill('made-up-password-1');
  await page.getByLabel('Invite code').fill('ZZ99ZZ99');
  await page.getByText('Create Account', { exact: true }).last().click();
  await expect(page.getByText(/confirm your age/)).toBeVisible(); // 18+ box comes first
  await page.getByRole('checkbox', { name: "I'm 18 or older.", exact: true }).click();
  await page.getByText('Create Account', { exact: true }).last().click();
  await expect(page.getByText(/isn't valid or was already used/)).toBeVisible();
  expect(signUps).toBe(0);
  await page.getByLabel('Invite code').fill('A1B2 C3D4 E5F6');
  await page.getByRole('checkbox', { name: /athlete 13 or older/ }).click(); // new wording must be ticked again
  await page.getByText('Create Account', { exact: true }).last().click();
  await expect.poll(() => signUps).toBeGreaterThan(0);
});

test('share page: another family can get the app or sign up, no code', async ({ page }) => {
  await mockInvites(page);
  await page.goto('/share');
  await expect(page.getByText('Your volleyball season, all in one place')).toBeVisible();
  await expect(page.getByText(/invite code/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue on the web' }).click();
  await expect(page.getByText('I am a...')).toBeVisible();
  await expect(page.getByLabel('Invite code')).toHaveValue('');
  await page.goto('/share');
  await page.getByRole('button', { name: 'Get the free app' }).click();
  await expect(page).toHaveURL(/rally-hub\.com\/get$/);
});

test('/get forwards to the app download', async ({ request }) => {
  const res = await request.get('/get', { maxRedirects: 0 });
  expect([302, 307]).toContain(res.status());
  expect(res.headers().location).toMatch(/testflight\.apple\.com|apps\.apple\.com/);
});
