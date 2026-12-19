import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrivacyPanel } from './PrivacyPanel.js';
import { canOpenScreen } from './GroupedMenu.js';

it('links a guardian in one step and manages standing companion authorization', async () => {
  expect(canOpenScreen('protecao', false, true, true)).toBe(false);
  expect(canOpenScreen('dependentes', false, false, false)).toBe(true);
  const user = userEvent.setup();
  const slot = { id: 'reserva', date: '2030-05-10', hour: 8, point: 'Ponto' };
  const link = {
    id: 'vinculo',
    groupName: 'Grupo',
    groupId: 'local',
    guardian_id: 'externo',
    verified_at: false,
  };
  let granted = false;
  let confirmed = false;
  let pending = true;
  const calls: unknown[] = [];
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    const action = path.split('/').pop();
    if (action === 'people')
      return Response.json({
        accountId: 'admin',
        people: [{ name: 'Dependente', age_band: 'MINOR', personId: 'menor' }],
      });
    if (action === 'links')
      return Response.json(
        link.verified_at ? [{ ...link, name: 'Dependente' }] : [],
      );
    if (action === 'dependents')
      return Response.json({
        accountId: 'externo',
        links: [
          {
            ...link,
            ...(link.verified_at
              ? {
                  name: 'Dependente',
                  age_band: 'MINOR',
                  dependentId: 'menor',
                  schedule:
                    pending || confirmed
                      ? [
                          {
                            ...slot,
                            duration: 1,
                            confirmed,
                            invitationId: pending ? 'convite' : null,
                          },
                        ]
                      : [],
                  grants: granted
                    ? [
                        {
                          standing: true,
                          reference: 'adulto',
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
    if (action === 'link') link.verified_at = true;
    if (action === 'companion') return Response.json({ name: 'Adulto A.' });
    if (action === 'authorize') granted = true;
    if (action === 'accept') {
      confirmed = true;
      pending = false;
    }
    if (action === 'leave') confirmed = false;
    if (action === 'preview') return Response.json({ ...slot, duration: 1 });
    if (action === 'join') confirmed = true;
    if (action === 'withdraw') granted = false;
    return Response.json({});
  });
  try {
    const view = render(<PrivacyPanel group="local" csrfToken="teste" />);
    await user.selectOptions(
      await screen.findByLabelText(/^Dependente/),
      'menor',
    );
    await user.click(screen.getByLabelText(/Usar código de conta/));
    await user.type(screen.getByLabelText(/Código fornecido/), 'externo');
    await user.click(screen.getByText('Vincular responsável'));
    await screen.findByText('Vínculo validado');
    view.rerender(<PrivacyPanel key="guardian" csrfToken="teste" />);
    await user.type(
      await screen.findByLabelText('Código da conta do acompanhante'),
      'adulto',
    );
    await user.click(screen.getByText('Autorizar acompanhante'));
    await screen.findByText(/Todas as reservas/);
    await user.click(await screen.findByText('Aceitar convite'));
    await user.click(await screen.findByText('Retirar participação'));
    await screen.findByText('Sem convites ou participações em aberto.');
    await user.click(screen.getByText('Participar de uma vaga aberta'));
    await user.type(screen.getByLabelText('Código da reserva'), 'reserva');
    await user.click(screen.getByText('Revisar participação'));
    await screen.findByText('Participação confirmada');
    await user.click(await screen.findByText('Retirar autorização'));
    await waitFor(() =>
      expect(screen.getByText('Nenhuma autorização registrada.')).toBeTruthy(),
    );
    const base = '/api/congregations/local/privacy/';
    const linkId = 'vinculo',
      companionId = 'adulto';
    expect(calls).toEqual([
      [
        base + 'link',
        { personId: 'menor', guardianId: 'externo', guardianAgeBand: 'ADULT' },
      ],
      [base + 'companion', { linkId, companionId }],
      [base + 'authorize', { linkId, companionId }],
      [base + 'accept', { linkId, invitationId: 'convite' }],
      [base + 'leave', { linkId, reservationId: 'reserva' }],
      [base + 'preview', { linkId, reservationId: 'reserva' }],
      [base + 'join', { linkId, reservationId: 'reserva' }],
      [base + 'withdraw', { linkId, grantId: 'autorizacao' }],
    ]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});
