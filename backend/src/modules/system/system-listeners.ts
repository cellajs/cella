// review status:unreviewed

import { baseDb } from '#/db/db';
import { activityBus, getEventRow, type RowActivityEvent } from '#/lib/activity-bus';
import { sendSecurityInboxEmail } from '#/modules/auth/core';
import { findUserById } from '#/modules/user/user-queries';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const securityEmailType = { create: 'system-role-granted', update: 'system-role-changed', delete: 'system-role-revoked' } as const;

/** Emails the security contact; the session listeners drop the user's cached sessions on the same event. */
const emailSystemRoleChange = async (event: RowActivityEvent) => {
  const systemRole = getEventRow(event, 'system_role');
  if (!systemRole) return;

  try {
    // On delete the user may already be cascade-deleted; fall back to the raw id
    const user = await findUserById({ var: { db: baseDb } }, { id: systemRole.userId });

    sendSecurityInboxEmail(securityEmailType[event.action], {
      role: systemRole.role,
      userEmail: user?.email ?? systemRole.userId,
      timestamp: getIsoDate(),
    });
  } catch (error) {
    log.error('Failed to handle a system role change', { error, activityId: event.id });
  }
};

activityBus.on('system_role.created', emailSystemRoleChange);
activityBus.on('system_role.updated', emailSystemRoleChange);
activityBus.on('system_role.deleted', emailSystemRoleChange);
