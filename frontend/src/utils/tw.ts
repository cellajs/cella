// review status:unreviewed

/** Returns the classes unchanged: `biome.jsonc` lists `tw` so that useSortedClasses sorts them. */
export function tw(strings: TemplateStringsArray, ...values: (string | number)[]): string;
export function tw(classes: string): string;
export function tw(classes: TemplateStringsArray | string, ...values: (string | number)[]): string {
  return typeof classes === 'string' ? classes : String.raw({ raw: classes }, ...values);
}
