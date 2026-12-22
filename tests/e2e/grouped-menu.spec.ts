import { expect, test } from '@playwright/test';

test('groups authorized functions in a keyboard accessible drawer and resets them when the active congregation changes', async ({
  page,
}, testInfo) => {
  let active = 'admin-congregation';
  const requests: string[] = [];
  const memberships = [
    {
      congregationId: 'admin-congregation',
      congregationName: 'Congregação de Teste A',
      role: 'LOCAL_ADMIN',
    },
    {
      congregationId: 'publisher-congregation',
      congregationName: 'Congregação de Teste B',
      role: 'PUBLISHER',
    },
  ];
  await page.route('**/api/session', async (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        authenticated: true,
        email: 'member@example.test',
        emailVerified: true,
        csrfToken: 'menu-csrf',
        activeCongregationId: active,
        memberships,
      }),
    }),
  );
  await page.route('**/api/session/congregation', async (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe('menu-csrf');
    active = route.request().postDataJSON().congregationId;
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/congregations/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    await route.fulfill({
      contentType: 'application/json',
      body: path.endsWith('/publisher-profile')
        ? JSON.stringify({ displayName: 'Publicador de Teste' })
        : path.endsWith('/reservation-inbox')
          ? JSON.stringify({ invitations: [] })
          : path.endsWith('/schedule')
            ? JSON.stringify({
                timezone: 'America/Sao_Paulo',
                serverNow: '2026-10-17T12:00:00Z',
                months: [{ month: '2026-10', state: 'open', canBook: true }],
                equipment: [],
                points: [],
                reservations: [],
              })
            : '[]',
    });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#inicio');
  const desktopMenu = page.getByRole('complementary', {
    name: 'Menu principal',
  });
  await expect(desktopMenu).toBeVisible();
  await expect(
    desktopMenu.getByRole('link', { name: 'Início', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    page.getByRole('button', { name: 'Mais, menu', exact: true }),
  ).toBeHidden();
  const account = page.getByRole('button', { name: 'Abrir minha conta' });
  await account.focus();
  await expect(account).toHaveCSS('outline-color', 'rgb(255, 255, 255)');

  await page.setViewportSize({ width: 390, height: 844 });
  const bottomNav = page.getByRole('navigation', {
    name: 'Navegação inferior',
  });
  await expect(bottomNav).toBeVisible();
  await expect(bottomNav.getByRole('link', { name: 'Início' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await bottomNav.getByRole('link', { name: 'Programação' }).click();
  await expect(
    bottomNav.getByRole('link', { name: 'Programação' }),
  ).toHaveAttribute('aria-current', 'page');
  await bottomNav.getByRole('link', { name: 'Início' }).click();
  const trigger = page.getByRole('button', { name: 'Mais, menu', exact: true });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Menu principal' });
  await expect(drawer).toBeVisible();
  await expect(
    drawer.getByRole('button', { name: 'Fechar menu' }),
  ).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() => !!document.activeElement?.closest('dialog')),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.locator('summary').filter({ hasText: 'Cadastros' }).click();
  for (const name of ['Publicadores', 'Equipamentos', 'Pontos', 'Horários'])
    await expect(drawer.getByRole('link', { name, exact: true })).toBeVisible();
  await drawer.locator('summary').filter({ hasText: 'Cadastros' }).click();
  await expect(
    drawer.getByRole('link', { name: 'Equipamentos', exact: true }),
  ).toBeHidden();
  await drawer.locator('summary').filter({ hasText: 'Cadastros' }).click();
  await drawer.locator('summary').filter({ hasText: 'Administração' }).click();
  await drawer.locator('summary').filter({ hasText: 'Relatórios' }).click();
  await expect(
    drawer.getByRole('link', { name: 'Gestão mensal' }),
  ).toBeVisible();
  await expect(
    drawer.getByRole('link', { name: 'Alertas administrativos' }),
  ).toBeVisible();
  await expect(
    drawer.getByRole('link', { name: 'Relatório', exact: true }),
  ).toBeVisible();
  await expect(
    drawer.locator('summary').filter({ hasText: 'Sistema' }),
  ).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('administrator-menu.png'),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
  await page.mouse.click(page.viewportSize()!.width - 5, 180);
  await expect(drawer).toBeHidden();
  await trigger.click();
  await drawer.getByRole('link', { name: 'Equipamentos', exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Equipamentos', exact: true }).first(),
  ).toBeVisible();
  expect(requests).toContain('/api/congregations/admin-congregation/equipment');
  await page
    .getByRole('combobox', { name: 'Congregação ativa' })
    .selectOption('publisher-congregation');
  await expect(page.getByRole('alert')).toContainText(
    'não está disponível para seu perfil',
  );
  await expect(
    page.getByRole('heading', { name: 'Início', exact: true }),
  ).toBeVisible();
  await trigger.click();
  for (const name of ['Cadastros', 'Administração', 'Relatórios', 'Sistema'])
    await expect(
      drawer.locator('summary').filter({ hasText: name }),
    ).toHaveCount(0);
  await drawer.locator('summary').filter({ hasText: 'Participação' }).click();
  await expect(
    drawer.getByRole('link', { name: 'Convites e avisos' }),
  ).toBeVisible();
  await expect(
    drawer.getByRole('link', { name: 'Nova reserva' }),
  ).toBeVisible();
  await drawer.locator('summary').filter({ hasText: 'Minha conta' }).click();
  await expect(
    drawer.getByRole('link', { name: 'Sair', exact: true }),
  ).toHaveAttribute('href', '/api/auth/logout');
  await page.screenshot({ path: testInfo.outputPath('publisher-menu.png') });
  await drawer.getByRole('button', { name: 'Aparência', exact: true }).click();
  await page.getByRole('button', { name: 'Tema escuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('textbox', { name: 'Seu nome' })).toHaveValue(
    'Publicador de Teste',
  );
  await page.goto('/#relatorio');
  await expect(page.getByRole('alert')).toContainText(
    'não está disponível para seu perfil',
  );
  expect(
    requests.filter(
      (path) =>
        path.startsWith('/api/congregations/publisher-congregation/') &&
        !path.endsWith('/publisher-profile') &&
        !path.endsWith('/reservation-inbox') &&
        !path.endsWith('/schedule'),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
