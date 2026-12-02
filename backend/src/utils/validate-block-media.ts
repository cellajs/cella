import type { EntityType } from 'shared';
import type { MediaRefContext } from 'shared/utils/media-ref';
import { nestsTooDeep } from 'shared/utils/nests-too-deep';
import { validateBlockMediaUrls } from 'shared/utils/validate-block-media-urls';
import { AppError } from '#/core/error';

type ValidationResult = ReturnType<typeof validateBlockMediaUrls>;

/**
 * Checks the media blocks of a stored document (blocks as a JSON string) against the media grammar.
 * @param blocksJson - within `nestsTooDeep`'s bound: the walk recurses once per level.
 * @param ctx - the document's organization, whose upload prefix storage keys must lie under.
 */
export const validateBlockMediaJson = (blocksJson: string, ctx: MediaRefContext): ValidationResult => {
  let blocks: unknown;

  try {
    blocks = JSON.parse(blocksJson);
  } catch {
    return { valid: false, invalidUrls: ['[malformed JSON]'] };
  }

  if (!Array.isArray(blocks)) return { valid: false, invalidUrls: ['[invalid block structure]'] };

  return validateBlockMediaUrls(blocks, ctx);
};

/**
 * Refuses (400) a document whose media blocks reference anything but an attachment id, a storage key under
 * `organizationId` or a re-hosted asset, and one nested past the depth bound as `nested_too_deep`. The relay's route
 * names it the same way, and a client can tell the person what to change.
 */
export const assertBlockMediaUrls = (blocksJson: string, organizationId: string, entityType: EntityType, fieldName: string) => {
  if (nestsTooDeep(blocksJson)) throw new AppError(400, 'nested_too_deep', 'warn', { entityType });
  const result = validateBlockMediaJson(blocksJson, { organizationId });
  if (!result.valid) throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: `Invalid media references in ${fieldName}` } });
};
