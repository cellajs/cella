// review status:unreviewed

import type { EntityType } from 'shared';
import { nestsTooDeep } from 'shared/documents/document-limits';
import { parseBlocks } from 'shared/documents/text-from-block';
import { hasUntrustedMediaUrls } from 'shared/documents/validate-block-media-urls';
import { AppError } from '#/core/error';

/**
 * Media blocks may reference only an attachment id, a storage key under `organizationId` or a re-hosted asset.
 * @throws AppError 400 `nested_too_deep` past the depth bound: by that type a client tells the person what to change.
 * @throws AppError 400 `invalid_request` for a document that is no block list or holds another media reference.
 */
export const requireBlockMediaUrls = (blocksJson: string, organizationId: string, entityType: EntityType, fieldName: string) => {
  // Before the parse and the walk, which recurses once per level
  if (nestsTooDeep(blocksJson)) throw new AppError(400, 'nested_too_deep', 'warn', { entityType });
  const blocks = parseBlocks(blocksJson);
  if (!blocks || hasUntrustedMediaUrls(blocks, { organizationId })) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: `Invalid media references in ${fieldName}` } });
  }
};
