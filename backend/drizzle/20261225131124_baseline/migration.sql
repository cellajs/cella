-- Baseline of 20261224083659_data_model_after_one_id: a database that applied that folder records this migration as applied.
CREATE TABLE "activities" (
	"id" varchar(50) PRIMARY KEY,
	"actor_id" uuid,
	"entity_type" varchar,
	"resource_type" varchar,
	"action" varchar,
	"table_name" varchar(255),
	"type" varchar NOT NULL,
	"subject_id" varchar(50),
	"organization_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_fields" jsonb,
	"stx" jsonb,
	"kind" varchar NOT NULL,
	"outcome" varchar NOT NULL,
	"source" varchar NOT NULL,
	"proof_type" varchar,
	"proof_id" varchar(50),
	"request_id" uuid,
	"trace_id" varchar(32),
	"source_details" jsonb,
	"changes" jsonb,
	"details" jsonb,
	CONSTRAINT "activities_entity_type_check" CHECK ("entity_type" IN ('user', 'organization', 'attachment', 'bundle')),
	CONSTRAINT "activities_resource_type_check" CHECK ("resource_type" IN ('submission', 'membership', 'invitation', 'tenant', 'system_role', 'service_account', 'api_key', 'oauth_client')),
	CONSTRAINT "activities_action_check" CHECK ("action" IN ('create', 'update', 'delete')),
	CONSTRAINT "activities_kind_check" CHECK ("kind" IN ('content', 'access', 'admin', 'auth')),
	CONSTRAINT "activities_outcome_check" CHECK ("outcome" IN ('success', 'denied', 'failed')),
	CONSTRAINT "activities_source_check" CHECK ("source" IN ('request', 'job', 'none', 'legacy')),
	CONSTRAINT "activities_proof_type_check" CHECK ("proof_type" IN ('session', 'api_key', 'access_token'))
);
--> statement-breakpoint
CREATE TABLE "active_days" (
	"user_id" uuid,
	"organization_id" uuid,
	"last_day" date NOT NULL,
	"previous_day" date,
	CONSTRAINT "active_days_pkey" PRIMARY KEY("user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "actors" (
	"id" uuid PRIMARY KEY,
	"kind" varchar NOT NULL,
	"bindings_version" uuid DEFAULT gen_random_uuid() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"last_active_day" date,
	"previous_active_day" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actors_kind_check" CHECK ("kind" IN ('user', 'service_account'))
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY,
	"entity_type" varchar DEFAULT 'attachment' NOT NULL,
	"name" varchar(255) DEFAULT 'New attachment' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	"stx" jsonb NOT NULL,
	"description" varchar(1000000) DEFAULT '',
	"keywords" varchar(1000000) DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"seq" bigint DEFAULT -random(1, 9007199254740990) NOT NULL,
	"link_code" varchar(14) DEFAULT (((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 10)::text || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1)) NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"shared_by" uuid,
	"share_ends_at" timestamp with time zone,
	"public_bucket" boolean DEFAULT false NOT NULL,
	"bucket_name" varchar(255) NOT NULL,
	"group_id" uuid,
	"filename" varchar(255) NOT NULL,
	"content_type" varchar(255) NOT NULL,
	"converted_content_type" varchar(255),
	"size" bigint NOT NULL,
	"keys" jsonb NOT NULL,
	"link_card" jsonb,
	"file_replaced_at" timestamp with time zone,
	"file_replaced_by" uuid,
	"published_at" timestamp with time zone,
	"organization_id" uuid NOT NULL,
	CONSTRAINT "attachments_entity_type_check" CHECK ("entity_type" IN ('attachment'))
);
--> statement-breakpoint
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "devices" (
	"user_id" uuid,
	"device_id_hash" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sign_in_at" timestamp with time zone NOT NULL,
	"emailed_at" timestamp with time zone,
	"push_subscription" jsonb,
	CONSTRAINT "devices_pkey" PRIMARY KEY("user_id","device_id_hash")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY,
	"secret_hash" varchar(255) NOT NULL,
	"kind" varchar DEFAULT 'regular' NOT NULL,
	"user_id" uuid NOT NULL,
	"device_name" varchar(255),
	"device_type" varchar DEFAULT 'desktop' NOT NULL,
	"device_os" varchar(255),
	"device_os_version" varchar(255),
	"browser" varchar(255),
	"auth_method" varchar NOT NULL,
	"connection_id" uuid,
	"ip_hash" varchar(64),
	"ip_subnet_hash" varchar(64),
	"ip_region_code" varchar(2),
	"ip_asn" integer,
	"ip_asn_name" varchar(255),
	"device_id_hash" varchar(64),
	"browser_key_hash" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revocation_reason" varchar,
	"stepped_up_at" timestamp with time zone,
	"stepped_up_via" varchar,
	"stepped_up_secret_hash" varchar(255),
	CONSTRAINT "sessions_kind_check" CHECK ("kind" IN ('regular', 'mfa')),
	CONSTRAINT "sessions_device_type_check" CHECK ("device_type" IN ('desktop', 'mobile')),
	CONSTRAINT "sessions_auth_method_check" CHECK ("auth_method" IN ('passkey', 'magic', 'anonymous', 'lti', 'surfconext')),
	CONSTRAINT "sessions_revocation_reason_check" CHECK ("revocation_reason" IN ('sign_out', 'other_session', 'mfa_enabled', 'admin_revoke', 'session_cap', 'replaced', 'iframe_closed')),
	CONSTRAINT "sessions_stepped_up_via_check" CHECK ("stepped_up_via" IN ('passkey', 'totp', 'email', 'sso')),
	CONSTRAINT "sessions_revoked_reason_check" CHECK (("revoked_at" IS NULL) = ("revocation_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"id" uuid PRIMARY KEY,
	"secret_hash" varchar(255) NOT NULL,
	"single_use_token" varchar(255),
	"kind" varchar NOT NULL,
	"email" varchar(255),
	"organization_id" uuid,
	"user_id" uuid,
	"invitation_id" uuid,
	"followed_invitation_id" uuid,
	"redirect_path" varchar(255),
	"session_id" uuid,
	"auth_method" varchar,
	"connection_id" uuid,
	"lti_resource_link_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"redeemed_at" timestamp with time zone,
	CONSTRAINT "tokens_kind_check" CHECK ("kind" IN ('invitation', 'magic', 'mfa-challenge', 'sso-add-identity', 'step-up', 'lti-registration', 'lti-tool-registration', 'lti-launch', 'lti-nonce', 'lti-handoff')),
	CONSTRAINT "tokens_auth_method_check" CHECK ("auth_method" IN ('passkey', 'magic', 'anonymous', 'lti', 'surfconext')),
	CONSTRAINT "tokens_subject_check" CHECK (("email" IS NULL) <> ("organization_id" IS NULL)),
	CONSTRAINT "tokens_invitation_check" CHECK ("kind" <> 'invitation' OR "invitation_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "lti_context_memberships" (
	"context_id" uuid,
	"membership_id" uuid,
	"listed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "lti_context_memberships_pkey" PRIMARY KEY("context_id","membership_id")
);
--> statement-breakpoint
CREATE TABLE "lti_contexts" (
	"id" uuid PRIMARY KEY,
	"organization_id" uuid NOT NULL,
	"issuer" varchar(255) NOT NULL,
	"connection_id" uuid,
	"context_id" varchar(255) NOT NULL,
	"label" varchar(255),
	"title" varchar(255),
	"channel_type" varchar NOT NULL,
	"channel_id" uuid NOT NULL,
	"memberships_url" varchar(2048),
	"import_ran_at" timestamp with time zone,
	"import_found_count" integer,
	"import_issue" varchar,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "lti_contexts_channel_type_check" CHECK ("channel_type" IN ('organization')),
	CONSTRAINT "lti_contexts_import_issue_check" CHECK ("import_issue" IN ('register_again', 'address_rejected', 'scope_not_granted', 'token_rejected', 'members_rejected', 'retrying', 'failed', 'too_many_members', 'unreadable_members', 'member_limit', 'no_role', 'inactive')),
	CONSTRAINT "lti_contexts_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"))
);
--> statement-breakpoint
CREATE TABLE "passkey_challenges" (
	"id" uuid PRIMARY KEY,
	"challenge_hash" varchar(64) NOT NULL,
	"purpose" varchar NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "passkey_challenges_purpose_check" CHECK ("purpose" IN ('registration', 'authentication', 'mfa', 'step-up'))
);
--> statement-breakpoint
CREATE TABLE "passkeys" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"credential_id" varchar(2048) NOT NULL,
	"public_key" varchar(2048) NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" varchar(255)[],
	"device_name" varchar(255),
	"device_type" varchar DEFAULT 'desktop' NOT NULL,
	"device_os" varchar(255),
	"browser" varchar(255),
	"name_on_device" varchar(255) NOT NULL,
	"aaguid" varchar(36),
	"attestation_format" varchar(255),
	"backup_eligible" boolean,
	"backup_state" boolean,
	"user_handle" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "passkeys_device_type_check" CHECK ("device_type" IN ('desktop', 'mobile'))
);
--> statement-breakpoint
CREATE TABLE "totps" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"secret" varchar(255) NOT NULL,
	"last_used_step" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bundles" (
	"id" uuid PRIMARY KEY,
	"entity_type" varchar DEFAULT 'bundle' NOT NULL,
	"name" varchar(255) DEFAULT 'New bundle' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	"stx" jsonb NOT NULL,
	"description" varchar(1000000) DEFAULT '',
	"keywords" varchar(1000000) DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"seq" bigint DEFAULT -random(1, 9007199254740990) NOT NULL,
	"link_code" varchar(14) DEFAULT (((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 10)::text || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1) || substr('0123456789abcdefghijklmnopqrstuvwxyz', ((('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint) % 36)::int + 1, 1)) NOT NULL,
	"status" varchar DEFAULT 'building' NOT NULL,
	"channel" jsonb NOT NULL,
	"volumes" jsonb NOT NULL,
	"assemblies" jsonb DEFAULT '{}' NOT NULL,
	"bucket_name" varchar(255) NOT NULL,
	"keys" jsonb DEFAULT '{}' NOT NULL,
	"file_count" integer DEFAULT 0 NOT NULL,
	"files_missing" integer DEFAULT 0 NOT NULL,
	"total_bytes" bigint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"organization_id" uuid NOT NULL,
	CONSTRAINT "bundles_entity_type_check" CHECK ("entity_type" IN ('bundle')),
	CONSTRAINT "bundles_status_check" CHECK ("status" IN ('building', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY,
	"organization_id" uuid NOT NULL,
	"kind" varchar DEFAULT 'sso' NOT NULL,
	"federation" varchar(255),
	"issuer" varchar(255),
	"client_id" varchar(255),
	"claim_values" varchar(255)[] DEFAULT '{}'::varchar(255)[] NOT NULL,
	"name" varchar(255) NOT NULL,
	"status" varchar DEFAULT 'pending' NOT NULL,
	"jit_provisioning" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}' NOT NULL,
	"private_jwk" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "connections_status_check" CHECK ("status" IN ('pending', 'active', 'disabled')),
	CONSTRAINT "connections_kind_check" CHECK (("kind" = 'sso' AND "federation" IS NOT NULL) OR ("kind" = 'lti' AND "issuer" IS NOT NULL AND "private_jwk" IS NOT NULL AND ("client_id" IS NOT NULL OR "status" = 'pending')))
);
--> statement-breakpoint
CREATE TABLE "channel_counters" (
	"channel_id" uuid PRIMARY KEY,
	"counts" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deleted_storage" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "deleted_storage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"entity_type" varchar(50) NOT NULL,
	"entity_id" uuid NOT NULL,
	"organization_id" uuid,
	"storage" jsonb DEFAULT '{}' NOT NULL,
	"replaced" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_counters" (
	"product_id" uuid PRIMARY KEY,
	"view_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_bulk_writes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"label" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" varchar NOT NULL,
	"position_from" varchar(255),
	"error" text,
	"xid" bigint,
	"discarded_changes" jsonb,
	"unrecorded_from" timestamp with time zone,
	"unrecorded_until" timestamp with time zone,
	"corrections" jsonb DEFAULT '[]' NOT NULL,
	"generation" integer NOT NULL,
	CONSTRAINT "sync_incidents_reason_check" CHECK ("reason" IN ('requested', 'lost_slot', 'lost_counters', 'wrong_counters', 'interrupted', 'bulk_write'))
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"id" varchar(255) PRIMARY KEY DEFAULT 'sync',
	"generation" integer DEFAULT 1 NOT NULL,
	"requested" varchar,
	"responded_at" timestamp with time zone,
	"fence" jsonb,
	CONSTRAINT "sync_state_requested_check" CHECK ("requested" IN ('verify', 'rebuild'))
);
--> statement-breakpoint
CREATE TABLE "lti_installations" (
	"service_account_id" uuid PRIMARY KEY,
	"released_fields" varchar[] DEFAULT '{}'::varchar[] NOT NULL,
	"granted_scopes" varchar[] DEFAULT '{}'::varchar[] NOT NULL,
	"channel_types" varchar[] DEFAULT '{}'::varchar[] NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "lti_installations_released_fields_check" CHECK ("released_fields" <@ ARRAY['name', 'email', 'picture']::varchar[]),
	CONSTRAINT "lti_installations_channel_types_check" CHECK ("channel_types" <@ ARRAY['organization']::varchar[]),
	CONSTRAINT "lti_installations_granted_scopes_check" CHECK ("granted_scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[])
);
--> statement-breakpoint
CREATE TABLE "lti_resource_links" (
	"id" uuid PRIMARY KEY,
	"organization_id" uuid NOT NULL,
	"channel_type" varchar NOT NULL,
	"channel_id" uuid NOT NULL,
	"installation_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"audience" varchar DEFAULT 'members' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "lti_resource_links_channel_type_check" CHECK ("channel_type" IN ('organization')),
	CONSTRAINT "lti_resource_links_audience_check" CHECK ("audience" IN ('members', 'editors')),
	CONSTRAINT "lti_resource_links_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"))
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	"id" uuid PRIMARY KEY,
	"channel_type" varchar NOT NULL,
	"channel_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"user_id" uuid,
	"role" varchar NOT NULL,
	"status" varchar DEFAULT 'pending' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"declined_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"organization_id" uuid NOT NULL,
	CONSTRAINT "invitations_organization_email_ctx" UNIQUE("organization_id","email","channel_id"),
	CONSTRAINT "invitations_channel_type_check" CHECK ("channel_type" IN ('organization')),
	CONSTRAINT "invitations_status_check" CHECK ("status" IN ('draft', 'pending', 'declined')),
	CONSTRAINT "invitations_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id")),
	CONSTRAINT "invitations_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')))
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY,
	"channel_type" varchar NOT NULL,
	"channel_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" varchar NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"display_order" double precision NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "memberships_unique_channel" UNIQUE("organization_id","user_id","channel_id"),
	CONSTRAINT "memberships_channel_type_check" CHECK ("channel_type" IN ('organization')),
	CONSTRAINT "memberships_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id")),
	CONSTRAINT "memberships_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')))
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid PRIMARY KEY,
	"mention_emails" boolean DEFAULT true NOT NULL,
	"comment_emails" boolean DEFAULT false NOT NULL,
	"digest" varchar DEFAULT 'weekly' NOT NULL,
	"last_digest_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "notification_preferences_digest_check" CHECK ("digest" IN ('off', 'daily', 'weekly'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"actor_id" uuid,
	"kind" varchar NOT NULL,
	"product_type" varchar NOT NULL,
	"subject_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"channel_type" varchar NOT NULL,
	"organization_id" uuid NOT NULL,
	"activity_id" varchar(50) NOT NULL,
	"read_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	CONSTRAINT "notifications_kind_check" CHECK ("kind" IN ('mention', 'comment', 'reply', 'bundle.ready', 'bundle.failed')),
	CONSTRAINT "notifications_product_type_check" CHECK ("product_type" IN ('attachment', 'bundle')),
	CONSTRAINT "notifications_channel_type_check" CHECK ("channel_type" IN ('organization'))
);
--> statement-breakpoint
CREATE TABLE "oauth_clients" (
	"id" varchar(255) PRIMARY KEY,
	"name" varchar(255) NOT NULL,
	"secret_hash" varchar(255),
	"redirect_uris" jsonb DEFAULT '[]' NOT NULL,
	"logo_uri" varchar(2048),
	"organization_id" uuid,
	"jwks_uri" varchar(2048),
	"initiate_login_uri" varchar(2048),
	"lti_tool_config" jsonb,
	"requested_scopes" varchar[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "oauth_clients_requested_scopes_check" CHECK ("requested_scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[]),
	CONSTRAINT "oauth_clients_lti_check" CHECK (("lti_tool_config" IS NULL) = ("initiate_login_uri" IS NULL) AND ("lti_tool_config" IS NULL OR "jwks_uri" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "oidc_payloads" (
	"id" varchar(255),
	"type" varchar(64),
	"payload" jsonb NOT NULL,
	"grant_id" varchar(255),
	"account_id" varchar(255),
	"uid" varchar(255),
	"expires_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oidc_payloads_pkey" PRIMARY KEY("type","id")
);
--> statement-breakpoint
CREATE TABLE "signing_keys" (
	"id" varchar(255) PRIMARY KEY,
	"alg" varchar(16) DEFAULT 'RS256' NOT NULL,
	"status" varchar NOT NULL,
	"private_jwk" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signing_keys_status_check" CHECK ("status" IN ('next', 'current', 'previous'))
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY,
	"entity_type" varchar DEFAULT 'organization' NOT NULL,
	"name" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	"slug" varchar(255) NOT NULL CONSTRAINT "organizations_slug_key" UNIQUE,
	"thumbnail_url" varchar(2048),
	"banner_url" varchar(2048),
	"published_at" timestamp with time zone DEFAULT now(),
	"archived" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone,
	"tools_config" jsonb DEFAULT '{}' NOT NULL,
	"path" text GENERATED ALWAYS AS ("id"::text) STORED,
	"short_name" varchar(255),
	"region_code" varchar(255),
	"time_zone" varchar(255),
	"default_language_code" varchar DEFAULT 'en' NOT NULL,
	"language_codes" varchar[] DEFAULT '{en}'::varchar[] NOT NULL,
	"notification_email" varchar(255),
	"color" varchar(255),
	"website_url" varchar(2048),
	"welcome_text" varchar(1000000),
	"chat_support" boolean DEFAULT false NOT NULL,
	"organization_flags" jsonb DEFAULT '{}' NOT NULL,
	"setup_config" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "organizations_entity_type_check" CHECK ("entity_type" IN ('organization')),
	CONSTRAINT "organizations_default_language_code_check" CHECK ("default_language_code" IN ('en')),
	CONSTRAINT "organizations_language_codes_check" CHECK ("language_codes" <@ ARRAY['en']::varchar[]),
	CONSTRAINT "organizations_slug_check" CHECK ("slug" = lower("slug"))
);
--> statement-breakpoint
CREATE TABLE "seen_by" (
	"user_id" uuid,
	"product_id" uuid,
	"product_type" varchar NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seen_by_pkey" PRIMARY KEY("user_id","product_id"),
	CONSTRAINT "seen_by_product_type_check" CHECK ("product_type" IN ('attachment', 'bundle'))
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY,
	"actor_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"prefix" varchar(255) NOT NULL,
	"hash" varchar(255) NOT NULL,
	"last4" varchar(4) NOT NULL,
	"scopes" varchar(255)[] NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_scopes_check" CHECK ("scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[])
);
--> statement-breakpoint
CREATE TABLE "service_accounts" (
	"id" uuid PRIMARY KEY,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"status" varchar DEFAULT 'active' NOT NULL,
	"bindings" jsonb DEFAULT '[]' NOT NULL,
	"oauth_client_id" varchar(255),
	"connection_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "service_accounts_organization_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "service_accounts_status_check" CHECK ("status" IN ('pending', 'active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY,
	"message" text,
	"email" varchar(255) NOT NULL,
	"kind" varchar NOT NULL,
	"emailed_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	CONSTRAINT "submissions_kind_check" CHECK ("kind" IN ('waitlist', 'info', 'contact'))
);
--> statement-breakpoint
CREATE TABLE "system_roles" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL UNIQUE,
	"role" varchar NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_roles_role_check" CHECK ("role" IN ('admin'))
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY,
	"kind" varchar DEFAULT 'live' NOT NULL,
	"status" varchar DEFAULT 'active' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"restrictions" jsonb DEFAULT '{}' NOT NULL,
	"auth_methods" varchar[] DEFAULT '{}'::varchar[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "tenants_kind_check" CHECK ("kind" IN ('live', 'test', 'demo')),
	CONSTRAINT "tenants_status_check" CHECK ("status" IN ('active', 'suspended', 'deleted')),
	CONSTRAINT "tenants_demo_expires_check" CHECK ("kind" <> 'demo' OR "expires_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "emails" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY,
	"email" varchar(255) NOT NULL UNIQUE,
	"user_id" uuid NOT NULL,
	"proven_at" timestamp with time zone NOT NULL,
	"last_proven_via" varchar(255),
	"last_proven_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "identities" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"kind" varchar NOT NULL,
	"provider" varchar(255) NOT NULL,
	"subject" varchar(255) NOT NULL,
	"organization_id" uuid,
	"email" varchar(255),
	"proven_at" timestamp with time zone,
	"connection_id" uuid,
	"data" jsonb,
	"last_sign_in_at" timestamp with time zone,
	CONSTRAINT "identities_kind_check" CHECK ("kind" IN ('sso', 'lti'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY,
	"entity_type" varchar DEFAULT 'user' NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"slug" varchar(255) NOT NULL UNIQUE,
	"thumbnail_url" varchar(2048),
	"banner_url" varchar(2048),
	"email" varchar(255) NOT NULL UNIQUE,
	"mfa_required" boolean DEFAULT false NOT NULL,
	"given_name" varchar(255),
	"family_name" varchar(255),
	"language_code" varchar DEFAULT 'en' NOT NULL,
	"newsletter" boolean DEFAULT false NOT NULL,
	"contrast" varchar DEFAULT 'system' NOT NULL,
	"user_flags" jsonb DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "users_entity_type_check" CHECK ("entity_type" IN ('user')),
	CONSTRAINT "users_language_code_check" CHECK ("language_code" IN ('en')),
	CONSTRAINT "users_contrast_check" CHECK ("contrast" IN ('system', 'more'))
);
--> statement-breakpoint
CREATE TABLE "yjs_documents" (
	"entity_type" varchar(50),
	"entity_id" uuid,
	"organization_id" uuid NOT NULL,
	"state" bytea NOT NULL,
	"seed_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "yjs_documents_pkey" PRIMARY KEY("entity_type","entity_id"),
	CONSTRAINT "yjs_documents_entity_type_check" CHECK ("entity_type" IN ('attachment', 'bundle'))
);
--> statement-breakpoint
ALTER TABLE "yjs_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "yjs_updates" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "yjs_updates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"entity_type" varchar(50) NOT NULL,
	"entity_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid,
	"payload" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "yjs_updates_entity_type_check" CHECK ("entity_type" IN ('attachment', 'bundle'))
);
--> statement-breakpoint
ALTER TABLE "yjs_updates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY,
	"points" integer NOT NULL,
	"expire" timestamp
);
--> statement-breakpoint
CREATE INDEX "activities_created_at_index" ON "activities" ("created_at");--> statement-breakpoint
CREATE INDEX "active_days_organization_index" ON "active_days" ("organization_id");--> statement-breakpoint
CREATE INDEX "attachments_organization_id_seq_index" ON "attachments" ("organization_id","seq");--> statement-breakpoint
CREATE INDEX "attachments_created_by_index" ON "attachments" ("created_by","organization_id");--> statement-breakpoint
CREATE INDEX "attachments_deleted_at_index" ON "attachments" ("deleted_at") WHERE "deleted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_link_code_unique" ON "attachments" ("link_code");--> statement-breakpoint
CREATE INDEX "attachments_organization_id_created_at_index" ON "attachments" ("organization_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_home_number_unique" ON "attachments" ("organization_id","number") WHERE "number" > 0;--> statement-breakpoint
CREATE INDEX "devices_last_sign_in_at_idx" ON "devices" ("last_sign_in_at");--> statement-breakpoint
CREATE INDEX "sessions_secret_hash_idx" ON "sessions" ("secret_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_id_device_id_hash_idx" ON "sessions" ("user_id","device_id_hash");--> statement-breakpoint
CREATE INDEX "tokens_secret_hash_kind_idx" ON "tokens" ("secret_hash","kind");--> statement-breakpoint
CREATE INDEX "tokens_user_id_idx" ON "tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "tokens_created_by_idx" ON "tokens" ("created_by");--> statement-breakpoint
CREATE INDEX "tokens_single_use_token_idx" ON "tokens" ("kind","single_use_token");--> statement-breakpoint
CREATE INDEX "tokens_session_id_idx" ON "tokens" ("session_id") WHERE "session_id" is not null;--> statement-breakpoint
CREATE INDEX "tokens_invitation_id_idx" ON "tokens" ("invitation_id") WHERE "invitation_id" is not null;--> statement-breakpoint
CREATE INDEX "tokens_followed_invitation_id_idx" ON "tokens" ("followed_invitation_id") WHERE "followed_invitation_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "tokens_step_up_session_id_idx" ON "tokens" ("session_id") WHERE "kind" = 'step-up';--> statement-breakpoint
CREATE INDEX "lti_context_memberships_membership_id_idx" ON "lti_context_memberships" ("membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lti_contexts_organization_id_issuer_context_id_idx" ON "lti_contexts" ("organization_id","issuer","context_id");--> statement-breakpoint
CREATE INDEX "lti_contexts_connection_id_idx" ON "lti_contexts" ("connection_id");--> statement-breakpoint
CREATE INDEX "lti_contexts_channel_id_idx" ON "lti_contexts" ("channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "passkey_challenges_challenge_hash_idx" ON "passkey_challenges" ("challenge_hash");--> statement-breakpoint
CREATE INDEX "passkeys_user_id_idx" ON "passkeys" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "passkeys_credential_id_idx" ON "passkeys" ("credential_id");--> statement-breakpoint
CREATE UNIQUE INDEX "totps_user_id_idx" ON "totps" ("user_id");--> statement-breakpoint
CREATE INDEX "bundles_organization_id_seq_index" ON "bundles" ("organization_id","seq");--> statement-breakpoint
CREATE INDEX "bundles_created_by_index" ON "bundles" ("created_by","organization_id");--> statement-breakpoint
CREATE INDEX "bundles_deleted_at_index" ON "bundles" ("deleted_at") WHERE "deleted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bundles_link_code_unique" ON "bundles" ("link_code");--> statement-breakpoint
CREATE INDEX "connections_organization_id_idx" ON "connections" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_organization_id_kind_idx" ON "connections" ("organization_id","kind") WHERE "kind" = 'sso';--> statement-breakpoint
CREATE UNIQUE INDEX "connections_issuer_client_id_idx" ON "connections" ("issuer","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lti_resource_links_channel_id_installation_id_idx" ON "lti_resource_links" ("channel_id","installation_id");--> statement-breakpoint
CREATE INDEX "lti_resource_links_installation_id_idx" ON "lti_resource_links" ("installation_id");--> statement-breakpoint
CREATE INDEX "invitations_user_id_idx" ON "invitations" ("user_id");--> statement-breakpoint
CREATE INDEX "invitations_created_by_idx" ON "invitations" ("created_by");--> statement-breakpoint
CREATE INDEX "invitations_email_idx" ON "invitations" ("email");--> statement-breakpoint
CREATE INDEX "invitations_channel_id_email_idx" ON "invitations" ("channel_id","email");--> statement-breakpoint
CREATE INDEX "memberships_user_id_idx" ON "memberships" ("user_id");--> statement-breakpoint
CREATE INDEX "memberships_channel_id_role_idx" ON "memberships" ("channel_id","role");--> statement-breakpoint
CREATE INDEX "notifications_created_at_index" ON "notifications" ("created_at");--> statement-breakpoint
CREATE INDEX "notifications_user_unread_index" ON "notifications" ("user_id") WHERE "read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_user_created_index" ON "notifications" ("user_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_subject_index" ON "notifications" ("user_id","subject_id");--> statement-breakpoint
CREATE INDEX "notifications_organization_id_index" ON "notifications" ("organization_id");--> statement-breakpoint
CREATE INDEX "oidc_payloads_grant_id_idx" ON "oidc_payloads" ("grant_id");--> statement-breakpoint
CREATE INDEX "oidc_payloads_account_id_idx" ON "oidc_payloads" ("account_id");--> statement-breakpoint
CREATE INDEX "oidc_payloads_uid_idx" ON "oidc_payloads" ("uid");--> statement-breakpoint
CREATE INDEX "oidc_payloads_expires_at_idx" ON "oidc_payloads" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "signing_keys_one_per_status_idx" ON "signing_keys" ("status");--> statement-breakpoint
CREATE INDEX "seen_by_created_at_index" ON "seen_by" ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hash_idx" ON "api_keys" ("hash");--> statement-breakpoint
CREATE INDEX "api_keys_actor_id_idx" ON "api_keys" ("actor_id");--> statement-breakpoint
CREATE INDEX "api_keys_organization_id_idx" ON "api_keys" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_accounts_oauth_client_idx" ON "service_accounts" ("organization_id","oauth_client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_accounts_connection_id_idx" ON "service_accounts" ("connection_id");--> statement-breakpoint
CREATE INDEX "submissions_emails" ON "submissions" ("email");--> statement-breakpoint
CREATE INDEX "submissions_created_at" ON "submissions" ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "submissions_unique_signup_email_kind" ON "submissions" (lower("email"),"kind") WHERE "kind" in ('waitlist', 'info');--> statement-breakpoint
CREATE INDEX "tenants_expires_at_index" ON "tenants" ("expires_at") WHERE "expires_at" is not null;--> statement-breakpoint
CREATE INDEX "tenants_created_at_index" ON "tenants" ("created_at");--> statement-breakpoint
CREATE INDEX "tenants_created_by_index" ON "tenants" ("created_by");--> statement-breakpoint
CREATE INDEX "emails_user_id_idx" ON "emails" ("user_id");--> statement-breakpoint
CREATE INDEX "identities_user_id_idx" ON "identities" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identities_kind_provider_subject_idx" ON "identities" ("kind","provider","subject") WHERE "kind" <> 'lti';--> statement-breakpoint
CREATE UNIQUE INDEX "identities_lti_organization_subject_idx" ON "identities" ("organization_id","provider","subject") WHERE "kind" = 'lti';--> statement-breakpoint
CREATE INDEX "users_name_index" ON "users" ("name");--> statement-breakpoint
CREATE INDEX "users_created_at_index" ON "users" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_yjs_docs_org" ON "yjs_documents" ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_yjs_updates_doc" ON "yjs_updates" ("entity_type","entity_id","id");--> statement-breakpoint
CREATE INDEX "idx_yjs_updates_org" ON "yjs_updates" ("organization_id");--> statement-breakpoint
ALTER TABLE "active_days" ADD CONSTRAINT "active_days_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "active_days" ADD CONSTRAINT "active_days_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_deleted_by_actors_id_fkey" FOREIGN KEY ("deleted_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_shared_by_actors_id_fkey" FOREIGN KEY ("shared_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_file_replaced_by_actors_id_fkey" FOREIGN KEY ("file_replaced_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_connection_id_connections_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_revoked_by_actors_id_fkey" FOREIGN KEY ("revoked_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_invitation_id_invitations_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "invitations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_followed_invitation_id_invitations_id_fkey" FOREIGN KEY ("followed_invitation_id") REFERENCES "invitations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_connection_id_connections_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_lti_resource_link_id_lti_resource_links_id_fkey" FOREIGN KEY ("lti_resource_link_id") REFERENCES "lti_resource_links"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_context_memberships" ADD CONSTRAINT "lti_context_memberships_context_id_lti_contexts_id_fkey" FOREIGN KEY ("context_id") REFERENCES "lti_contexts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_context_memberships" ADD CONSTRAINT "lti_context_memberships_membership_id_memberships_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_context_memberships" ADD CONSTRAINT "lti_context_memberships_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_context_memberships" ADD CONSTRAINT "lti_context_memberships_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_connection_id_connections_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "passkey_challenges" ADD CONSTRAINT "passkey_challenges_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "totps" ADD CONSTRAINT "totps_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_deleted_by_actors_id_fkey" FOREIGN KEY ("deleted_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_service_account_id_service_accounts_id_fkey" FOREIGN KEY ("service_account_id") REFERENCES "service_accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_approved_by_actors_id_fkey" FOREIGN KEY ("approved_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_ulcEO8xUJ6Pk_fkey" FOREIGN KEY ("organization_id","installation_id") REFERENCES "service_accounts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_id_tenants_id_fkey" FOREIGN KEY ("id") REFERENCES "tenants"("id");--> statement-breakpoint
ALTER TABLE "seen_by" ADD CONSTRAINT "seen_by_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_revoked_by_actors_id_fkey" FOREIGN KEY ("revoked_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_hlwUhpuNepPA_fkey" FOREIGN KEY ("organization_id","actor_id") REFERENCES "service_accounts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_id_actors_id_fkey" FOREIGN KEY ("id") REFERENCES "actors"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_oauth_client_id_oauth_clients_id_fkey" FOREIGN KEY ("oauth_client_id") REFERENCES "oauth_clients"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_approved_by_actors_id_fkey" FOREIGN KEY ("approved_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "system_roles" ADD CONSTRAINT "system_roles_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_connection_id_connections_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_id_actors_id_fkey" FOREIGN KEY ("id") REFERENCES "actors"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "yjs_documents" ADD CONSTRAINT "yjs_documents_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "yjs_updates" ADD CONSTRAINT "yjs_updates_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "attachments_tenant_policy" ON "attachments" AS PERMISSIVE FOR ALL TO public USING ("attachments"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "bundles_tenant_policy" ON "bundles" AS PERMISSIVE FOR ALL TO public USING ("bundles"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "yjs_documents_tenant_policy" ON "yjs_documents" AS PERMISSIVE FOR ALL TO public USING ("yjs_documents"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "yjs_updates_tenant_policy" ON "yjs_updates" AS PERMISSIVE FOR ALL TO public USING ("yjs_updates"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));