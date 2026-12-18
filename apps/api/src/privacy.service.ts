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
      (key.endsWith('Id') && !uuidPattern.test(value)) ||
      (key === 'method' && !['IN_PERSON', 'VERIFIED_RECORD'].includes(value))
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
      ARRAY(SELECT json_build_object('id',r.id,'date',r.local_date,'hour',r.start_hour,'point',pt.name,
        'confirmed',EXISTS(SELECT 1 FROM reservation_participation rp WHERE rp.reservation_id=r.id AND rp.account_id=p.account_id))
        FROM reservation r JOIN preaching_point pt ON pt.id=r.point_id
        WHERE l.verified_at IS NOT NULL AND r.congregation_id=l.congregation_id AND r.cancelled_at IS NULL AND r.ends_at>now()
        AND (EXISTS(SELECT 1 FROM reservation_invitation i WHERE i.reservation_id=r.id AND i.recipient_account_id=p.account_id
          AND i.state='pending' AND i.expires_at>now()) OR EXISTS(SELECT 1 FROM reservation_participation rp
          WHERE rp.reservation_id=r.id AND rp.account_id=p.account_id)) ORDER BY r.starts_at) AS schedule,
      ARRAY(SELECT json_build_object('grantId',g.id,'date',r.local_date,'hour',r.start_hour,'point',pt.name,
        'companion',pp.display_name,'withdrawn',g.revoked_at IS NOT NULL,'ended',r.ends_at<=now() OR r.cancelled_at IS NOT NULL)
        FROM participation_grant g JOIN reservation r ON r.id=g.reservation_id
        JOIN preaching_point pt ON pt.id=r.point_id LEFT JOIN publisher_profile pp
        ON pp.account_id=g.companion_id AND pp.congregation_id=r.congregation_id
        WHERE l.verified_at IS NOT NULL AND g.link_id=l.id AND r.congregation_id=l.congregation_id ORDER BY g.granted_at DESC) AS grants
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
        !['confirm', 'revoke', 'grant', 'withdraw', 'options'].includes(action)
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
      const body = fields(input, [
        child ? 'name' : 'accountId',
        'ageBand',
        'method',
        ...(adult ? [] : ['majorityMonth']),
      ]);
      if (
        child
          ? body.ageBand !== 'UNDER_12'
          : !['12_15', '16_17', 'ADULT'].includes(body.ageBand!)
      )
        throw new BadRequestException();
      if (!adult) {
        const month = body.majorityMonth!;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
          throw new BadRequestException();
        const today = new Date();
        const delta =
          (Number(month.slice(0, 4)) - today.getUTCFullYear()) * 12 +
          Number(month.slice(5)) -
          today.getUTCMonth() -
          1;
        const [min, max] = child
          ? [72, 216]
          : body.ageBand === '12_15'
            ? [24, 72]
            : [0, 24];
        if (delta < min! || delta > max!)
          throw new BadRequestException('Mês incompatível com a faixa etária.');
      }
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
        `INSERT INTO privacy_person(id,account_id,congregation_id,dependent_name,age_band,majority_month,verified_by,method)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          body.accountId ?? null,
          child ? congregation : null,
          body.name?.trim() ?? null,
          body.ageBand,
          body.majorityMonth ?? null,
          actor,
          body.method,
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
    if (action === 'link') {
      const body = fields(input, ['personId', 'guardianId']);
      const created = await client.query(
        `INSERT INTO guardian_link(id,person_id,congregation_id,guardian_id,requested_by)
        SELECT $1,p.id,$2,a.id,$3 FROM privacy_person p JOIN identity_account a ON a.id=$4 AND a.email_verified
        WHERE p.id=$5 AND p.age_band<>'ADULT' AND p.account_id IS DISTINCT FROM a.id
        AND (p.congregation_id=$2 OR EXISTS(SELECT 1 FROM membership WHERE congregation_id=$2 AND account_id=p.account_id AND status='ACTIVE'))
        AND NOT EXISTS(SELECT 1 FROM privacy_person WHERE account_id=a.id AND age_band<>'ADULT') RETURNING id`,
        [randomUUID(), congregation, actor, body.guardianId, body.personId],
      );
      if (!created.rowCount) throw new NotFoundException();
      return { linkId: created.rows[0].id };
    }
    const extra =
      action === 'verify'
        ? ['method', 'guardianAgeBand']
        : action === 'grant'
          ? ['reservationId', 'companionId']
          : action === 'withdraw'
            ? ['grantId']
            : action === 'options'
              ? ['reservationId']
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
    } else if (action === 'verify') {
      if (data.guardianAgeBand !== 'ADULT') throw new BadRequestException();
      if (
        !admin ||
        actor === link.guardian_id ||
        !link.confirmed_at ||
        link.verified_at
      )
        throw new ForbiddenException();
      const guardian = await client.query(
        'SELECT id FROM identity_account WHERE id=$1 AND email_verified FOR UPDATE',
        [link.guardian_id],
      );
      if (!guardian.rowCount) throw new ForbiddenException();
      await client.query(
        `INSERT INTO privacy_person(id,account_id,age_band,verified_by,method) VALUES($1,$2,'ADULT',$3,$4) ON CONFLICT(account_id) DO NOTHING`,
        [randomUUID(), link.guardian_id, actor, data.method],
      );
      await requireAdult(client, link.guardian_id, congregation);
      await client.query(
        'UPDATE guardian_link SET verified_at=now(),verified_by=$2,method=$3 WHERE id=$1',
        [link.id, actor, data.method],
      );
    } else if (link.guardian_id !== actor) throw new ForbiddenException();
    else if (action === 'confirm') {
      await client.query(
        'UPDATE guardian_link SET confirmed_at=coalesce(confirmed_at,now()) WHERE id=$1',
        [link.id],
      );
    } else if (!link.verified_at) throw new ForbiddenException();
    else if (action === 'options') {
      const { rows } = await client.query(
        `
        SELECT r.local_date AS date,r.start_hour AS hour,r.duration,pt.name AS point,m.account_id AS id,
          pp.display_name AS name,coalesce(rp.position,1) AS position
        FROM reservation r JOIN preaching_point pt ON pt.id=r.point_id
        JOIN membership m ON m.congregation_id=r.congregation_id AND m.status='ACTIVE'
        JOIN privacy_person p ON p.account_id=m.account_id AND p.age_band='ADULT'
        JOIN identity_account a ON a.id=m.account_id AND a.email_verified
        LEFT JOIN publisher_profile pp ON pp.account_id=m.account_id AND pp.congregation_id=r.congregation_id
        LEFT JOIN reservation_participation rp ON rp.reservation_id=r.id AND rp.account_id=m.account_id
        WHERE r.id=$1 AND r.congregation_id=$2 AND r.cancelled_at IS NULL AND r.ends_at>now()
        AND (r.responsible_account_id=m.account_id OR rp.account_id IS NOT NULL) ORDER BY position`,
        [data.reservationId, congregation],
      );
      if (!rows.length) throw new NotFoundException();
      return rows.map((row) => ({ ...row, name: shortName(row.name) }));
    } else if (action === 'grant') {
      const result = await client.query(
        `INSERT INTO participation_grant(id,link_id,companion_id,reservation_id)
        SELECT $1,$2,m.account_id,r.id FROM reservation r JOIN membership m ON m.congregation_id=r.congregation_id
        JOIN privacy_person p ON p.account_id=m.account_id AND p.age_band='ADULT'
        JOIN identity_account a ON a.id=m.account_id AND a.email_verified
        WHERE r.id=$3 AND r.congregation_id=$4 AND r.cancelled_at IS NULL AND r.ends_at>now()
          AND m.account_id=$5 AND m.status='ACTIVE' AND (r.responsible_account_id=m.account_id OR EXISTS
            (SELECT 1 FROM reservation_participation WHERE reservation_id=r.id AND account_id=m.account_id)) RETURNING id`,
        [
          randomUUID(),
          link.id,
          data.reservationId,
          congregation,
          data.companionId,
        ],
      );
      if (!result.rowCount) throw new ForbiddenException();
      return { grantId: result.rows[0].id };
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
