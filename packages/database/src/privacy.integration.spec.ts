import { runPrisma, withDisposableDatabase } from './test-support/database.js';
import { reservationApp } from './test-support/reservation-app.js';
import { PgIdentityRepository } from '../../../apps/api/src/identity/pg-identity.repository.js';

it('enforces local age verification, supervised access, standing authorizations and revocation over HTTP', async () => {
  await withDisposableDatabase(async (url, pool) => {
    expect(runPrisma(url, ['migrate', 'deploy'])).toBe(0);
    const f = await reservationApp(pool);
    try {
      const id = (n: number) => f.users[n]!.accountId;
      const post = (action: string, user: number, body: unknown) =>
        f.request('privacy/' + action, user, body);
      const read = (path: string, user: number) =>
        f.request(path, user, undefined, 'GET');
      expect((await read('schedule', 2)).status).toBe(200);
      vi.stubEnv('PRIVACY_LEGACY_CUTOFF', '2020-01-01T00:00:00Z');
      expect((await read('schedule', 2)).status).toBe(403);
      vi.unstubAllEnvs();
      await pool.query(
        'UPDATE identity_account SET legacy_access=false WHERE id<>$1',
        [id(0)],
      );
      const register = (body: unknown) =>
        fetch(new URL('/api/registration', f.base), {
          method: 'PUT',
          headers: f.users[2]!.headers,
          body: JSON.stringify(body),
        });
      expect(
        (await register({ displayName: 'Nome Protegido', phone: '12345678' }))
          .status,
      ).toBe(400);
      const registration = await register({ displayName: 'Nome Protegido' });
      expect(registration.status).toBe(200);
      expect(await registration.json()).toMatchObject({
        phone: '',
        canProvidePhone: false,
      });
      expect((await read('schedule', 2)).status).toBe(403);
      const adult = { accountId: id(1), ageBand: 'ADULT' };
      expect((await post('age', 1, adult)).status).toBe(403);
      expect(
        (await post('age', 0, { ...adult, accountId: id(5) })).status,
      ).toBe(403);
      expect((await post('age', 0, adult)).status).toBe(201);
      const dependent = await post('dependent', 0, {
        name: 'Dependente',
        ageBand: 'MINOR',
      });
      expect(dependent.status).toBe(201);
      const teen = await post('age', 0, {
        accountId: id(2),
        ageBand: 'MINOR',
      });
      expect(teen.status).toBe(201);
      const { personId } = await teen.json();
      expect(
        (
          await post('link', 0, {
            personId,
            guardianId: id(0),
            guardianAgeBand: 'ADULT',
          })
        ).status,
      ).toBe(403);
      expect(
        (await post('link', 0, { personId, guardianId: id(5) })).status,
      ).toBe(400);
      const { linkId } = await (
        await post('link', 0, {
          personId,
          guardianId: id(5),
          guardianAgeBand: 'ADULT',
        })
      ).json();
      const dashboard = async (user: number) =>
        (
          await fetch(new URL('/api/privacy/dependents', f.base), {
            headers: f.users[user]!.headers,
          })
        ).json();
      expect((await read('privacy/people', 5)).status).toBe(403);
      expect(
        (await (await read('privacy/people', 0)).json()).people,
      ).toContainEqual(
        expect.objectContaining({ name: 'Dependente', age_band: 'MINOR' }),
      );
      expect((await dashboard(1)).links).toEqual([]);
      expect((await dashboard(5)).links).toMatchObject([
        { id: linkId, age_band: 'MINOR', schedule: [], grants: [] },
      ]);
      expect((await read('schedule', 5)).status).toBe(403);
      expect((await read('schedule', 2)).status).toBe(200);
      expect(
        (
          await f.request(
            'publisher-profile',
            2,
            { displayName: 'Teste', phone: '12345678' },
            'PUT',
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await f.request(
            'publisher-profile',
            2,
            { displayName: 'Nome Protegido' },
            'PUT',
          )
        ).status,
      ).toBe(200);
      const reservation = await f.book();
      const path = 'reservations/' + reservation.id;
      const contact = path + '/contacts/1';
      const owner = {
        displayName: 'Adulto Teste',
        phone: '12345678',
        sharePhone: true,
      };
      expect(
        (await f.request('publisher-profile', 1, owner, 'PUT')).status,
      ).toBe(200);
      expect((await (await read(contact, 2)).json()).phone).toBe('');
      expect((await f.request(path + '/join', 2)).status).toBe(403);
      const second = await f.book(1, { date: f.month + '-11' });
      const secondPath = 'reservations/' + second.id;
      await pool.query(
        'INSERT INTO participation_grant(id,link_id,reservation_id,companion_id) VALUES(gen_random_uuid(),$1,$2,$3)',
        [linkId, reservation.id, id(1)],
      );
      expect((await f.request(secondPath + '/join', 2)).status).toBe(403);
      const oldGrant = (await dashboard(5)).links[0].grants[0];
      expect(oldGrant.standing).toBe(false);
      expect(
        (await post('withdraw', 5, { linkId, grantId: oldGrant.grantId }))
          .status,
      ).toBe(201);
      const grant = { linkId, companionId: id(1) };
      expect((await post('authorize', 1, grant)).status).toBe(404);
      expect(
        (await post('authorize', 5, { linkId, companionId: id(2) })).status,
      ).toBe(404);
      expect(
        (await post('authorize', 5, { linkId, companionId: id(5) })).status,
      ).toBe(404);
      expect(await (await post('companion', 5, grant)).json()).toEqual({
        name: 'Adulto T.',
      });
      const approved = await post('authorize', 5, grant);
      expect(approved.status).toBe(201);
      const { grantId } = await approved.json();
      expect((await post('authorize', 5, grant)).status).toBe(409);
      expect((await f.request(secondPath + '/join', 2)).status).toBe(201);
      expect((await f.request(path + '/join', 2)).status).toBe(201);
      expect((await (await read(contact, 2)).json()).phone).toBe(owner.phone);
      expect(
        (
          await f.request(
            'publisher-profile',
            1,
            { ...owner, sharePhone: false },
            'PUT',
          )
        ).status,
      ).toBe(200);
      expect((await (await read(contact, 2)).json()).phone).toBe('');
      expect(
        (await post('age', 0, { ...adult, accountId: id(3) })).status,
      ).toBe(201);
      const outside = await (await read(path, 3)).json();
      expect(outside.participants[1]).toEqual({
        position: 2,
        name: 'Vaga ocupada',
      });
      expect((await dashboard(5)).links).toMatchObject([
        {
          name: 'Nome Protegido',
          schedule: [
            { confirmed: true, id: reservation.id },
            { confirmed: true, id: second.id },
          ],
          grants: [
            {
              grantId,
              companion: 'Adulto T.',
              withdrawn: false,
              standing: true,
            },
            { withdrawn: true, standing: false },
          ],
        },
      ]);
      const preview = await (
        await read('schedule/' + f.month + '/report-preview', 0)
      ).json();
      expect(preview.snapshot.entries[0].participants[1].name).toBe(
        'Vaga ocupada',
      );
      expect((await (await read(path, 1)).json()).participants[1].name).toBe(
        'Nome P.',
      );
      expect((await post('withdraw', 5, { linkId, grantId })).status).toBe(201);
      expect((await (await read(path, 1)).json()).participants).toHaveLength(1);
      expect(
        (await (await read(secondPath, 1)).json()).participants,
      ).toHaveLength(1);
      expect((await post('revoke', 0, { linkId })).status).toBe(201);
      expect((await read('schedule', 2)).status).toBe(403);
      expect((await dashboard(5)).links).toEqual([]);
      expect(
        (
          await post('link', 0, {
            personId,
            guardianId: id(5),
            guardianAgeBand: 'ADULT',
          })
        ).status,
      ).toBe(201);
      const repository = new PgIdentityRepository(pool);
      const membership = await repository.membership(id(2), f.congregation);
      await repository.changeMembershipWithAudit(
        membership!.id,
        { status: 'REVOKED' },
        {
          type: 'MEMBERSHIP_REVOKED',
          actorAccountId: id(0),
          subjectAccountId: id(2),
          congregationId: f.congregation,
          membershipId: membership!.id,
        },
      );
      expect((await read('schedule', 2)).status).toBe(403);
      expect(await (await read('privacy/links', 5)).json()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      await f.app.close();
    }
  });
}, 120000);
