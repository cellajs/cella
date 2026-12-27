// review:reviewed by:flipvanhaaren (2026-12-27, 3dd2c2c5)

import { appConfig } from './config-builder/app-config.ts';

/** A port written in a URL's authority, which `URL` drops when it is the scheme's default (`:80` of `http`). */
const writtenPort = /^[^/]*\/\/[^/?#]*:\d+(?:[/?#]|$)/;

/** Moves a portless `localhost` DSN, meaning the app itself, onto `origin`; any other DSN is returned as written. */
export const dsnOnOrigin = (dsn: string, origin: string): string => {
  const url = URL.parse(dsn);
  if (url?.hostname !== 'localhost' || writtenPort.test(dsn)) return dsn;
  const own = new URL(origin);
  url.protocol = own.protocol;
  url.host = own.host;
  return url.href;
};

/** The config's DSN; on a local stack a portless `localhost` DSN moves to the app's origin. */
export const monitoringDsn = appConfig.isLocal ? dsnOnOrigin(appConfig.monitoring.dsn, appConfig.frontendUrl) : appConfig.monitoring.dsn;
