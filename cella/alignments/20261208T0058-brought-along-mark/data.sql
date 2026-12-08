-- After the generated `ALTER TABLE "memberships" ADD COLUMN "brought_along" ...`, with the organization roles some
-- channel's `organizationRoles` names other than the organization's most privileged: raak 'participant', projectcampus 'guest'.
UPDATE "memberships" SET "brought_along" = true WHERE "channel_type" = 'organization' AND "role" = ANY(ARRAY['<role>']::varchar[]);
