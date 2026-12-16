import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function restoreAudioFixtures() {
  execFileSync('git', ['restore', 'apps/host/test/fixtures/audio'], { cwd: repoRoot });
  execFileSync('git', ['clean', '-fd', 'apps/host/test/fixtures/audio'], { cwd: repoRoot });
}

const music = path.resolve('apps/host/test/fixtures/audio');

async function finishWizard(page: Page) {
  if (await page.getByRole('button', { name: 'Music & Queue' }).isVisible().catch(() => false)) return;
  if (await page.getByRole('button', { name: 'Keep the existing admin and settings' }).isVisible().catch(() => false)) {
    await page.getByRole('button', { name: 'Keep the existing admin and settings' }).click();
  }
  if (!(await page.getByPlaceholder('Venue or party name').isVisible().catch(() => false))) return;
  await page.getByPlaceholder('Venue or party name').fill('V07 Bar');
  await page.getByPlaceholder('Admin password').fill('correct-horse');
  await page.getByPlaceholder('Password again').fill('correct-horse');
  await page.getByPlaceholder('Music folder (optional)').fill(music);
  await page.getByRole('radio', { name: 'Party' }).click();
  await page.getByRole('button', { name: 'Create admin' }).click();
  await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });
}

async function landOnAdmin(page: Page) {
  await page.goto('/');
  await finishWizard(page);
  await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });
}

async function raiseGuestLimit(request: import('@playwright/test').APIRequestContext) {
  const session = await request.get('/api/admin/local-session');
  if (!session.ok()) return;
  const adminToken = (await session.json()).adminToken as string;
  await request.patch('/api/admin/settings', {
    headers: { authorization: `Bearer ${adminToken}` },
    data: { perUserLimit: 10, applyLimitToEvent: true, allowDuplicates: true },
  });
  await request.post('/api/admin/queue/clear', { headers: { authorization: `Bearer ${adminToken}` } });
}

async function addASong(page: Page) {
  await expect(page.getByRole('button', { name: 'Add', exact: true }).first()).toBeVisible({ timeout: 20_000 });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await page.getByRole('button', { name: 'Added', exact: true }).first().isVisible().catch(() => false)) return;
    const add = page.getByRole('button', { name: 'Add', exact: true }).first();
    if (!(await add.isVisible().catch(() => false))) break;
    if (!(await add.isEnabled().catch(() => false))) break;
    await add.click();
    try {
      await expect(page.getByRole('button', { name: 'Added', exact: true }).first()).toBeVisible({ timeout: 2_000 });
      return;
    } catch {
      /* already queued — the next remaining Add button is now first() */
    }
  }
  await expect(page.getByRole('button', { name: 'Added', exact: true }).first()).toBeVisible();
}

test('fresh install lands on the admin player with logo, pause and invite', async ({ page }) => {
  await landOnAdmin(page);
  await expect(page.getByRole('img', { name: 'Hrvatko Jukebox' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible();
  await page.getByRole('button', { name: 'Search' }).click();
  await addASong(page);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await page.getByRole('button', { name: 'Invite guests' }).click();
  await expect(page.getByText('How to get in')).toBeVisible();
});

test('tray Open Admin one-time code signs in without a password', async ({ page, request, context }) => {
  await landOnAdmin(page);
  const minted = await request.get('/api/admin/local-open');
  expect(minted.ok()).toBeTruthy();
  const url = (await minted.json()).url as string;
  const fresh = await context.browser()!.newContext();
  const adminPage = await fresh.newPage();
  await adminPage.goto(url.replace(/^https?:\/\/[^/]+/, 'http://127.0.0.1:8791'));
  await expect(adminPage.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });
  await expect(adminPage.getByRole('img', { name: 'Hrvatko Jukebox' })).toBeVisible();
  await fresh.close();
});

test('PC welcome never shows the QR dead end; phone guest and admin work', async ({ page, request }) => {
  await page.goto('/');
  await finishWizard(page);
  await raiseGuestLimit(request);
  await expect(
    page.getByRole('button', { name: 'Music & Queue' }).or(page.getByPlaceholder('Admin password')),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Scan the QR code')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Hrvatko Jukebox' })).toBeVisible();

  await page.goto('/?as=guest');
  await expect(page.getByRole('img', { name: 'Hrvatko Jukebox' })).toBeVisible();
  if (await page.getByRole('button', { name: 'Log out' }).isVisible().catch(() => false)) {
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.goto('/?as=guest');
  }
  await page.getByRole('button', { name: 'I already have an account' }).click();
  await page.getByPlaceholder('Username').fill('Ivana');
  await page.getByPlaceholder('6-digit PIN').fill('246810');
  await page.getByRole('button', { name: 'Log in' }).click();
  if (await page.getByText('Guest login: wrong username or PIN').isVisible().catch(() => false)) {
    await page.getByRole('button', { name: "I'm new" }).click();
    await page.getByPlaceholder('Username').fill('Petra07');
    await page.getByPlaceholder('6-digit PIN').fill('246810');
    await page.getByPlaceholder('PIN again').fill('246810');
    await page.getByRole('button', { name: 'Sign up' }).click();
  }
  await addASong(page);

  await page.getByRole('button', { name: 'Log out' }).click();
  await page.goto('/?as=guest');
  await page.getByRole('button', { name: 'I already have an account' }).click();
  await page.getByPlaceholder('Username').fill('admin');
  await page.getByPlaceholder('6-digit PIN').fill('000000');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Guest login: wrong username or PIN')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Are you the admin? Sign in here' })).toBeVisible();
  await page.getByRole('button', { name: 'Are you the admin? Sign in here' }).click();
  await expect(
    page.getByRole('button', { name: 'Music & Queue' }).or(page.getByPlaceholder('Admin password')),
  ).toBeVisible({ timeout: 15_000 });
  if (await page.getByPlaceholder('Admin password').isVisible().catch(() => false)) {
    await page.getByPlaceholder('Admin username').fill('admin');
    await page.getByPlaceholder('Admin password').fill('correct-horse');
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('img', { name: 'Hrvatko Jukebox' })).toBeVisible();
});

test('390px guest help has no horizontal scroll', async ({ page }) => {
  await landOnAdmin(page);
  for (const width of [360, 390] as const) {
    const phone = await page.context().browser()!.newPage({ viewport: { width, height: 800 } });
    await phone.goto('http://127.0.0.1:8791/?as=guest');
    if (await phone.getByRole('button', { name: "I'm a guest" }).isVisible().catch(() => false)) {
      await phone.getByRole('button', { name: "I'm a guest" }).click();
    }
    if (await phone.getByRole('button', { name: 'I already have an account' }).isVisible().catch(() => false)) {
      await phone.getByRole('button', { name: 'I already have an account' }).click();
      await phone.getByPlaceholder('Username').fill('Ivana');
      await phone.getByPlaceholder('6-digit PIN').fill('246810');
      await phone.getByRole('button', { name: 'Log in' }).click();
    }
    await expect(phone.getByRole('button', { name: 'Help', exact: true })).toBeVisible({ timeout: 15_000 });
    await phone.getByRole('button', { name: 'Help', exact: true }).click();
    await expect(phone.getByText('How to get in')).toBeVisible();
    const box = await phone.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(box.scrollWidth, `${width}px help`).toBeLessThanOrEqual(box.innerWidth);
    await phone.close();
  }
});

test('theme switch, folder move/merge/delete, keep/start fresh and mode match hello', async ({ page, request }) => {
  await landOnAdmin(page);
  await expect(page.getByLabel('Look')).toBeVisible();
  await page.getByLabel('Look').selectOption('ocean');
  await expect.poll(async () => (await request.get('/api/hello')).json().then((body: { theme?: string }) => body.theme)).toBe(
    'ocean',
  );
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('ocean');

  await page.getByRole('radio', { name: 'Bar' }).click();
  await expect.poll(async () => (await request.get('/api/hello')).json().then((body: { partyMode?: string }) => body.partyMode)).toBe(
    'bar',
  );

  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Rescan' }).click();
  await expect(page.getByText(/Scan finished/)).toBeVisible({ timeout: 20_000 });

  const from = page.getByLabel('From folder');
  await expect.poll(async () => from.locator('option').count()).toBeGreaterThan(2);
  const folders = (await from.locator('option').allTextContents())
    .map((name) => name.trim())
    .filter((name) => name && name !== 'Choose a folder');
  expect(folders.length).toBeGreaterThanOrEqual(2);
  await from.selectOption({ label: folders[0] });
  await page.getByLabel('To folder').selectOption({ label: folders[1] });
  await expect(page.getByRole('button', { name: 'Merge folders' })).toBeEnabled();
  await page.getByRole('button', { name: 'Merge folders' }).click();

  const song = page.getByRole('checkbox', { name: /Cesarić/ });
  await expect(song).toBeVisible({ timeout: 15_000 });
  await song.check();
  await expect(page.getByRole('button', { name: 'Move to folder' })).toBeEnabled();
  const dest = page.getByLabel('Destination folder');
  const destOptions = await dest.locator('option').allTextContents();
  const destName = destOptions.map((name) => name.trim()).find((name) => name && name !== 'Root') ?? 'Root';
  await dest.selectOption({ label: destName });
  await page.getByRole('button', { name: 'Move to folder' }).click();

  const leftover = page.getByRole('checkbox', { name: /Plain song · Ivana/ }).first();
  await leftover.check();
  page.once('dialog', (dialog) => dialog.accept());
  await expect(page.getByRole('button', { name: 'Delete selected songs' })).toBeEnabled();
  await page.getByRole('button', { name: 'Delete selected songs' }).click();
  restoreAudioFixtures();

  const wiped = await request.post('/api/setup/wipe');
  expect(wiped.ok()).toBeTruthy();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keep the existing admin and settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start fresh (delete accounts, keep music files)' })).toBeVisible();
  await page.getByRole('button', { name: 'Start fresh (delete accounts, keep music files)' }).click();
  await expect(page.getByPlaceholder('Admin username')).toBeVisible();
});
