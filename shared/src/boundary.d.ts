// review:unreviewed

// `JSON.parse` returns `unknown`: its caller narrows or parses the value before use.
// biome-ignore-all lint/style/useConsistentMethodSignatures: only a method signature merges into the lib's as an overload
interface JSON {
  parse(text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown): unknown;
}
