import type { EntityType } from 'shared';
import { parseBlocks } from 'shared/blocknote';
import { nestsTooDeep } from 'shared/utils/document-limits';
import { hasUntrustedMediaUrls } from 'shared/utils/validate-block-media-urls';
import { AppError } from '#/core/error';

/**
 * Refuses (400) a document that is no block list or whose media blocks reference anything but an attachment id, a
 * storage key under `organizationId` or a re-hosted asset. One nested past the depth bound is `nested_too_deep`: by that
 * name a client tells the person what to change.
 */
export const assertBlockMediaUrls = (blocksJson: string, organizationId: string, entityType: EntityType, fieldName: string) => {
  // Before the parse and the walk, which recurses once per level
  if (nestsTooDeep(blocksJson)) throw new AppError(400, 'nested_too_deep', 'warn', { entityType });
  const blocks = parseBlocks(blocksJson);
  if (!blocks || hasUntrustedMediaUrls(blocks, { organizationId })) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: `Invalid media references in ${fieldName}` } });
  }
};
