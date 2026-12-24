const { test, expect } = require('@playwright/test');

test('hidden admin route returns 404 to an unauthenticated visitor', async ({ request }) => {
  const response = await request.get('/__control-privado/');
  expect(response.status()).toBe(404);
});

test('public legal pages remain reachable and mobile has no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/privacidad');
  await expect(page.locator('h1')).toHaveText('Política de privacidad');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
