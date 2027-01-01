import { test, expect, type Page, type Browser } from '@playwright/test';
import fs from 'fs';
import { ready, watchErrors } from './helpers';

// View-only co-parent, fan, and athlete screens. The accounts and "QA test"
// data come from: node scripts/qa/roles.mjs setup (and cleanup after).
const roles = (() => { try { return JSON.parse(fs.readFileSync('e2e/.auth/roles.json', 'utf8')); } catch { return null; } })();
test.beforeEach(() => test.skip(!roles, 'Run: node scripts/qa/roles.mjs setup'));

async function signInAs(page: Page, who: 'viewer' | 'fan') {
  await page.goto('/auth');
  await page.getByPlaceholder('you@example.com').fill(roles.users[who].email);
  await page.getByPlaceholder('••••••••').fill(roles.users[who].password);
  await page.getByText('Sign In', { exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/, { timeout: 25_000 });
}
const seen = (page: Page, t: string | RegExp) => page.getByText(t).locator('visible=true').first();
const athletePage = async (browser: Browser) => (await browser.newContext({ storageState: 'e2e/.auth/athlete.json' })).newPage();

test('fan lands on the season, never family setup (F-01, F-02)', async ({ page }) => {
  const done = watchErrors(page);
  await signInAs(page, 'fan');
  await expect(page).toHaveURL(/fan-home/);
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  await expect(seen(page, /QA Lakeway/)).toBeVisible();
  await expect(page.getByText(/QA test Hotel|QATEST/)).toHaveCount(0);
  await expect(page.getByLabel('Add all to calendar')).toBeVisible();
  done();
});

test('fan opens a tournament and a game (F-03, F-04)', async ({ page }) => {
  await signInAs(page, 'fan');
  await page.getByLabel('QA test Classic, details').click();
  await expect(page).toHaveURL(/fan-event/);
  await expect(page.getByLabel('Add to my calendar').locator('visible=true').first()).toBeVisible();
  await page.goto('/fan-home');
  await page.getByLabel(/QA Lakeway.*details/).click();
  await expect(seen(page, 'Westlake HS')).toBeVisible();
  await expect(page.getByLabel('Directions').or(page.getByText('Directions')).locator('visible=true').first()).toBeVisible();
});

test("fan can't open the family's screens (F-08)", async ({ page }) => {
  await signInAs(page, 'fan');
  for (const p of ['/travel', '/family', '/season', '/hub', '/today', '/onboarding', `/tournament/${roles.ids.tournament}`]) {
    await page.goto(p);
    await page.waitForTimeout(2500);
    await expect(page.getByText(/QA test Hotel|QATEST|Family logins|Save a login/).locator('visible=true'), p).toHaveCount(0);
  }
});

test('fan settings: sign out and delete account are there (F-09, F-10)', async ({ page }) => {
  await signInAs(page, 'fan');
  await page.goto('/fan-settings');
  await expect(seen(page, 'Sign Out')).toBeVisible();
  await expect(seen(page, 'Delete my account')).toBeVisible();
});

test('view-only co-parent sees the family, no setup (CO-05)', async ({ page }) => {
  const done = watchErrors(page);
  await signInAs(page, 'viewer');
  await expect(page).not.toHaveURL(/onboarding/);
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  await page.goto('/travel');
  await expect(seen(page, 'QA test Hotel')).toBeVisible();
  done();
});

test("view-only co-parent isn't offered buttons that can't work (CO-06)", async ({ page }) => {
  await signInAs(page, 'viewer');
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  await expect.soft(page.getByLabel('Add', { exact: true }).locator('visible=true'), 'the + button').toHaveCount(0);
  await page.goto(`/tournament/${roles.ids.tournament}`);
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  for (const t of ['Edit', 'Add Hotel', 'Add Flight']) await expect.soft(page.getByText(t, { exact: true }).locator('visible=true'), t).toHaveCount(0);
  for (const [path, text] of [[`/booking/hotel-detail?id=${roles.ids.hotel}`, 'QA test Hotel'], [`/booking/flight-detail?id=${roles.ids.flight}`, /QATEST/]] as const) {
    await page.goto(path);
    await expect(seen(page, text)).toBeVisible();
    for (const t of ['Edit Booking', 'Delete']) await expect.soft(page.getByText(t, { exact: true }).locator('visible=true'), `${path} ${t}`).toHaveCount(0);
  }
  await page.goto(`/game/${roles.ids.game}`);
  await expect(seen(page, /QA Lakeway/)).toBeVisible();
  await expect.soft(page.getByLabel('Delete game').locator('visible=true'), 'Delete game').toHaveCount(0);
});

test('athlete: own schedule, no + button or edit controls (AT-04)', async ({ browser }) => {
  test.skip(!ready('athlete'), 'Set QA_ATHLETE_EMAIL');
  const page = await athletePage(browser);
  const done = watchErrors(page);
  await page.goto('/(tabs)');
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  await expect(page.getByLabel('Add', { exact: true }).locator('visible=true')).toHaveCount(0);
  await page.goto(`/tournament/${roles.ids.tournament}`);
  await expect(seen(page, 'QA test Classic')).toBeVisible();
  for (const t of ['Edit', 'Add Hotel', 'Add Flight']) await expect.soft(page.getByText(t, { exact: true }).locator('visible=true'), t).toHaveCount(0);
  done();
});

test("athlete can't invite or manage the family (AT-05)", async ({ browser }) => {
  test.skip(!ready('athlete'), 'Set QA_ATHLETE_EMAIL');
  const page = await athletePage(browser);
  await page.goto('/settings/account');
  await expect(seen(page, 'Sign Out')).toBeVisible();
  await expect(page.getByText('Invite Admin or Athlete').locator('visible=true')).toHaveCount(0);
});
