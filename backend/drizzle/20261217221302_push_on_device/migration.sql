DROP TABLE "push_subscriptions";--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "push_subscription" jsonb;