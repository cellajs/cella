ALTER TABLE "lti_contexts" DROP COLUMN "types";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP COLUMN "custom";--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_kind_check", ADD CONSTRAINT "connections_kind_check" CHECK (("kind" = 'sso' AND "federation" IS NOT NULL) OR ("kind" = 'lti' AND "issuer" IS NOT NULL AND "private_jwk" IS NOT NULL AND ("client_id" IS NOT NULL OR "status" = 'pending')));