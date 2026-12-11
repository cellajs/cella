// review status:unreviewed

import type { ChannelEntityType, EntityType } from '../../types.ts';

/**
 * Thrown when a required ancestor id is `undefined`.
 * The API answers 400 with the error type `missing_ancestor`, the Yjs relay closes with 4400.
 */
export class MissingAncestorError extends Error {
  readonly entityType: EntityType;
  readonly missingChannel: ChannelEntityType;
  readonly missingKey: string;

  constructor(entityType: EntityType, missingChannel: ChannelEntityType, missingKey: string) {
    super(`[Permission] ${entityType} missing required ancestor for ${missingChannel} (${missingKey})`);
    this.name = 'MissingAncestorError';
    this.entityType = entityType;
    this.missingChannel = missingChannel;
    this.missingKey = missingKey;
  }
}
