// review status:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import { appConfig } from '../config-builder/app-config.ts';
import type { RowToCheck } from './engine/types.ts';
import { MissingAncestorError } from './missing-ancestor-error.ts';

/**
 * `null` marks an unused ancestor; `undefined` is missing.
 * @throws MissingAncestorError when an ancestor channel id is `undefined`
 */
export const validateAncestorIds = (row: RowToCheck): void => {
  for (const ancestor of hierarchy.getOrderedAncestors(row.entityType)) {
    if (row.channelIds[ancestor] === undefined) {
      throw new MissingAncestorError(row.entityType, ancestor, appConfig.entityIdColumnKeys[ancestor]);
    }
  }
};
