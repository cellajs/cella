-- review:reviewed by:flipvanhaaren (2026-12-16, f231d5dd)
-- A folder after the baseline, such as `<timestamp>_squash_reconcile/migration.sql`: the template's own. Each line renames
-- what a database migrated before the squash kept, and changes nothing in one built from the baseline. Keep the lines
-- `compare.sql` shows for the app, and add one for every other difference it shows.

-- A database migrated before the squash kept these names and defaults from renames since; the baseline creates the
-- current ones. A database built from the baseline changes nothing here.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.identities'::regclass AND conname = 'oauth_accounts_pkey') THEN
    ALTER TABLE identities RENAME CONSTRAINT oauth_accounts_pkey TO identities_pkey;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.identities'::regclass AND conname = 'oauth_accounts_user_id_users_id_fkey') THEN
    ALTER TABLE identities RENAME CONSTRAINT oauth_accounts_user_id_users_id_fkey TO identities_user_id_users_id_fkey;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.tokens'::regclass AND conname = 'tokens_oauth_account_id_oauth_accounts_id_fkey') THEN
    ALTER TABLE tokens RENAME CONSTRAINT tokens_oauth_account_id_oauth_accounts_id_fkey TO tokens_identity_id_identities_id_fkey;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE organizations ALTER COLUMN language_codes SET DEFAULT '["en"]'::jsonb;--> statement-breakpoint
ALTER TABLE tenants ALTER COLUMN auth_methods SET DEFAULT '[]'::jsonb;
