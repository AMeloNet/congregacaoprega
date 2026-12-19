BEGIN;

-- Keep previous verification evidence, but collect neither method nor month going forward.
ALTER TABLE privacy_person
  DROP CONSTRAINT privacy_person_age_band_check,
  DROP CONSTRAINT privacy_person_check,
  DROP CONSTRAINT privacy_person_check1,
  ALTER COLUMN method DROP NOT NULL;

UPDATE privacy_person SET age_band='MINOR' WHERE age_band<>'ADULT';

ALTER TABLE privacy_person
  ADD CONSTRAINT privacy_person_age_band_check CHECK (age_band IN ('MINOR','ADULT')),
  ADD CONSTRAINT privacy_person_month_check CHECK (majority_month IS NULL OR
    (age_band='MINOR' AND majority_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')),
  ADD CONSTRAINT privacy_person_profile_check CHECK (
    (account_id IS NOT NULL AND congregation_id IS NULL AND dependent_name IS NULL) OR
    (age_band='MINOR' AND account_id IS NULL AND congregation_id IS NOT NULL
      AND dependent_name IS NOT NULL AND length(trim(dependent_name))>0));

-- Previously pending links still need an explicit decision by a local administrator.
ALTER TABLE guardian_link DROP CONSTRAINT guardian_link_check,
  ADD CONSTRAINT guardian_link_verification_check CHECK (
    (verified_at IS NULL AND verified_by IS NULL AND method IS NULL) OR
    (verified_at IS NOT NULL AND verified_by IS NOT NULL AND verified_by<>guardian_id));

-- A NULL reservation is an explicit standing authorization. Never widen existing grants.
ALTER TABLE participation_grant ALTER COLUMN reservation_id DROP NOT NULL;
CREATE UNIQUE INDEX participation_grant_standing_key ON participation_grant(link_id,companion_id)
  WHERE reservation_id IS NULL AND revoked_at IS NULL;

COMMIT;
