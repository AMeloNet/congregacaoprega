BEGIN;

ALTER TABLE access_invitation_mail
  ALTER COLUMN next_attempt_at SET DEFAULT CURRENT_TIMESTAMP,
  DROP CONSTRAINT access_invitation_mail_provider_id_key;

CREATE UNIQUE INDEX access_invitation_mail_provider_id_key
  ON access_invitation_mail(provider_id);

COMMIT;
