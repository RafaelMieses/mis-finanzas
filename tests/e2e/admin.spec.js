const { test, expect } = require('@playwright/test');

test('hidden admin route returns 404 to an unauthenticated visitor', async ({ request }) => {
  const response = await request.get('/__control-privado/');
  expect(response.status()).toBe(404);
});

test('login shows FinanRD beside the previous logo and compact legal links on registration', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.auth-brand')).toContainText('FinanRD');
  await expect(page.locator('.auth-brand img')).toHaveAttribute('src', /Neon%20Green%20Wallet/);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  const consent = page.locator('#privacy-consent-label');
  await expect(consent).toBeVisible();
  await expect(consent.getByRole('link', { name: 'Política de privacidad' })).toBeVisible();
  await expect(consent.getByRole('link', { name: 'Términos de uso' })).toBeVisible();
  const fontSize = await consent.locator('span').evaluate((element) => getComputedStyle(element).fontSize);
  expect(Number.parseFloat(fontSize)).toBeLessThan(14);
});

for (const viewport of [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  test(`public legal page has no horizontal overflow at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/privacidad');
    await expect(page.locator('h1')).toHaveText('Política de privacidad');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
