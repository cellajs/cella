// review status:unreviewed

export const cleanUrl = (url?: string | null) => {
  if (!url) return null;

  const newUrl = new URL(url);
  newUrl.search = '';
  newUrl.hash = '';
  return newUrl.toString();
};
