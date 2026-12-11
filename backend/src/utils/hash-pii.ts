// review status:unreviewed

import { createHmac } from 'node:crypto';
import { serviceSecret } from '#/env';

/** The same input always gives the same 32 hex characters, which the tables store. */
const pseudonym = (input: string): string => createHmac('sha256', serviceSecret('DATA_HASH_SECRET')).update(input).digest('hex').slice(0, 32);

/** Bound to the user: a table leak cannot correlate one IP across users. */
export const hashIpForUser = (ip: string, userId: string): string => (ip && userId ? pseudonym(`session:ip:${userId}:${ip}`) : '');

/** Bound to the user: a table leak cannot correlate one device across users; the raw device id is never persisted. */
export const hashDeviceIdForUser = (deviceId: string, userId: string): string =>
  deviceId && userId ? pseudonym(`session:device:${userId}:${deviceId}`) : '';

/** Global namespace: one subnet hashes the same for every user, which cross-user blocklist matching needs. */
export const hashSubnet = (subnet: string): string => (subnet ? pseudonym(`blocklist:subnet:${subnet}`) : '');

/** One IP or email address counts in one bucket in every process; `rate_limits` holds the pseudonym alone. */
export const hashRateLimitIdentifier = (kind: 'ip' | 'email', value: string): string => {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return '';
  return pseudonym(`ratelimit:${kind}:${normalized}`);
};
