// review:reviewed by:flipvanhaaren (2026-12-12, c64ee857)

/** The deepest (last) segment of a path: equals the row's home channel id. */
export const pathHomeId = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
