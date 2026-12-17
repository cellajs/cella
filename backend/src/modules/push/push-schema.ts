// review:unreviewed

import { ECDH } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { isPushServiceEndpoint } from '#/modules/push/helpers/push-service-endpoint';
import { refineWithType } from '#/schemas/common-schemas';

/** Whether `value` is a `getKey('p256dh')` key: an uncompressed P-256 point, base64url (RFC 8291 §7). */
const isP256PublicKey = (value: string) => {
  const point = Buffer.from(value, 'base64url');
  if (point.length !== 65 || point[0] !== 0x04) return false;
  try {
    ECDH.convertKey(point, 'prime256v1');
    return true;
  } catch {
    return false;
  }
};

/** Whether `value` is a `getKey('auth')` secret: 16 octets, base64url (RFC 8291 §3.2). */
const isAuthSecret = (value: string) => Buffer.from(value, 'base64url').length === 16;

/** A subscription's `toJSON()`; the server POSTs each push to its endpoint, which must be a known push service. */
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2048).pipe(z.url()).openapi({ format: 'uri' }).superRefine(refineWithType(isPushServiceEndpoint, 'invalid_push_endpoint')),
  keys: z.object({
    p256dh: z.string().max(512).superRefine(refineWithType(isP256PublicKey, 'invalid_push_keys')),
    auth: z.string().max(512).superRefine(refineWithType(isAuthSecret, 'invalid_push_keys')),
  }),
});

export type PushSubscription = z.infer<typeof pushSubscriptionSchema>;

export const pushVapidResponseSchema = z.object({
  /** Null while push sending is off: the client hides the push toggle. */
  publicKey: z.string().nullable(),
  /** Whether the server holds a subscription for the browser that asks. */
  subscribed: z.boolean(),
});
