// review status:unreviewed

import { parseBlocks } from 'shared/documents/text-from-block';
import { generateId } from 'shared/utils/entity-id';

type InlineContent =
  | { type: 'text'; text: string; styles: Record<string, never> }
  | { type: 'mention'; props: { id: string; slug: string; name: string } };

/** Every prop, defaults too, in BlockNote's key order: else the first open of a seeded document writes an update. */
const paragraphProps = { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' } as const;

/**
 * One paragraph block with the given inline content.
 * @public
 */
export const paragraphBlock = (content: InlineContent[]) => ({
  id: generateId(),
  type: 'paragraph' as const,
  props: paragraphProps,
  content,
  children: [],
});

/**
 * Inline text, the common case.
 * @public
 */
export const text = (value: string): InlineContent => ({ type: 'text', text: value, styles: {} });

/** A stored block document (the `description` column) of one paragraph per string. */
export const textDocument = (...paragraphs: string[]): string => JSON.stringify(paragraphs.map((paragraph) => paragraphBlock([text(paragraph)])));

/** Adds a closing mention of `user` in the composer's shape; a `description` that is no block document is replaced. */
export const appendMention = (description: string | null | undefined, user: { id: string; name: string; slug: string }, body: string): string =>
  JSON.stringify([
    ...(parseBlocks(description) ?? []),
    paragraphBlock([{ type: 'mention', props: { id: user.id, slug: user.slug, name: user.name } }, text(` ${body}`)]),
  ]);
