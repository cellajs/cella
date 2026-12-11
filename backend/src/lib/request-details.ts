// review status:unreviewed

import { lookupIp } from '#/lib/geoip';
import { requestDevice } from '#/lib/request-device';
import { getIp } from '#/utils/get-ip';
import { getIsoDate } from '#/utils/iso-date';
import { ambientRequest } from '#/utils/logger';

/** Details of the request that caused an email: one value per send, the same for every recipient. */
export interface RequestDetails {
  /** The request's `X-Request-Id`, which its log lines and its trace carry. */
  requestId: string;
  /** ISO moment of the send. */
  at: string;
  /** ISO-3166 alpha-2 code; null when GeoIP has no answer. */
  regionCode: string | null;
  browser: string | null;
  os: string | null;
}

/** Details of the request this code runs in, or null outside a request. Never throws. */
export const currentRequestDetails = async (): Promise<RequestDetails | null> => {
  const ctx = ambientRequest();
  if (!ctx) return null;

  const { regionCode } = await lookupIp(getIp(ctx));
  const { browser, os } = requestDevice(ctx);
  return { requestId: ctx.var.requestId, at: getIsoDate(), regionCode, browser, os };
};
