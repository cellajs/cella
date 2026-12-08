import type { Context } from 'hono';
import { nanoid } from 'shared/utils/nanoid';
import type { Env } from '#/core/context';
import { type DeviceInfo, deviceInfo } from '#/lib/device-info';
import { lookupIp } from '#/lib/geoip';
import { getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { getIp } from '#/utils/get-ip';
import { TimeSpan } from '#/utils/time-span';

/** Chrome caps cookie lifetime at 400 days; the device id slides forward on every sign-in. */
const deviceIdLifetime = new TimeSpan(400, 'd');

/** Reads or mints the opaque per-browser device id; it is set only on a successful sign-in. */
const ensureDeviceId = (ctx: Context<Env>): string => {
  const existing = getAuthCookie(ctx, 'device-id');
  const deviceId = existing || nanoid(24);
  setAuthCookie(ctx, 'device-id', deviceId, deviceIdLifetime);
  return deviceId;
};

/** Browser and network facts of a sign-in request; only hashes of the raw IP and device id are stored. */
export type SignInContext = {
  rawIp: string | null;
  regionCode: string | null;
  asn: number | null;
  device: DeviceInfo;
  /** Null for an embedded session, which records no device. */
  deviceId: string | null;
};

/** Reads the sign-in request and sets the device id cookie; an embedded session's frame keeps no device cookie. */
export const collectSignInContext = async (ctx: Context<Env>, { embedded = false } = {}): Promise<SignInContext> => {
  const rawIp = getIp(ctx);
  const { regionCode, asn } = await lookupIp(rawIp);

  return { rawIp, regionCode, asn, device: deviceInfo(ctx), deviceId: embedded ? null : ensureDeviceId(ctx) };
};
