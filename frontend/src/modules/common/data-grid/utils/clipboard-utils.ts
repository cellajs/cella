// review status:unreviewed

export function cellValueToText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    const name = (value as { name?: unknown }).name;
    return name != null ? String(name) : '';
  }
  return String(value);
}
