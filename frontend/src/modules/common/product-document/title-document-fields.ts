// review:unreviewed

import i18n from 'i18next';
import { deriveDescription } from 'shared/documents/derive-description-core';
import { type DescriptionBlock, inlineTextFromBlock, parseBlocks, titleFromDocument } from 'shared/documents/text-from-block';
import type { z } from 'zod';
import { titleDocumentHasBody, titleMaxLength, trimTitleDocument } from '~/modules/common/blocknote/helpers/title-document';

/**
 * The document field of a create form, its title (block 0) held to the bounds of the create body's `name`. An empty
 * title line takes the text of the first block below it (`promoteTitle`). Only a document without a line of text
 * that fits is asked for a title.
 */
export function titleDocumentSchema(description: z.ZodString, name: z.ZodString) {
  const max = name.maxLength ?? Number.POSITIVE_INFINITY;
  return description
    .transform((strBlocks) => promoteTitle(strBlocks, max))
    .superRefine((strBlocks, ctx) => {
      const { length } = titleFromDocument(strBlocks);
      if (length === 0) ctx.addIssue({ code: 'custom', message: i18n.t('c:resource_required', { resource: i18n.t('c:title') }) });
      else if (length > max) ctx.addIssue({ code: 'custom', message: i18n.t('c:title_too_long.text', { current: length, max }) });
    });
}

/**
 * A document whose block 0 holds no title, with the text of its first block that has text moved up as its title: into
 * block 0 when that is the empty title line, else into a new block 0 of the moved block's type, its nested blocks kept
 * in its place. Unchanged when the title holds text, when no block has text, or when that text is longer than `maxLength`.
 */
export function promoteTitle(strBlocks: string, maxLength = Number.POSITIVE_INFINITY): string {
  const blocks: DescriptionBlock[] = parseBlocks(strBlocks) ?? [];
  const [first, ...rest] = blocks;
  if (!first || inlineTextFromBlock(first)) return strBlocks;

  const hasTitleLine = Array.isArray(first.content);
  const body = hasTitleLine ? rest : blocks;
  const index = body.findIndex((block) => inlineTextFromBlock(block));
  const source = body[index];
  if (!source || inlineTextFromBlock(source).length > maxLength) return strBlocks;

  const title = hasTitleLine ? { ...first, content: source.content } : { ...source, children: [] };
  return JSON.stringify([title, ...body.slice(0, index), ...(source.children ?? []), ...body.slice(index + 1)]);
}

/** What a create row takes from a title document: the title as `name`, and the document without its trailing empty blocks. */
export const titleDocumentFields = (strBlocks: string) => ({ name: titleFromDocument(strBlocks), description: trimTitleDocument(strBlocks) });

/** Whether a document holds no more than its seed title. An editor gives its blocks ids, so comparing the strings would miss it. */
export const isSeedDocument = (strBlocks: string, seedTitle = '') => titleFromDocument(strBlocks) === seedTitle && !titleDocumentHasBody(strBlocks);

/** The columns a product with a title document stores from its description: pass both to `registerDescriptionColumns`. */
export const titleDocumentColumns = ['name', 'attachments'] as const;

/** The server's derivation on a description write, without its check for existing attachment rows. A document without a title keeps the stored name. */
export function deriveTitleDocumentFields(description: string) {
  const { name, attachments } = deriveDescription(description);
  const title = name.slice(0, titleMaxLength).trim();
  return title ? { name: title, attachments } : { attachments };
}
