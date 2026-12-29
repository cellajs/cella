// review:unreviewed

import { appConfig } from 'shared';
import { expect, it } from 'vitest';
import { copyRules, expiryRules, lifecyclePeriods, sweepRules } from '#/db/retention-rules';

it('the retention rules apply every period of appConfig.retention', () => {
  const applied = new Set<string | undefined>([
    ...[...sweepRules, ...expiryRules, ...copyRules].map(({ period }) => period),
    ...Object.values(lifecyclePeriods),
  ]);
  expect(Object.keys(appConfig.retention).filter((key) => !applied.has(key))).toEqual([]);
});
