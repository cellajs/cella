// review status:unreviewed

import { baseDb } from '#/db/db';
import { upsertDevice } from '#/modules/auth/core/devices/devices-queries';
import { hashDeviceIdForUser } from '#/utils/hash-pii';

/** Device rows are written on the base pool: sign-in runs this without a request too. */
const dbCtx = { var: { db: baseDb } };

/**
 * Records the user's sign-in from this browser and whether it is their first from it.
 * Of parallel sign-ins exactly one sees `isNew`.
 */
export const recordDevice = async (userId: string, deviceId: string) => {
  const deviceIdHash = hashDeviceIdForUser(deviceId, userId);
  const { isNew } = await upsertDevice(dbCtx, { userId, deviceIdHash });
  return { deviceIdHash, isNew };
};
