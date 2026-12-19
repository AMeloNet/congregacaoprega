import { dependentActions, dependentBooking } from './dependent-booking.js';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { requireAdult, shortName, suspendUncovered } from './privacy-access.js';
import { uuidPattern } from './reservations.service.js';

function fields(input: unknown, keys: string[]) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length
  )
    throw new BadRequestException();
  const data = input as Record<string, string>;
  for (const key of keys) {
    const value = data[key];
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 120 ||
      /[\p{Cc}\p{Cf}]/u.test(value) ||
      (key.endsWith('Id') && !uuidPattern.test(value))
    )
      throw new BadRequestException();
  }
  return data;
}

export class PrivacyService {
  constructor(private readonly pool: Pool) {}
  async dependents(actor: string) {
    const { rows } = await this.pool.query(
      `
      SELECT l.id,l.congregation_id AS "groupId",c.name AS "groupName",l.confirmed_at,l.verified_at,
      CASE WHEN l.verified_at IS NOT NULL THEN coalesce(p.dependent_name,pr.display_name) END AS name,
      CASE WHEN l.verified_at IS NOT NULL THEN p.age_band END AS age_band,
      CASE WHEN l.verified_at IS NOT NULL AND p.account_id IS NULL THEN p.id END AS "dependentId",
      ARRAY(SELECT json_build_object('invitationId',(SELECT i.id FROM reservation_invitation i WHERE i.reservation_id=r.id AND i.dependent_id=p.id AND i.state='pending' AND i.expires_at>now()),'duration',r.duration,'id',r.id,'date',r.local_date,'hour',r.start_hour,'point',pt.name,
        'confirmed',EXISTS(SELECT 1 FROM reservation_participation rp WHERE rp.reservation_id=r.id AND (rp.account_id=p.account_id OR rp.dependent_id=p.id)))
        FROM reservation r JOIN preaching_point pt ON pt.id=r.point_id
        WHERE l.verified_at IS NOT NULL AND r.congregation_id=l.congregation_id AND r.cancelled_at IS NULL AND r.ends_at>now()
        AND (EXISTS(SELECT 1 FROM reservation_invitation i WHERE i.reservation_id=r.id AND (i.recipient_account_id=p.account_id OR i.dependent_id=p.id)
          AND i.state='pending' AND i.expires_at>now()) OR EXISTS(SELECT 1 FROM reservation_participation rp
          WHERE rp.reservation_id=r.id AND (rp.account_id=p.account_id OR rp.dependent_id=p.id))) ORDER BY r.starts_at) AS schedule,
      ARRAY(SELECT json_build_object('grantId',g.id,'date',r.local_date,'hour',r.start_hour,'point',pt.name,
        'standing',g.reservation_id IS NULL,'reference',right(g.companion_id::text,8),'companion',pp.display_name,'withdrawn',g.revoked_at IS NOT NULL,'ended',r.ends_at<=now() OR r.cancelled_at IS NOT NULL)
        FROM participation_grant g LEFT JOIN reservation r ON r.id=g.reservation_id
        LEFT JOIN preaching_point pt ON pt.id=r.point_id LEFT JOIN publisher_profile pp
        ON pp.account_id=g.companion_id AND pp.congregation_id=l.congregation_id
        WHERE l.verified_at IS NOT NULL AND g.link_id=l.id AND (g.reservation_id IS NULL OR r.congregation_id=l.congregation_id) ORDER BY g.granted_at DESC) AS grants
      FROM guardian_link l JOIN congregation c ON c.id=l.congregation_id JOIN privacy_person p ON p.id=l.person_id
      LEFT JOIN publisher_profile pr ON pr.account_id=p.account_id AND pr.congregation_id=l.congregation_id
      WHERE l.guardian_id=$1 AND l.revoked_at IS NULL ORDER BY c.name,l.id`,
      [actor],
    );
    for (const row of rows)
      for (const grant of row.grants)
        grant.companion = shortName(grant.companion);
    return { accountId: actor, links: rows };
  }

  async execute(
    actor: string,
    congregation: string,
    action: string,
    input?: unknown,
  ) {
    if (
      !uuidPattern.test(congregation) ||
      (action === 'links' && input !== undefined)
    )
      throw new BadRequestException();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const member = (
        await client.query(
          `SELECT m.role FROM identity_account a LEFT JOIN membership m
        ON m.account_id=a.id AND m.congregation_id=$2 AND m.status='ACTIVE'
        WHERE a.id=$1 AND a.email_verified FOR SHARE OF a`,
          [actor, congregation],
        )
      ).rows[0];
      if (!member) throw new ForbiddenException();
      const admin = member.role === 'LOCAL_ADMIN';
      if (admin) {
        await requireAdult(client, actor, congregation);
        const current = await client.query(
          "SELECT id FROM membership WHERE account_id=$1 AND congregation_id=$2 AND status='ACTIVE' AND role='LOCAL_ADMIN' FOR SHARE",
          [actor, congregation],
        );
        if (!current.rowCount) throw new ForbiddenException();
      }
      if (action === 'people') {
        if (!admin) throw new ForbiddenException();
        const people = await client.query(
          `
          SELECT a.id AS "accountId",p.id AS "personId",p.age_band,coalesce(nullif(pr.display_name,''),a.email) AS name
          FROM membership m JOIN identity_account a ON a.id=m.account_id
          LEFT JOIN privacy_person p ON p.account_id=a.id
          LEFT JOIN publisher_profile pr ON pr.account_id=a.id AND pr.congregation_id=m.congregation_id
          WHERE m.congregation_id=$1 AND m.status='ACTIVE' AND a.email_verified
          UNION ALL SELECT NULL,id,age_band,dependent_name FROM privacy_person WHERE congregation_id=$1 AND account_id IS NULL
          ORDER BY name`,
          [congregation],
        );
        await client.query('COMMIT');
        return { accountId: actor, people: people.rows };
      }
      if (action === 'links') {
        const links = await client.query(
          `SELECT l.id,l.confirmed_at,l.verified_at,
          CASE WHEN $3 OR l.verified_at IS NOT NULL THEN p.age_band END AS age_band,
          CASE WHEN $3 OR l.verified_at IS NOT NULL THEN coalesce(p.dependent_name,pr.display_name) END AS name,
          CASE WHEN $3 THEN l.guardian_id END AS guardian_id,
          CASE WHEN $3 OR l.verified_at IS NOT NULL THEN l.person_id END AS person_id,
          ARRAY(SELECT json_build_object('grantId',g.id,'reservationId',g.reservation_id)
            FROM participation_grant g WHERE g.link_id=l.id AND g.revoked_at IS NULL) AS grants
          FROM guardian_link l JOIN privacy_person p ON p.id=l.person_id
          LEFT JOIN publisher_profile pr ON pr.account_id=p.account_id AND pr.congregation_id=l.congregation_id
          WHERE l.congregation_id=$1 AND ($3 OR l.guardian_id=$2) AND l.revoked_at IS NULL`,
          [congregation, actor, admin],
        );
        await client.query('COMMIT');
        return links.rows;
      }
      if (
        !admin &&
        ![
          ...dependentActions,
          'revoke',
          'authorize',
          'withdraw',
          'companion',
        ].includes(action)
      )
        throw new ForbiddenException();
      await client.query('SELECT id FROM congregation WHERE id=$1 FOR UPDATE', [
        congregation,
      ]);
      const result = await this.change(
        client,
        actor,
        congregation,
        admin,
        action,
        input,
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException('Registro já existente.');
      throw error;
    } finally {
      client.release();
    }
  }

  private async change(
    client: PoolClient,
    actor: string,
    congregation: string,
    admin: boolean,
    action: string,
    input: unknown,
  ) {
    if (action === 'age' || action === 'dependent') {
      const child = action === 'dependent';
      const adult =
        (input as { ageBand?: unknown } | null)?.ageBand === 'ADULT';
      const body = fields(input, [child ? 'name' : 'accountId', 'ageBand']);
      if (body.ageBand !== 'MINOR' && (child || !adult))
        throw new BadRequestException();
      if (!child) {
        const target = await client.query(
          `SELECT a.id FROM identity_account a JOIN membership m ON m.account_id=a.id
          WHERE m.congregation_id=$1 AND m.status='ACTIVE' AND a.id=$2 AND a.email_verified AND a.id<>$3
          AND ($4 OR (NOT a.is_master AND NOT EXISTS(SELECT 1 FROM membership WHERE account_id=a.id AND role='LOCAL_ADMIN')
            AND NOT EXISTS(SELECT 1 FROM reservation WHERE responsible_account_id=a.id AND cancelled_at IS NULL AND ends_at>now())))
          FOR UPDATE OF a`,
          [congregation, body.accountId, actor, adult],
        );
        if (!target.rowCount) throw new ForbiddenException();
      }
      const id = randomUUID();
      await client.query(
        `INSERT INTO privacy_person(id,account_id,congregation_id,dependent_name,age_band,verified_by)
        VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          id,
          body.accountId ?? null,
          child ? congregation : null,
          body.name?.trim() ?? null,
          body.ageBand,
          actor,
        ],
      );
      if (!child && !adult) {
        await client.query(
          "UPDATE publisher_profile SET phone='',face_photo='',share_phone=false,changes=(SELECT coalesce(jsonb_agg(item-'phone'-'previousPhone'),'[]') FROM jsonb_array_elements(changes) item) WHERE account_id=$1",
          [body.accountId],
        );
        await client.query(
          "UPDATE publisher_registration SET phone='' WHERE account_id=$1",
          [body.accountId],
        );
        const groups = await client.query(
          'SELECT congregation_id FROM membership WHERE account_id=$1 ORDER BY congregation_id',
          [body.accountId],
        );
        for (const group of groups.rows) {
          await client.query(
            'SELECT id FROM congregation WHERE id=$1 FOR UPDATE',
            [group.congregation_id],
          );
          await suspendUncovered(client, group.congregation_id);
        }
      }
      return { personId: id };
    }
    // The administrator attests to both adulthood and representation in one action.
    async function verifyGuardian(guardianId: string, ageBand: string) {
      if (!admin || guardianId === actor || ageBand !== 'ADULT')
        throw new ForbiddenException();
      const guardian = await client.query(
        'SELECT id FROM identity_account WHERE id=$1 AND email_verified FOR UPDATE',
        [guardianId],
      );
      if (!guardian.rowCount) throw new NotFoundException();
      await client.query(
        `INSERT INTO privacy_person(id,account_id,age_band,verified_by)
        VALUES ($1,$2,'ADULT',$3) ON CONFLICT(account_id) DO NOTHING`,
        [randomUUID(), guardianId, actor],
      );
      await requireAdult(client, guardianId, congregation);
    }
    if (action === 'link') {
      const body = fields(input, ['personId', 'guardianId', 'guardianAgeBand']);
      await verifyGuardian(body.guardianId!, body.guardianAgeBand!);
      const created = await client.query(
        `INSERT INTO guardian_link(id,person_id,congregation_id,guardian_id,requested_by,verified_at,verified_by)
        SELECT $1,p.id,$2,a.id,$3,now(),$3 FROM privacy_person p JOIN identity_account a ON a.id=$4 AND a.email_verified
        WHERE p.id=$5 AND p.age_band<>'ADULT' AND p.account_id IS DISTINCT FROM a.id
        AND (p.congregation_id=$2 OR EXISTS(SELECT 1 FROM membership WHERE congregation_id=$2 AND account_id=p.account_id AND status='ACTIVE'))
        AND NOT EXISTS(SELECT 1 FROM privacy_person WHERE account_id=a.id AND age_band<>'ADULT') RETURNING id`,
        [randomUUID(), congregation, actor, body.guardianId, body.personId],
      );
      if (!created.rowCount) throw new NotFoundException();
      return { linkId: created.rows[0].id };
    }
    const extra = dependentActions.includes(action)
      ? [
          action === 'accept' || action === 'decline'
            ? 'invitationId'
            : 'reservationId',
        ]
      : action === 'verify'
        ? ['guardianAgeBand']
        : action === 'authorize' || action === 'companion'
          ? ['companionId']
          : action === 'withdraw'
            ? ['grantId']
            : [];
    const data = fields(input, ['linkId', ...extra]);
    const link = (
      await client.query(
        `SELECT * FROM guardian_link WHERE id=$1 AND congregation_id=$2 AND revoked_at IS NULL FOR UPDATE`,
        [data.linkId, congregation],
      )
    ).rows[0];
    if (!link || (!admin && link.guardian_id !== actor))
      throw new NotFoundException();
    if (action === 'revoke') {
      await client.query(
        'UPDATE guardian_link SET revoked_at=now(),revoked_by=$2 WHERE id=$1',
        [link.id, actor],
      );
      await client.query(
        'UPDATE participation_grant SET revoked_at=now() WHERE link_id=$1 AND revoked_at IS NULL',
        [link.id],
      );
      await suspendUncovered(client, congregation);
      await client.query(
        `UPDATE reservation_invitation SET state='revoked',completed_at=now() WHERE dependent_id=$1 AND state='pending'
      AND NOT EXISTS(SELECT 1 FROM guardian_link WHERE person_id=$1 AND congregation_id=$2 AND verified_at IS NOT NULL AND revoked_at IS NULL)`,
        [link.person_id, congregation],
      );
    } else if (action === 'verify') {
      if (link.verified_at) throw new ConflictException();
      await verifyGuardian(link.guardian_id, data.guardianAgeBand!);
      await client.query(
        'UPDATE guardian_link SET verified_at=now(),verified_by=$2 WHERE id=$1',
        [link.id, actor],
      );
    } else if (link.guardian_id !== actor || !link.verified_at)
      throw new ForbiddenException();
    else if (dependentActions.includes(action))
      return dependentBooking(
        client,
        actor,
        congregation,
        link.person_id,
        action,
        data,
      );
    else if (action === 'companion' || action === 'authorize') {
      const candidate = await client.query(
        `
        SELECT pp.display_name FROM membership m
        JOIN identity_account a ON a.id=m.account_id AND a.email_verified
        JOIN privacy_person p ON p.account_id=a.id AND p.age_band='ADULT'
        LEFT JOIN publisher_profile pp ON pp.account_id=a.id AND pp.congregation_id=m.congregation_id
        WHERE m.account_id=$1 AND m.congregation_id=$2 AND m.status='ACTIVE' FOR SHARE OF m,a`,
        [data.companionId, congregation],
      );
      if (!candidate.rowCount) throw new NotFoundException();
      if (action === 'companion')
        return { name: shortName(candidate.rows[0].display_name) };
      const grantId = randomUUID();
      await client.query(
        'INSERT INTO participation_grant(id,link_id,companion_id) VALUES ($1,$2,$3)',
        [grantId, link.id, data.companionId],
      );
      return { grantId };
    } else if (action === 'withdraw') {
      const grant = await client.query(
        'UPDATE participation_grant SET revoked_at=now() WHERE link_id=$1 AND id=$2 AND revoked_at IS NULL RETURNING reservation_id',
        [link.id, data.grantId],
      );
      if (!grant.rowCount) throw new NotFoundException();
      await suspendUncovered(
        client,
        congregation,
        grant.rows[0].reservation_id,
      );
    } else throw new BadRequestException();
    return { linkId: link.id };
  }
}
