-- review:unreviewed
-- A stored link card keeps only what its renders read: `kind` replaces `type`, and the title stays in the row's name.
UPDATE "attachments" SET "link_card" = jsonb_build_object(
  'url', "link_card" -> 'url',
  'kind', CASE WHEN "link_card" ->> 'type' = 'video' THEN 'video' ELSE 'page' END,
  'description', "link_card" -> 'description',
  'image', "link_card" -> 'image',
  'icon', "link_card" -> 'icon',
  'playerUrl', COALESCE("link_card" -> 'playerUrl', 'null'::jsonb)
) WHERE "link_card" IS NOT NULL;
