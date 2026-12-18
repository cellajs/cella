// review:unreviewed

import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import {
  channelPeriods,
  copyRules,
  expiryRules,
  inactiveAccountPeriod,
  quietOrganizationPeriod,
  sweepRules,
  tenantPeriods,
  tombstonePeriod,
  unreferencedPeriod,
} from '#/db/retention-rules';

// Values no config holds, so a rendered condition shows which of them it reads.
const probe = { after: "interval '987654 days'", cap: 876543 };

/** The retention schedule in the spec states only what the code applies. */
describe('retention rules', () => {
  it('read every period of appConfig.retention', () => {
    const read = new Set<string | null>([
      ...sweepRules.map(({ period }) => period),
      ...expiryRules.map(({ period }) => period),
      tombstonePeriod.period,
      unreferencedPeriod.period,
      ...Object.values(tenantPeriods).map(({ period }) => period),
      ...Object.values(channelPeriods).map(({ period }) => period),
      quietOrganizationPeriod.period,
      inactiveAccountPeriod.period,
      ...copyRules.map(({ period }) => period),
    ]);
    expect(Object.keys(appConfig.retention).filter((key) => !read.has(key))).toEqual([]);
  });

  it.each(sweepRules.map((rule) => [`${rule.table}: ${rule.what}`, rule] as const))('%s reads the period and the cap it names', (_, rule) => {
    const condition = rule.aged(probe);
    expect(condition.includes(probe.after), 'period').toBe(rule.period !== null);
    expect(condition.includes(String(probe.cap)), 'cap').toBe(rule.cap !== undefined);
    expect(rule.cap !== undefined, 'a cap goes with anchor cap').toBe(rule.anchor === 'cap');
  });
});
