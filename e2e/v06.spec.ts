import path from 'node:path';
import { expect, test } from '@playwright/test';

const music = path.resolve('apps/host/test/fixtures/audio');

test('approval, banned name, TV ticker and a valid loadfile', async ({ page, request, context }) => {
  await page.goto('/');
  if (await page.getByPlaceholder('Venue or party name').isVisible().catch(() => false)) {
    await page.getByPlaceholder('Venue or party name').fill('Radio Bar');
    await page.getByPlaceholder('Admin password').fill('correct-horse');
    await page.getByPlaceholder('Password again').fill('correct-horse');
    await page.getByPlaceholder('Music folder (optional)').fill(music);
    await page.getByRole('radio', { name: 'Bar' }).click();
    await page.getByRole('button', { name: 'Create admin' }).click();
    await expect(page.getByRole('button', { name: 'Music & Queue' })).toBeVisible({ timeout: 15_000 });
  } else if (await page.getByRole('button', { name: 'I already have an account' }).isVisible().catch(() => false)) {
    /* join form */
  } else if (await page.getByRole('button', { name: 'Log out' }).isVisible().catch(() => false)) {
    await page.getByRole('button', { name: 'Log out' }).click();
  } else {
    await expect(
      page.getByRole('button', { name: 'Music & Queue' }).or(page.getByPlaceholder('Admin password')),
    ).toBeVisible({ timeout: 15_000 });
  }
  await page.goto('/?as=guest');

  await page.getByPlaceholder('Username').fill('jebi123');
  await page.getByPlaceholder('6-digit PIN').fill('135790');
  await page.getByPlaceholder('PIN again').fill('135790');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await expect(page.getByText(/isn.t allowed|nije dopušteno/i)).toBeVisible();

  await page.getByPlaceholder('Username').fill('Marko');
  await page.getByPlaceholder('6-digit PIN').fill('135790');
  await page.getByPlaceholder('PIN again').fill('135790');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await expect(page.getByRole('heading', { name: /Waiting for the host/ })).toBeVisible();

  const staff = await context.newPage();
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
  await expect(staff.getByText('Marko')).toBeVisible();
  await staff.getByRole('listitem').filter({ hasText: 'Marko' }).getByRole('button', { name: 'Approve', exact: true }).click();

  await expect(page.getByRole('button', { name: 'Add', exact: true }).last()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(page.getByText('Added').first()).toBeVisible({ timeout: 15_000 });

  await page.goto('/host');
  if (await page.getByPlaceholder('Admin password').isVisible().catch(() => false)) {
    await page.getByPlaceholder('Admin username').fill('admin');
    await page.getByPlaceholder('Admin password').fill('correct-horse');
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: '+10s' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  const login = await request.post('/api/admin/login', { data: { password: 'correct-horse' } });
  const adminToken = (await login.json()).adminToken as string;
  const player = await request.get('/api/admin/player', { headers: { authorization: `Bearer ${adminToken}` } });
  const body = await player.json();
  expect(body.lastLoadfile[0]).toBe('loadfile');
  expect(body.lastLoadfile[2]).toBe('replace');
  expect(body.lastLoadfile[3]).toBe(-1);

  await staff.goto('/tv?screen=names');
  await expect(staff.locator('.tv-ticker')).toContainText('Marko');
});
