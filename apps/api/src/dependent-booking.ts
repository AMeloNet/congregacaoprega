import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { hasCoverage } from './privacy-access.js';
import {
  alertRecipients,
  expireInvitations,
  guardians,
  notice,
  recordReservationEvent,
} from './reservation-groups.js';
import {
  assertPublishedMonths,
  unavailable,
} from './reservation-validation.js';
import { confirmParticipant } from './reservations.service.js';

export const dependentActions = [
  'preview',
  'join',
  'accept',
  'decline',
  'leave',
];

// Caller holds the congregation and verified guardian link locks. A child
// profile is local, so all changes to its agenda serialize on this lock.
export async function dependentBooking(
  client: PoolClient,
  actor: string,
  group: string,
  person: string,
  action: string,
  data: Record<string, string>,
) {
  const now = new Date();
  const response = action === 'accept' || action === 'decline';
  const r = (
    await client.query(
      `SELECT r.*,c.timezone,pt.name AS point
 FROM reservation r JOIN congregation c ON c.id=r.congregation_id
 JOIN preaching_point pt ON pt.id=r.point_id
 JOIN privacy_person p ON p.congregation_id=c.id AND p.account_id IS NULL AND p.id=$2
 WHERE c.id=$1 AND r.cancelled_at IS NULL AND r.ends_at>$4 AND r.id=${
   response
     ? "(SELECT reservation_id FROM reservation_invitation WHERE dependent_id=p.id AND id=$3 AND state='pending' AND expires_at>$4)"
     : '$3'
 }`,
      [group, person, response ? data.invitationId : data.reservationId, now],
    )
  ).rows[0];
  if (!r) throw new NotFoundException();
  if (
    !response &&
    action !== 'leave' &&
    !(await hasCoverage(client, person, r.id, true))
  )
    throw new NotFoundException();
  const participants = await guardians(client, group, [person]);
  if (!participants.includes(actor)) throw new ForbiddenException();
  if (
    action === 'leave' &&
    !(
      await client.query(
        'SELECT 1 FROM reservation_participation WHERE reservation_id=$1 AND dependent_id=$2',
        [r.id, person],
      )
    ).rowCount
  )
    throw new NotFoundException();
  await assertPublishedMonths(
    client,
    group,
    r.timezone,
    r.starts_at,
    r.ends_at,
    now,
  );
  if (action === 'preview' || action === 'join') {
    const existing = await client.query(
      'SELECT position FROM reservation_participation WHERE reservation_id=$1 AND dependent_id=$2',
      [r.id, person],
    );
    if (existing.rowCount) throw unavailable('participação já confirmada.');
  }
  if (action === 'preview')
    return {
      date: r.local_date,
      hour: r.start_hour,
      duration: r.duration,
      point: r.point,
    };
  await expireInvitations(client, r.id, now);
  let position: number;
  if (action === 'leave') {
    const removed = await client.query(
      'DELETE FROM reservation_participation WHERE reservation_id=$1 AND dependent_id=$2 RETURNING position,joined_at',
      [r.id, person],
    );
    position = removed.rows[0].position;
    await client.query(
      'UPDATE reservation_attendance SET ends_at=greatest(starts_at,$3) WHERE reservation_id=$1 AND dependent_id=$2 AND ends_at>$3',
      [r.id, person, now],
    );
    await notice(
      client,
      group,
      [
        r.responsible_account_id,
        ...participants,
        ...(await alertRecipients(client, group)),
      ],
      'leave:' +
        r.id +
        ':' +
        person +
        ':' +
        removed.rows[0].joined_at.getTime(),
      'Participação retirada. A posição foi liberada.',
      now,
      r.id,
    );
  } else {
    const invite = response
      ? (
          await client.query(
            "SELECT id,position FROM reservation_invitation WHERE id=$1 AND dependent_id=$2 AND state='pending' AND expires_at>$3",
            [data.invitationId, person, now],
          )
        ).rows[0]
      : undefined;
    if (response && !invite) throw unavailable('convite encerrado.');
    if (action === 'decline') {
      position = invite.position;
      await notice(
        client,
        group,
        [r.responsible_account_id, ...participants],
        'invitation-declined:' + invite.id,
        'Convite recusado. A posição foi liberada.',
        now,
        r.id,
      );
    } else {
      const confirmation = await confirmParticipant(
        client,
        person,
        group,
        r,
        r.timezone,
        now,
        invite,
        false,
        true,
      );
      position = confirmation.position;
      const conflicts = await client.query(
        `UPDATE reservation_invitation i SET state='declined',completed_at=$2
 FROM reservation other WHERE other.id=i.reservation_id AND other.congregation_id=$3
 AND i.dependent_id=$1 AND i.reservation_id<>$4 AND i.state='pending' AND i.expires_at>$2
 AND other.cancelled_at IS NULL AND other.starts_at<$5 AND other.ends_at>$6 RETURNING i.id,other.responsible_account_id,i.reservation_id`,
        [person, now, group, r.id, r.ends_at, confirmation.startsAt],
      );
      for (const other of conflicts.rows)
        await notice(
          client,
          group,
          [other.responsible_account_id, ...participants],
          'invitation-declined:' + other.id,
          'Convite recusado por conflito de horário.',
          now,
          other.reservation_id,
        );
    }
    if (invite)
      await client.query(
        'UPDATE reservation_invitation SET state=$2,completed_at=$3 WHERE id=$1',
        [invite.id, action === 'accept' ? 'accepted' : 'declined', now],
      );
  }
  await recordReservationEvent(
    client,
    r.id,
    actor,
    (
      {
        accept: 'invitation-accepted',
        decline: 'invitation-declined',
        leave: 'participant-left',
        join: 'joined',
      } as Record<string, string>
    )[action]!,
    {},
    { position },
  );
  return { reservationId: r.id, position };
}
