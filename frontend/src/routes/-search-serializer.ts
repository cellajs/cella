// review:flipvanhaaren status:reviewed (2026-12-14, 9f184dad)

export const parseSearch = (searchStr: string): Record<string, string> => Object.fromEntries(new URLSearchParams(searchStr));

// A comma or a colon is a valid query character, and a list reads better with its commas kept
const encodeValue = (value: string) => encodeURIComponent(value).replace(/%2C/g, ',').replace(/%3A/g, ':');

export const stringifySearch = (search: Record<string, unknown>): string => {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(search)) {
    const text = Array.isArray(value) ? value.join(',') : value === undefined || value === null ? '' : String(value);
    if (text !== '') pairs.push(`${encodeURIComponent(key)}=${encodeValue(text)}`);
  }
  return pairs.length ? `?${pairs.join('&')}` : '';
};
