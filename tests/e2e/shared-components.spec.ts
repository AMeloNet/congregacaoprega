import { expect, test, type Locator } from '@playwright/test';

async function contrast(locator: Locator, background: Locator) {
  const colors = await Promise.all([
    locator.evaluate((element) => getComputedStyle(element).color),
    background.evaluate((element) => getComputedStyle(element).backgroundColor),
  ]);
  const luminance = (color: string) => {
    const channels = color
      .match(/\d+(?:\.\d+)?/g)!
      .slice(0, 3)
      .map(Number);
    const [red, green, blue] = channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [a, b] = colors.map(luminance);
  return (Math.max(a!, b!) + 0.05) / (Math.min(a!, b!) + 0.05);
}

test('shared controls remain readable and usable in each appearance on a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        email: 'admin@example.test',
        emailVerified: true,
        csrfToken: 'test',
        memberships: [
          {
            congregationId: 'test',
            congregationName: 'Congregação Exemplo',
            role: 'LOCAL_ADMIN',
          },
        ],
      },
    }),
  );
  await page.route('**/api/congregations/test/**', (route) =>
    route.fulfill({
      json: route.request().url().endsWith('/publisher-profile')
        ? { displayName: 'Exemplo' }
        : route.request().url().endsWith('/reservation-inbox')
          ? { invitations: [] }
          : route.request().url().endsWith('/schedule')
            ? {
                reservations: [],
                months: [{ month: '2026-10', state: 'open', canBook: true }],
                points: [],
                equipment: [],
              }
            : [],
    }),
  );
  await page.goto('/#inicio');
  const nav = page.getByRole('navigation', { name: 'Navegação inferior' });
  const active = nav.getByRole('link', { name: 'Início' });
  await page.getByRole('button', { name: 'Aparência', exact: true }).click();
  for (const theme of ['Tema claro', 'Tema escuro']) {
    await page.getByRole('button', { name: theme }).click();
    for (const color of ['Roxo', 'Laranja', 'Azul', 'Verde']) {
      const option = page.getByRole('button', { name: color, exact: true });
      await option.click();
      expect(
        await contrast(active, nav),
        `${theme}, ${color}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        await contrast(option, option),
        `${theme}, ${color} selecionado`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
  await page.getByRole('button', { name: 'Aparência', exact: true }).click();
  await page.goto('/#equipamentos');
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  const input = page.getByLabel('Nome da unidade');
  const textarea = page.getByLabel('Observação (opcional)');
  const back = page.getByRole('button', {
    name: 'Voltar à lista de equipamentos',
  });
  expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await contrast(back, back)).toBeGreaterThanOrEqual(4.5);
  await textarea.focus();
  expect(
    await textarea.evaluate(
      (element) => getComputedStyle(element).outlineStyle,
    ),
  ).not.toBe('none');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
