// review:unreviewed

const isWebUrl = (url: URL) => url.protocol === 'https:' || url.protocol === 'http:';

/**
 * Whether `url` matches the parsed `http:`/`https:` origin of any valid entry in `origins` without userinfo.
 * Compares parsed origins (never prefixes) to reject `<origin>@evil.example` and `<origin>.evil.example`.
 */
export const isOriginIn = (url: string, origins: readonly string[]): boolean => {
  const parsed = URL.parse(url);
  if (!parsed || !isWebUrl(parsed) || parsed.username || parsed.password) return false;

  return origins.some((origin) => {
    const allowed = URL.parse(origin);
    return !!allowed && isWebUrl(allowed) && allowed.origin === parsed.origin;
  });
};
