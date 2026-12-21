// review:unreviewed

import { hierarchy, type OrganizationRole, policyMatrix } from 'shared';
import { policyEntry } from 'shared/testing/policies';
import { afterAll, beforeAll } from 'vitest';
import { memberRole } from './fixtures';

/** For the whole file, organization members at `role` or any role above it read the organization's people. */
export const assumeMembersReadPeople = (role: OrganizationRole = memberRole) => {
  let configured: typeof policyMatrix.user;
  const readers = hierarchy.getRoles('organization').filter((held) => !hierarchy.outranks('organization', role, held));
  beforeAll(() => {
    configured = policyMatrix.user;
    const others = (configured ?? []).filter((entry) => !(entry.channelType === 'organization' && readers.some((reader) => reader === entry.role)));
    policyMatrix.user = [...others, ...readers.map((reader) => policyEntry('organization', reader, { read: 1 }))];
  });
  afterAll(() => {
    policyMatrix.user = configured;
  });
};
