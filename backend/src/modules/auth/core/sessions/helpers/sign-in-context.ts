// review:unreviewed

import { nanoid } from 'shared/utils/nanoid';
import type { RequestContext } from '#/core/context';
import { lookupIp } from '#/lib/geoip';
import { type RequestDevice, requestDevice } from '#/lib/request-device';
import { getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { getIp } from '#/utils/get-ip';
import { TimeSpan } from '#/utils/time-span';

/** Chrome caps cookie lifetime at 400 days; the device id slides forward on every sign-in. */
const deviceIdLifetime = new TimeSpan(400, 'd');

/** Reads or generates the opaque per-browser device id; it recognizes the browser once `createSession` enrolls it. */
const readOrGenerateDeviceId = (ctx: RequestContext): string => {
  const existing = getAuthCookie(ctx, 'device-id');
  const deviceId = existing || nanoid(24);
  setAuthCookie(ctx, 'device-id', deviceId, deviceIdLifetime);
  return deviceId;
};

/** Browser and network facts of a sign-in request; only hashes of the raw IP and device id are stored. */
export interface SignInContext {
  rawIp: string | null;
  regionCode: string | null;
  asn: number | null;
  asnName: string | null;
  device: RequestDevice;
  /** Null for an embedded session, which records no device. */
  deviceId: string | null;
}

/** Reads the sign-in request and sets the device id cookie; an embedded session's frame keeps no device cookie. */
export const collectSignInContext = async (ctx: RequestContext, { embedded = false } = {}): Promise<SignInContext> => {
  const rawIp = getIp(ctx);
  const { regionCode, asn, asnName } = await lookupIp(rawIp);

  return { rawIp, regionCode, asn, asnName, device: requestDevice(ctx), deviceId: embedded ? null : readOrGenerateDeviceId(ctx) };
};
