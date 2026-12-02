import { AppError } from '#/core/error';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { isTransloaditConfigured } from '#/lib/transloadit';

/**
 * Refuses an export on a server that cannot pack or store one.
 * @throws AppError 503 `bundle_unavailable` without Transloadit keys or object storage keys.
 */
export const assertBundlesAvailable = () => {
  if (isTransloaditConfigured() && isObjectStorageConfigured()) return;
  throw new AppError(503, 'bundle_unavailable', 'warn', { entityType: 'bundle' });
};

/** A request the bundle's caps or paths refuse, by reason. */
export const bundleRequestRefused = (reason: string) => new AppError(400, 'invalid_request', 'warn', { entityType: 'bundle', meta: { reason } });

/** An action the bundle's status or the volume's state does not allow now. */
export const bundleStateRefused = (state: string) => new AppError(409, 'bundle_state', 'info', { entityType: 'bundle', meta: { state } });
