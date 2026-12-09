ALTER TABLE "activities" RENAME COLUMN "category" TO "kind";--> statement-breakpoint
ALTER TABLE "devices" RENAME COLUMN "mailed_at" TO "emailed_at";--> statement-breakpoint
ALTER TABLE "sessions" RENAME COLUMN "auth_strategy" TO "auth_method";--> statement-breakpoint
ALTER TABLE "tokens" RENAME COLUMN "auth_strategy" TO "auth_method";--> statement-breakpoint
ALTER TABLE "bundles" RENAME COLUMN "scope" TO "channel";--> statement-breakpoint
ALTER TABLE "invitations" RENAME COLUMN "mailed_at" TO "emailed_at";--> statement-breakpoint
ALTER TABLE "notifications" RENAME COLUMN "mailed_at" TO "emailed_at";--> statement-breakpoint
ALTER TABLE "requests" RENAME COLUMN "mailed_at" TO "emailed_at";--> statement-breakpoint
ALTER TABLE "tenants" RENAME COLUMN "auth_strategies" TO "auth_methods";--> statement-breakpoint
ALTER TABLE "emails" RENAME COLUMN "verified_at" TO "proven_at";--> statement-breakpoint
ALTER TABLE "emails" RENAME COLUMN "last_verified_via" TO "last_proven_via";--> statement-breakpoint
ALTER TABLE "emails" RENAME COLUMN "last_verified_at" TO "last_proven_at";--> statement-breakpoint
ALTER TABLE "identities" RENAME COLUMN "verified_at" TO "proven_at";--> statement-breakpoint
ALTER INDEX "devices_user_id_mailed_at_idx" RENAME TO "devices_user_id_emailed_at_idx";--> statement-breakpoint
ALTER TABLE "bundles" ALTER COLUMN "status" SET DEFAULT 'pending';--> statement-breakpoint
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
WHERE "type" = 'Grant' AND "payload" -> 'authStrategy' IS NOT NULL;
