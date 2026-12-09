-- After the generated statements: the column and index renames, and the bundles status default.

-- A bundle no volume has started is `pending`, and each volume names its `status`.
UPDATE "bundles" SET "status" = 'pending' WHERE "status" = 'draft';--> statement-breakpoint
UPDATE "bundles" b
SET "volumes" = (
  SELECT jsonb_agg((e.v - 'state') || jsonb_build_object('status', e.v -> 'state') ORDER BY e.i)
  FROM jsonb_array_elements(b."volumes") WITH ORDINALITY e(v, i)
)
WHERE jsonb_path_exists(b."volumes", '$[*].state');--> statement-breakpoint

-- A service account's actor kind is `service_account`. `kind` is immutable, so the trigger steps aside.
ALTER TABLE "actors" DISABLE TRIGGER "actors_immutable_keys_trigger";--> statement-breakpoint
UPDATE "actors" SET "kind" = 'service_account' WHERE "kind" = 'service';--> statement-breakpoint
ALTER TABLE "actors" ENABLE TRIGGER "actors_immutable_keys_trigger";--> statement-breakpoint

-- The token kind `confirm-mfa` is `mfa-challenge` and its cookie has a new name: a live challenge ends, and its holder signs in again.
DELETE FROM "tokens" WHERE "kind" = 'confirm-mfa';--> statement-breakpoint

-- A grant's stamped sign-in names its method `authMethod`.
UPDATE "oidc_payloads"
SET "payload" = ("payload" - 'authStrategy') || jsonb_build_object('authMethod', "payload" -> 'authStrategy')
WHERE "type" = 'Grant' AND "payload" -> 'authStrategy' IS NOT NULL;--> statement-breakpoint
