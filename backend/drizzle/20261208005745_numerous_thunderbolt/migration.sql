ALTER TABLE "memberships" ADD COLUMN "brought_along" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Hand-written: an organization membership at a role some channel's `organizationRoles` names, other than the organization's most privileged, ended with its holder's last membership below, and keeps that end as brought along. The template's channels name no role.
UPDATE "memberships" SET "brought_along" = true WHERE "channel_type" = 'organization' AND "role" = ANY(ARRAY[]::varchar[]);
