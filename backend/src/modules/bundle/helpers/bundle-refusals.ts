// review status:unreviewed

import { AppError } from '#/core/error';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { isTransloaditConfigured } from '#/lib/transloadit';

/**
 * The server cannot pack or store an export; not `service_unavailable`, which raises the client's API-down alert.
 * @param reason Why, absent when keys are missing.
 */
export const bundleUnavailable = (reason?: string) =>
  new AppError(503, 'bundle_unavailable', 'warn', { entityType: 'bundle', ...(reason !== undefined && { meta: { reason } }) });

/**
 * Refuses an export on a server that cannot pack or store one.
 * @throws AppError 503 `bundle_unavailable` without Transloadit keys or object storage keys.
 */
export const requireBundlesAvailable = () => {
  if (isTransloaditConfigured() && isObjectStorageConfigured()) return;
  throw bundleUnavailable();
};

/** A request the bundle's caps or paths refuse, by reason. */
export const bundleRequestRefused = (reason: string) => new AppError(400, 'invalid_request', 'warn', { entityType: 'bundle', meta: { reason } });

/** An action the bundle's or the volume's status does not allow now; `reason` is that status, or why the start failed. */
export const bundleStatusRefused = (reason: string) => new AppError(409, 'bundle_status', 'info', { entityType: 'bundle', meta: { reason } });
