const { test, expect } = require('@playwright/test');

test('hidden admin route returns 404 to an unauthenticated visitor', async ({ request }) => {
  const response = await request.get('/__control-privado/');
  expect(response.status()).toBe(404);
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
