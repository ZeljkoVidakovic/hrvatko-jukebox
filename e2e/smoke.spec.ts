import path from 'node:path';
import { expect, test } from '@playwright/test';

const music = path.resolve('apps/host/test/fixtures/audio');
const upload = path.resolve('apps/host/test/fixtures/audio/plain.m4a');
const shots = process.env.E2E_ARTIFACTS;

async function shot(page: import('@playwright/test').Page, name: string) {
  if (!shots) return;
  await page.screenshot({ path: path.join(shots, name), fullPage: true });
}

test('guest, waiter and admin can run a night from the local library', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await shot(page, 'login.png');
  await page.getByPlaceholder('Venue or party name').fill('Kod Mire');
  await page.getByPlaceholder('Admin password').fill('correct-horse');
  await page.getByPlaceholder('Music folder (optional)').fill(music);
  await page.getByRole('radio', { name: 'Bar' }).click();
  await page.getByRole('button', { name: 'Create admin' }).click();
  await expect(page.getByText('Open this address on a phone')).toBeVisible();
  await page.getByRole('button', { name: 'The phone can see it' }).click();
  await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });

  await page.goto('/?as=guest');
  await page.getByPlaceholder('Username').fill('Ivana');
  await page.getByPlaceholder('6-digit PIN').fill('246810');
  await page.getByPlaceholder('PIN again').fill('246810');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await expect(page.getByRole('heading', { name: /Waiting for the host/ })).toBeVisible({ timeout: 15_000 });
  const staff = await page.context().newPage();
  await staff.goto('/staff');
  const ownerBtn = staff.getByRole('button', { name: 'Owner' });
  const approvalsBtn = staff.getByRole('button', { name: 'Approvals', exact: true });
  await Promise.race([ownerBtn.waitFor({ state: 'visible' }), approvalsBtn.waitFor({ state: 'visible' })]);
  if (await ownerBtn.isVisible()) {
    await ownerBtn.click();
    await staff.getByPlaceholder('PIN or password').fill('correct-horse');
    await staff.getByRole('button', { name: 'Sign in' }).click();
  }
  await approvalsBtn.click();
  await expect(staff.getByText('Ivana')).toBeVisible();
  await staff.getByRole('button', { name: 'Approve', exact: true }).click();
  await staff.close();
  await expect(page.getByRole('button', { name: 'Add' }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByPlaceholder('Search title, artist, album').fill('zzzz-no-such-track');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByPlaceholder('Search title, artist, album').fill('');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Add' }).first().click();
  await expect(page.getByText('Added').first()).toBeVisible();
  await shot(page, 'guest-home.png');

  for (const tab of ['Menu', 'Table', 'Tokens', 'Folders', 'Upload', 'Help', 'Library']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.locator('input[type=file]').setInputFiles(upload);
  await expect(page.getByText('Uploaded')).toBeVisible({ timeout: 20_000 });

  await page.goto('/staff');
  const owner = page.getByRole('button', { name: 'Owner' });
  const staffHome = page.getByRole('heading', { name: 'Staff' });
  await expect(owner.or(staffHome)).toBeVisible();
  if (await owner.isVisible()) {
    await owner.click();
    await page.getByPlaceholder('PIN or password').fill('correct-horse');
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(staffHome).toBeVisible();
  for (const section of ['Approvals', 'Members', 'Events', 'Tokens', 'Menu', 'Orders', 'Floor', 'Inbox', 'Sponsors', 'TVs', 'Reports', 'Settings']) {
    await page.getByRole('button', { name: section, exact: true }).click();
  }

  await page.getByRole('button', { name: 'Events' }).click();
  await page.getByPlaceholder('Name').fill('Tonight');
  await page.getByLabel('What this event includes').selectOption('jukebox');
  await page.getByRole('button', { name: 'Start event' }).click();
  await expect(page.getByText('Start event').last()).toBeVisible();

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByPlaceholder('Name').first().fill('Water');
  await page.getByLabel('Price in cents').fill('250');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Water')).toBeVisible();

  await page.getByRole('button', { name: 'Floor' }).click();
  await page.getByRole('button', { name: 'Round table' }).click();
  await page.getByLabel('Table name').fill('Bar 1');
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByText('Save plan').last()).toBeVisible();
  await shot(page, 'floor-plan.png');
  await expect(page.getByText('Bar 1')).toBeVisible();
  await shot(page, 'staff-floor.png');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Hide explicit titles').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Save').last()).toBeVisible();
  await shot(page, 'admin-settings.png');

  await page.goto('/');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Bar 1 · Open a table' }).click();
  await expect(page.getByRole('button', { name: 'Bar 1 · Open a table' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: '+', exact: true }).click();
  await page.getByRole('button', { name: 'Send order' }).click();
  await expect(page.getByText('Order sent')).toBeVisible();

  await page.goto('/staff');
  await page.getByRole('button', { name: 'Orders' }).click();
  await page.getByRole('button', { name: 'Served' }).click();
  await expect(page.getByText('served')).toBeVisible();

  await page.goto('/tv');
  await expect(page.getByText('Tonight')).toBeVisible();
  await shot(page, 'tv.png');
  for (const screen of ['queue', 'menu', 'sponsors', 'mixed']) {
    await page.goto(`/tv?screen=${screen}`);
    await expect(page.getByText('Tonight')).toBeVisible();
  }

  for (const width of [360, 390] as const) {
    const phone = await page.context().browser()!.newPage({ viewport: { width, height: 800 } });
    await phone.goto('http://127.0.0.1:8791/?as=guest');
    await phone.getByRole('button', { name: 'I already have an account' }).click();
    if (width === 390) {
      await expect(phone.getByRole('button', { name: 'Log in' })).toBeVisible();
      await shot(phone, 'login.png');
    }
    await phone.getByPlaceholder('Username').fill('Ivana');
    await phone.getByPlaceholder('6-digit PIN').fill('246810');
    await phone.getByRole('button', { name: 'Log in' }).click();
    await expect(phone.getByRole('button', { name: 'Library', exact: true })).toBeVisible();
    for (const tab of ['Library', 'Menu', 'Table', 'Tokens', 'Folders', 'Upload', 'Help']) {
      await phone.getByRole('button', { name: tab, exact: true }).click();
      const box = await phone.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(box.scrollWidth, `${width}px ${tab}`).toBeLessThanOrEqual(box.innerWidth);
    }
    await phone.close();
  }

  expect(errors).toEqual([]);
});
