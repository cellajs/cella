// review status:unreviewed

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
 * Whether `url` has the scheme, host and port of one of `origins` and no userinfo; unparseable `origins` are skipped.
 * Only `https:` and `http:` pass, `http:` only for an allowed origin that is itself `http:` (a local dev server).
 * Compares parsed origins, never string prefixes: `<origin>@evil.example` and `<origin>.evil.example` never pass.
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
 * The host a browser fetches `url` from, parsed as a browser parses it, when the host is none of `origins`.
 * @returns Undefined for a path on the page's origin, an address on `origins` or a scheme no host serves.
 */
export const otherHost = (url: string, origins: readonly string[]): string | undefined => {
  const absolute = parseUrl(url);
  const parsed = absolute ?? parseUrl(url, relativeBase);
  if (!parsed || !isWebUrl(parsed) || (!absolute && parsed.origin === relativeBase)) return undefined;
  return isOriginIn(parsed.href, origins) ? undefined : parsed.host;
};
