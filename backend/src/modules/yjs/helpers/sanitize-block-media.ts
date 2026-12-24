// review:unreviewed

import type { MediaRefContext } from 'shared/documents/media-ref';
import { parseBlocks } from 'shared/documents/text-from-block';
import { blankMediaReference, findRejectedMediaBlocks } from 'shared/documents/validate-block-media-urls';

/**
 * Blanks media references rejected by the media grammar so relay writes remain persistable.
 * @param ctx - the document's organization, whose upload prefix storage keys must lie under.
 * @returns Count of `blankedBlocks` (never the blanked URLs); non-block content becomes `[]`.
 */
export function sanitizeBlockMediaUrls(
  description: string,
  ctx: MediaRefContext,
): { description: string; sanitized: boolean; blankedBlocks: number } {
  const blocks = parseBlocks(description);
  if (!blocks) return { description: '[]', sanitized: true, blankedBlocks: 0 };

  const rejected = findRejectedMediaBlocks(blocks, ctx);
  if (rejected.length === 0) return { description, sanitized: false, blankedBlocks: 0 };

  for (const block of rejected) blankMediaReference(block);
  return { description: JSON.stringify(blocks), sanitized: true, blankedBlocks: rejected.length };
}
