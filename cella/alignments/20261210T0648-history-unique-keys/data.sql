-- review:reviewed by:flipvanhaaren (2026-12-16, ecd58fc1)
-- At the top of the generated schema folder's migration.sql, above Drizzle's statements: the keys they add refuse duplicates.

-- One seen mark per user and product: the earliest stays.
DELETE FROM seen_by a USING seen_by b
  WHERE a.user_id = b.user_id AND a.product_id = b.product_id AND (a.created_at, a.id) > (b.created_at, b.id);--> statement-breakpoint
-- One notification per recipient and subject: the earliest stays.
DELETE FROM notifications a USING notifications b
  WHERE a.user_id = b.user_id AND a.subject_id = b.subject_id AND (a.created_at, a.id) > (b.created_at, b.id);--> statement-breakpoint
