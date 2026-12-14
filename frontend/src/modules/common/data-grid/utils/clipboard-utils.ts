// review:unreviewed

export function cellValueToText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') return 'name' in value && value.name != null ? String(value.name) : '';
  return String(value);
}
