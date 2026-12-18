BEGIN;

-- Only accounts already present at migration time retain transitional access.
ALTER TABLE identity_account ADD COLUMN legacy_access boolean NOT NULL DEFAULT false;
UPDATE identity_account SET legacy_access = true;

ALTER TABLE publisher_registration
  DROP CONSTRAINT publisher_registration_phone_check,
  ADD CONSTRAINT publisher_registration_phone_check CHECK (phone = '' OR length(trim(phone)) BETWEEN 8 AND 30);

ALTER TABLE publisher_profile ADD COLUMN share_phone boolean NOT NULL DEFAULT false;

CREATE TABLE privacy_person (
  id uuid PRIMARY KEY,
  account_id uuid REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  congregation_id uuid REFERENCES congregation(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  dependent_name varchar(120),
  age_band text NOT NULL CHECK (age_band IN ('UNDER_12','12_15','16_17','ADULT')),
  majority_month varchar(7),
  verified_by uuid NOT NULL REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  verified_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  method text NOT NULL CHECK (method IN ('IN_PERSON','VERIFIED_RECORD')),
  CHECK ((age_band='ADULT' AND majority_month IS NULL) OR
         (age_band<>'ADULT' AND majority_month IS NOT NULL AND majority_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')),
  CHECK ((age_band='UNDER_12' AND account_id IS NULL AND congregation_id IS NOT NULL
          AND dependent_name IS NOT NULL AND length(trim(dependent_name))>0) OR
         (age_band<>'UNDER_12' AND account_id IS NOT NULL AND congregation_id IS NULL AND dependent_name IS NULL))
);
CREATE UNIQUE INDEX privacy_person_account_id_key ON privacy_person(account_id);

CREATE TABLE guardian_link (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES privacy_person(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  congregation_id uuid NOT NULL REFERENCES congregation(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  guardian_id uuid NOT NULL REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  requested_by uuid NOT NULL REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  requested_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmed_at timestamptz(6),
  verified_at timestamptz(6),
  verified_by uuid REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  method text CHECK (method IN ('IN_PERSON','VERIFIED_RECORD')),
  revoked_at timestamptz(6),
  revoked_by uuid REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK ((verified_at IS NULL AND verified_by IS NULL AND method IS NULL) OR
         (confirmed_at IS NOT NULL AND verified_at IS NOT NULL AND verified_by IS NOT NULL AND method IS NOT NULL AND verified_by<>guardian_id)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX guardian_link_active_key ON guardian_link(person_id, congregation_id, guardian_id) WHERE revoked_at IS NULL;
CREATE INDEX guardian_link_guardian_id_idx ON guardian_link(guardian_id);

CREATE TABLE participation_grant (
  id uuid PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES guardian_link(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  companion_id uuid NOT NULL REFERENCES identity_account(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reservation_id uuid NOT NULL REFERENCES reservation(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  granted_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at timestamptz(6)
);
CREATE UNIQUE INDEX participation_grant_active_key ON participation_grant(link_id,reservation_id,companion_id) WHERE revoked_at IS NULL;
CREATE INDEX participation_grant_reservation_id_idx ON participation_grant(reservation_id);
COMMIT;
