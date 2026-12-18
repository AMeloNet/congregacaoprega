import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrivacyPanel } from './PrivacyPanel.js';
import { canOpenScreen } from './GroupedMenu.js';

it('separates local verification from guardian confirmation, authorization and withdrawal', async () => {
  expect(canOpenScreen('protecao', false, true, true)).toBe(false);
  expect(canOpenScreen('dependentes', false, false, false)).toBe(true);
  const user = userEvent.setup();
  const slot = { id: 'reserva', date: '2030-05-10', hour: 8, point: 'Ponto' };
  const link = {
    id: 'vinculo',
    groupName: 'Grupo',
    groupId: 'local',
    guardian_id: 'externo',
    confirmed_at: false,
    verified_at: false,
  };
  let granted = false;
  const calls: unknown[] = [];
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    const action = path.split('/').pop();
    if (action === 'people')
      return Response.json({ accountId: 'admin', people: [] });
    if (action === 'links')
      return Response.json([{ ...link, name: 'Dependente' }]);
    if (action === 'dependents')
      return Response.json({
        accountId: 'externo',
        links: [
          {
            ...link,
            ...(link.verified_at
              ? {
                  name: 'Dependente',
                  age_band: '12_15',
                  schedule: [slot],
                  grants: granted
                    ? [
                        {
                          ...slot,
                          grantId: 'autorizacao',
                          companion: 'Adulto A.',
                        },
                      ]
                    : [],
                }
              : {}),
          },
        ],
      });
    expect(options.headers).toMatchObject({ 'x-csrf-token': 'teste' });
    calls.push([path, JSON.parse(String(options.body))]);
    if (action === 'confirm') link.confirmed_at = true;
    if (action === 'verify') link.verified_at = true;
    if (action === 'options')
      return Response.json([
        { ...slot, id: 'adulto', name: 'Adulto A.', duration: 1, position: 1 },
      ]);
    if (action === 'grant') granted = true;
    if (action === 'withdraw') granted = false;
    return Response.json({});
  });
  try {
    const view = render(<PrivacyPanel csrfToken="teste" />);
    await user.click(
      await screen.findByText('Confirmar responsabilidade legal'),
    );
    await screen.findByText(/Aguardando conferência/);
    expect(screen.queryByText(/Dependente ·/)).toBeNull();
    view.rerender(<PrivacyPanel key="admin" group="local" csrfToken="teste" />);
    await user.selectOptions(
      await screen.findByLabelText(/Método de conferência/),
      'IN_PERSON',
    );
    await user.click(screen.getByText('Validar maioridade e representação'));
    await screen.findByText('Vínculo validado');
    view.rerender(<PrivacyPanel key="guardian" csrfToken="teste" />);
    await user.click(await screen.findByText('Ver acompanhantes'));
    await user.selectOptions(
      await screen.findByLabelText(/Adulto confirmado/),
      'adulto',
    );
    await user.click(screen.getByText('Autorizar participação e acompanhante'));
    await user.click(await screen.findByText('Retirar autorização'));
    await waitFor(() =>
      expect(screen.getByText('Nenhuma autorização registrada.')).toBeTruthy(),
    );
    const base = '/api/congregations/local/privacy/';
    const linkId = 'vinculo',
      reservationId = 'reserva';
    expect(calls).toEqual([
      [base + 'confirm', { linkId }],
      [
        base + 'verify',
        { linkId, method: 'IN_PERSON', guardianAgeBand: 'ADULT' },
      ],
      [base + 'options', { linkId, reservationId }],
      [base + 'grant', { linkId, reservationId, companionId: 'adulto' }],
      [base + 'withdraw', { linkId, grantId: 'autorizacao' }],
    ]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});
