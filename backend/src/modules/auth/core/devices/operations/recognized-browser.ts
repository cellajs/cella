// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { findDevicesByEmail } from '#/modules/auth/core/devices/devices-queries';
import { getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { hashDeviceIdForUser } from '#/utils/hash-pii';

/** Device rows are read on the base pool, regardless of the route's `ctx.var.db`. */
const dbCtx = { var: { db: baseDb } };

/**
 * Whether this browser signed in to the account of `email` before; only such a browser learns the account exists.
 * @param email - The normalized address.
 */
export const isRecognizedBrowser = async (ctx: RequestContext, email: string): Promise<boolean> => {
  const deviceId = getAuthCookie(ctx, 'device-id');
  if (!deviceId) return false;

  // One query whether or not the address has an account; the hash is keyed by the user, so it is compared here.
  const devices = await findDevicesByEmail(dbCtx, { email });

  return devices.some(({ userId, deviceIdHash }) => deviceIdHash === hashDeviceIdForUser(deviceId, userId));
};
