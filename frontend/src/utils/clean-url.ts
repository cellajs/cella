// review:flipvanhaaren status:reviewed (2026-12-12, 0e9c050c)

export const cleanUrl = (url?: string | null) => {
  if (!url) return null;

  const newUrl = new URL(url);
  newUrl.search = '';
  newUrl.hash = '';
  return newUrl.toString();
};
