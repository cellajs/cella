const parseUrl = (value: string, base?: string): URL | null => {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
};

const relativeBase = 'https://relative.invalid';

const isWebUrl = (url: URL) => url.protocol === 'https:' || url.protocol === 'http:';

/**
 * True when `url` parses to exactly one of `origins`: same scheme, host and port, and no userinfo. Comparing parsed
 * origins, never string prefixes, keeps `<origin>@evil.example` and `<origin>.evil.example` out. `http:` passes only
 * for an allowed origin that is itself `http:` (a local development server); unparseable allowed origins are skipped.
 */
export const isOriginIn = (url: string, origins: readonly string[]): boolean => {
  const parsed = parseUrl(url);
  if (!parsed || !isWebUrl(parsed) || parsed.username || parsed.password) return false;

  return origins.some((origin) => {
    const allowed = parseUrl(origin);
    return !!allowed && isWebUrl(allowed) && allowed.origin === parsed.origin;
  });
};

/**
 * The host a browser fetches `url` from where it is none of `origins`: a web address, absolute or protocol-relative, read
 * as a browser reads it (capitals, spaces around it, backslashes for slashes). Undefined for a path on the page's own
 * origin, for an address on one of `origins`, and for one no host serves (`data:`, `blob:`, `file:`, `cid:`).
 */
export const otherHost = (url: string, origins: readonly string[]): string | undefined => {
  const absolute = parseUrl(url);
  const parsed = absolute ?? parseUrl(url, relativeBase);
  if (!parsed || !isWebUrl(parsed) || (!absolute && parsed.origin === relativeBase)) return undefined;
  return isOriginIn(parsed.href, origins) ? undefined : parsed.host;
};
