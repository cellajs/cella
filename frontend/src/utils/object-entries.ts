// review:flipvanhaaren status:reviewed (2026-12-12, 2b70fa38)

export const objectEntries = <T extends Record<string, unknown>>(obj: T) => Object.entries(obj) as { [K in keyof T]: [K, T[K]] }[keyof T][];
