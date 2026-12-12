// review:flipvanhaaren status:reviewed (2026-12-12, 63d0370b)

import { policyMatrix } from '../../config/permissions-config.ts';
import { getEntityPolicies, isRowCondition } from '../permissions/index.ts';
import { appConfig } from './app-config.ts';
import type { RequiredConfig } from './types.ts';

// Kept out of `app-config.ts`, which the matrix imports: only a program that imports `shared` runs these checks.

type Config = typeof appConfig;
type _ConfigSatisfiesRequired = Config extends RequiredConfig ? true : never;
const _configValid: _ConfigSatisfiesRequired = true;
void _configValid;

// Unseen counts need unconditional channel reads; a type with conditional reads keeps endpoint-based counting.
for (const entityType of appConfig.seenTrackedProductTypes) {
  for (const policy of getEntityPolicies(policyMatrix, entityType)) {
    if (isRowCondition(policy.permissions.read)) {
      throw new Error(
        `[Config] Seen-tracked entity type "${entityType}" has a row-conditional read grant ` +
          `(${policy.channelType}.${policy.role}: read '${policy.permissions.read}'): unseen ` +
          'badge counting requires unconditional channel read for tracked types.',
      );
    }
  }
}
