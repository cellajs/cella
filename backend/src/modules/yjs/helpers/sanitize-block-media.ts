// review status:unreviewed

import type { MediaRefContext } from 'shared/documents/media-ref';
import { parseBlocks } from 'shared/documents/text-from-block';
import { blankMediaReference, findRefusedMediaBlocks } from 'shared/documents/validate-block-media-urls';

/**
 * Blanks media references the media grammar refuses: a relay write, unlike a client write, must stay persistable.
 * @param ctx - the document's organization, whose upload prefix storage keys must lie under.
 * @returns The count `blankedBlocks`, never the addresses it blanked; content that is no block list becomes `[]`.
 */
export function sanitizeBlockMediaUrls(
  description: string,
  ctx: MediaRefContext,
): { description: string; sanitized: boolean; blankedBlocks: number } {
  const blocks = parseBlocks(description);
  if (!blocks) return { description: '[]', sanitized: true, blankedBlocks: 0 };

  const refused = findRefusedMediaBlocks(blocks, ctx);
  if (refused.length === 0) return { description, sanitized: false, blankedBlocks: 0 };

  for (const block of refused) blankMediaReference(block);
  return { description: JSON.stringify(blocks), sanitized: true, blankedBlocks: refused.length };
}
