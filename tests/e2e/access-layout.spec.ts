import { expect, test } from '@playwright/test';

test('registration without membership remains usable on a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() =>
    localStorage.setItem(
      'congregacaoprega.ui-002.appearance',
      JSON.stringify({ themeMode: 'system', accent: 'blue' }),
    ),
  );
  let authenticated = false;
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: !authenticated
        ? { authenticated: false }
        : {
            authenticated: true,
            email: `${'a'.repeat(120)}@example.test`,
            emailVerified: true,
            csrfToken: 'test-csrf',
            memberships: [],
          },
    }),
  );
  await page.route('**/api/registration', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: null });
    expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
    expect(route.request().postDataJSON()).toEqual({
      displayName: 'Pessoa Exemplo',
    });
    return route.fulfill({
      json: { code: 'AB12CD34EF', canProvidePhone: false },
    });
  });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Acesse sua congregação' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  authenticated = true;
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const input = page.getByLabel('Nome completo');
  await expect(input).toBeVisible();
  expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await input.focus();
  expect(
    await input.evaluate((element) => getComputedStyle(element).outlineStyle),
  ).not.toBe('none');
  await input.fill('Pessoa Exemplo');
  await page.getByRole('button', { name: 'Gerar meu código' }).click();
  await expect(page.getByText('AB12CD34EF')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
