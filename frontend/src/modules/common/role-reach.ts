// review:unreviewed

import { type EntityRole, roles } from 'shared';

/** Whether a config role list covers every role, some or none: the suffix of the text that states it. */
export const roleReach = (listed: readonly EntityRole[]) =>
  listed.length === 0 ? 'none' : roles.all.every((role) => listed.includes(role)) ? 'all' : 'roles';
