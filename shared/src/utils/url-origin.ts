// review:unreviewed

const isWebUrl = (url: URL) => url.protocol === 'https:' || url.protocol === 'http:';

/**
 * Whether `url` has the scheme, host and port of one of `origins` and no userinfo; unparseable `origins` are skipped.
 * Only `https:` and `http:` pass, `http:` only for an allowed origin that is itself `http:` (a local dev server).
 * Compares parsed origins, never string prefixes: `<origin>@evil.example` and `<origin>.evil.example` never pass.
 */
export const isOriginIn = (url: string, origins: readonly string[]): boolean => {
  const parsed = URL.parse(url);
  if (!parsed || !isWebUrl(parsed) || parsed.username || parsed.password) return false;

  return origins.some((origin) => {
    const allowed = URL.parse(origin);
    return !!allowed && isWebUrl(allowed) && allowed.origin === parsed.origin;
  });
};
