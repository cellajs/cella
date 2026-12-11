// review status:unreviewed

/** `snake_case` to `camelCase`; only an underscore before a lowercase letter goes. */
export function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}
