import { ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { alertRecipients, notice } from './reservation-groups.js';

export function legacyAccessEnabled() {
  const cutoff = process.env.PRIVACY_LEGACY_CUTOFF;
  return !cutoff || Date.now() < Date.parse(cutoff);
}

export async function privacyAccess(
  client: PoolClient,
  account: string,
  congregation: string,
) {
  const row = (
    await client.query(
      `
    SELECT a.legacy_access, p.age_band,
      EXISTS (SELECT 1 FROM guardian_link l JOIN identity_account g ON g.id=l.guardian_id
        WHERE l.person_id=p.id AND l.congregation_id=$2 AND l.verified_at IS NOT NULL
        AND l.revoked_at IS NULL AND g.email_verified) AS supervised
    FROM identity_account a LEFT JOIN privacy_person p ON p.account_id=a.id
    WHERE a.id=$1 AND a.email_verified FOR SHARE OF a`,
      [account, congregation],
    )
  ).rows[0];
  const adult =
    row?.age_band === 'ADULT' ||
    (!row?.age_band && row?.legacy_access && legacyAccessEnabled());
  if (!adult && !row?.supervised)
    throw new ForbiddenException(
      'Verificação de idade ou responsável pendente.',
    );
  return { adult: Boolean(adult), band: row.age_band };
}

export async function requireAdult(
  client: PoolClient,
  account: string,
  congregation: string,
) {
  if (!(await privacyAccess(client, account, congregation)).adult)
    throw new ForbiddenException('Ação exclusiva de adulto.');
}

// Call while holding the congregation lock, shared with booking and revocation.
export async function hasCoverage(
  client: PoolClient,
  account: string,
  reservation: string,
  dependent = false,
) {
  const result = await client.query(
    `SELECT 1 FROM participation_grant g
    JOIN guardian_link l ON l.id=g.link_id
    JOIN identity_account guardian ON guardian.id=l.guardian_id AND guardian.email_verified
    JOIN privacy_person p ON p.id=l.person_id
    JOIN reservation r ON (g.reservation_id IS NULL OR r.id=g.reservation_id) AND r.congregation_id=l.congregation_id
    JOIN membership m ON m.account_id=g.companion_id AND m.congregation_id=l.congregation_id
    JOIN identity_account a ON a.id=m.account_id AND a.email_verified
    JOIN privacy_person adult ON adult.account_id=a.id AND adult.age_band='ADULT'
    WHERE ${dependent ? 'p.id' : 'p.account_id'}=$1 AND r.id=$2 AND m.status='ACTIVE' AND r.cancelled_at IS NULL
      AND g.revoked_at IS NULL AND l.verified_at IS NOT NULL AND l.revoked_at IS NULL
      AND (r.responsible_account_id=g.companion_id OR EXISTS
        (SELECT 1 FROM reservation_participation rp WHERE rp.reservation_id=r.id AND rp.account_id=g.companion_id))`,
    [account, reservation],
  );
  return Boolean(result.rowCount);
}

export async function suspendUncovered(
  client: PoolClient,
  congregation: string,
  reservation?: string,
) {
  const rows = (
    await client.query(
      `SELECT rp.account_id,r.id,r.responsible_account_id,p.id AS person_id
    FROM reservation_participation rp JOIN reservation r ON r.id=rp.reservation_id
    JOIN privacy_person p ON (p.account_id=rp.account_id OR p.id=rp.dependent_id) AND p.age_band<>'ADULT'
    WHERE r.congregation_id=$1 AND r.cancelled_at IS NULL AND r.ends_at>now()
    AND ($2::uuid IS NULL OR r.id=$2)`,
      [congregation, reservation ?? null],
    )
  ).rows;
  for (const row of rows) {
    if (
      await hasCoverage(
        client,
        row.account_id ?? row.person_id,
        row.id,
        !row.account_id,
      )
    )
      continue;
    const removed = await client.query(
      'DELETE FROM reservation_participation WHERE reservation_id=$1 AND (account_id=$2 OR dependent_id=$3) RETURNING joined_at',
      [row.id, row.account_id, row.account_id ? null : row.person_id],
    );
    if (!removed.rowCount) continue;
    await client.query(
      'UPDATE reservation_attendance SET ends_at=greatest(starts_at,now()) WHERE reservation_id=$1 AND (account_id=$2 OR dependent_id=$3) AND ends_at>now()',
      [row.id, row.account_id, row.account_id ? null : row.person_id],
    );
    const guardians = (
      await client.query(
        'SELECT guardian_id FROM guardian_link WHERE person_id=$1 AND congregation_id=$2 AND revoked_at IS NULL AND verified_at IS NOT NULL',
        [row.person_id, congregation],
      )
    ).rows;
    await notice(
      client,
      congregation,
      [
        row.responsible_account_id,
        ...guardians.map((g) => g.guardian_id),
        ...(await alertRecipients(client, congregation)),
      ],
      `coverage:${row.id}:${row.person_id}:${removed.rows[0].joined_at.getTime()}`,
      'Participação suspensa por falta de acompanhamento autorizado. Revise a designação.',
      new Date(),
      row.id,
    );
  }
}

export function shortName(name: string | null) {
  if (!name) return null;
  const parts = name.trim().split(/\s+/);
  return parts.length === 1
    ? parts[0]
    : parts[0] + ' ' + Array.from(parts.at(-1)!)[0] + '.';
}
