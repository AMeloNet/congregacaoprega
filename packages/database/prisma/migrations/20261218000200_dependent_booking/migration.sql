BEGIN;

-- Positions belong to the reservation. Each participant is either an account
-- or a local dependent, never the guardian acting on the child's behalf.
ALTER TABLE reservation_participation
  DROP CONSTRAINT reservation_participation_pkey,
  ADD CONSTRAINT reservation_participation_position_key PRIMARY KEY USING INDEX reservation_participation_position_key;
ALTER TABLE reservation_participation ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN dependent_id uuid REFERENCES privacy_person(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT participation_subject CHECK (num_nonnulls(account_id,dependent_id)=1);
CREATE UNIQUE INDEX participation_account_key ON reservation_participation(reservation_id,account_id);
CREATE UNIQUE INDEX participation_dependent_key ON reservation_participation(reservation_id,dependent_id);

ALTER TABLE reservation_attendance ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN dependent_id uuid REFERENCES privacy_person(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT attendance_subject CHECK (num_nonnulls(account_id,dependent_id)=1);
CREATE INDEX attendance_dependent_interval ON reservation_attendance(dependent_id,starts_at,ends_at);

ALTER TABLE reservation_invitation ALTER COLUMN recipient_account_id DROP NOT NULL,
  ADD COLUMN dependent_id uuid REFERENCES privacy_person(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT invitation_subject CHECK (num_nonnulls(recipient_account_id,dependent_id)=1);
CREATE UNIQUE INDEX invitation_pending_dependent ON reservation_invitation(reservation_id,dependent_id) WHERE state='pending';
CREATE INDEX invitation_dependent_expiry ON reservation_invitation(dependent_id,expires_at);
COMMIT;
