-- review:unreviewed
-- In the generated migration, before the "tokens_invitation_check" constraint: a system invitation link holds no
-- membership invitation, and no sign-up reads it anymore.
DELETE FROM "tokens" WHERE "kind" = 'invitation' AND "invitation_id" IS NULL;
