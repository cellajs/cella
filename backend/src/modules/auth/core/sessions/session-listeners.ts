// review status:unreviewed

import { activityBus, getEventRow } from '#/lib/activity-bus';
import { dropCachedSessions } from '#/middlewares/guard/session-cache';

/** CDC reports these changes after commit, from every writer: each drops the user's cached sessions. */
for (const verb of ['created', 'updated', 'deleted'] as const) {
  activityBus.on(`user.${verb}`, (event) => {
    const user = getEventRow(event, 'user');
    if (user?.id) dropCachedSessions(user.id);
  });
  activityBus.on(`membership.${verb}`, (event) => {
    const membership = getEventRow(event, 'membership');
    if (membership?.userId) dropCachedSessions(membership.userId);
  });
  activityBus.on(`system_role.${verb}`, (event) => {
    const systemRole = getEventRow(event, 'system_role');
    if (systemRole?.userId) dropCachedSessions(systemRole.userId);
  });
}
