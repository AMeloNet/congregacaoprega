import { randomUUID } from 'node:crypto';
import { runPrisma, withDisposableDatabase } from './test-support/database.js';
import { reservationApp } from './test-support/reservation-app.js';

it('lets an external guardian manage a child independently of the guardian account and releases uncovered positions', async () => {
  await withDisposableDatabase(async (url, pool) => {
    expect(runPrisma(url, ['migrate', 'deploy'])).toBe(0);
    const f = await reservationApp(pool);
    try {
      const post = async (
        action: string,
        user: number,
        data: unknown,
        status = 201,
      ) => {
        const res = await f.request('privacy/' + action, user, data);
        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(status);
        return body;
      };
      const dashboard = async () =>
        (
          await (
            await fetch(new URL('/api/privacy/dependents', f.base), {
              headers: f.users[5]!.headers,
            })
          ).json()
        ).links[0];
      const owner = f.users[1]!.accountId;
      await post('age', 0, { ageBand: 'ADULT', accountId: owner });
      const { personId } = await post('dependent', 0, {
        ageBand: 'MINOR',
        name: 'Criança Exemplo',
      });
      const { linkId } = await post('link', 0, {
        personId,
        guardianId: f.users[5]!.accountId,
        guardianAgeBand: 'ADULT',
      });
      const { id: reservationId } = await f.book(1, {
        thirdPositionOpen: false,
      });
      const data = { linkId, reservationId };
      const path = 'reservations/' + reservationId;
      const read = async (user: number) =>
        (await f.request(path, user, undefined, 'GET')).json();
      const invite = async () => {
        const response = await f.request(path + '/invitations', 1, {
          dependentId: personId,
          requestKey: randomUUID(),
        });
        expect(response.status).toBe(201);
        return response.json();
      };
      const first = await invite();
      expect(await dashboard()).toMatchObject({
        dependentId: personId,
        schedule: [{ confirmed: false, invitationId: first.id }],
      });
      await post('decline', 5, { linkId, invitationId: first.id });
      const original = await invite();
      const replacement = await f.request(
        'reservation-invitations/' + original.id + '/resend',
        1,
      );
      expect(replacement.status).toBe(201);
      const { id: invitationId } = await replacement.json();
      expect(invitationId).not.toBe(original.id);
      await post('accept', 5, { linkId, invitationId: original.id }, 404);
      await post('accept', 1, { linkId, invitationId }, 404);
      await post('accept', 5, { linkId, invitationId }, 403);
      const { grantId } = await post('authorize', 5, {
        linkId,
        companionId: owner,
      });
      await post('accept', 5, { linkId, invitationId: first.id }, 404);
      await post('accept', 5, { linkId, invitationId });
      expect((await read(1)).participants[1]).toEqual({
        position: 2,
        name: 'Criança E.',
      });
      expect((await read(3)).participants[1]).toEqual({
        position: 2,
        name: 'Vaga ocupada',
      });
      expect((await f.request(path + '/join', 3)).status).toBe(409);
      const report = await (
        await f.request(
          'schedule/' + f.month + '/report-preview',
          0,
          undefined,
          'GET',
        )
      ).json();
      expect(report.snapshot.entries[0].participants[1].name).toBe(
        'Vaga ocupada',
      );
      expect((await dashboard()).schedule[0].confirmed).toBe(true);
      await post('leave', 5, data);
      expect((await read(1)).participants).toHaveLength(1);
      await post('preview', 5, data);
      await post('join', 5, data);
      expect((await read(1)).participants).toHaveLength(2);
      await post('join', 5, data, 409);
      expect(
        (await f.request('schedule/' + f.month + '/finalize')).status,
      ).toBe(201);
      await post('leave', 5, data, 409);
      await post('withdraw', 5, { linkId, grantId });
      expect((await read(1)).participants).toHaveLength(1);
      await post('join', 5, data, 404);
      await post('revoke', 0, { linkId });
      await post('preview', 5, data, 404);
    } finally {
      await f.app.close();
    }
  });
}, 120000);
