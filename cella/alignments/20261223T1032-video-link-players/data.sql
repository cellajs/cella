-- review:unreviewed
-- A link card read before players were kept names none.
UPDATE "attachments" SET "link_card" = "link_card" || '{"playerUrl": null}'::jsonb WHERE "link_card" IS NOT NULL AND NOT "link_card" ? 'playerUrl';
