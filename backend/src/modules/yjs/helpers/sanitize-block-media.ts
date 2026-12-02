import type { MediaRefContext } from 'shared/utils/media-ref';
import { blankMediaReference, findRefusedMediaBlocks } from 'shared/utils/validate-block-media-urls';

/**
 * Blanks media references the media grammar refuses before the relay persists description content. Client PUTs reject
 * them outright, but relay writes must stay persistable, and a blank `url` prop holds no reference.
 * @param ctx - the document's organization, whose upload prefix storage keys must lie under.
 * @returns How many blocks it blanked (`blankedBlocks`), never their addresses: a log of it names no outside host.
 * Content that is no block list is `sanitized` to an empty document with none counted.
 */
export function sanitizeBlockMediaUrls(
  description: string,
  ctx: MediaRefContext,
): { description: string; sanitized: boolean; blankedBlocks: number } {
  let blocks: unknown;
  try {
    blocks = JSON.parse(description);
  } catch {
    blocks = undefined;
  }
  // Persist an empty document when the content is not a block list and cannot be sanitized.
  if (!Array.isArray(blocks)) return { description: '[]', sanitized: true, blankedBlocks: 0 };

  const refused = findRefusedMediaBlocks(blocks, ctx);
  if (refused.length === 0) return { description, sanitized: false, blankedBlocks: 0 };

  for (const block of refused) blankMediaReference(block);
  return { description: JSON.stringify(blocks), sanitized: true, blankedBlocks: refused.length };
}
