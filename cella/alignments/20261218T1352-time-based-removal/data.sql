-- review:unreviewed
-- Once per channel table below the organization, after its "expires_at" column is added: a channel archived before
-- the upgrade ends "archivedChannelDays" after the migration runs. Replace <table> and the days with the app's own.
UPDATE "<table>" SET "expires_at" = now() + interval '730 days' WHERE "archived" AND "expires_at" IS NULL;
