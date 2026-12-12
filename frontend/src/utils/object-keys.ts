// review:flipvanhaaren status:reviewed (2026-12-12, 88a04b3c)

export const objectKeys = <T extends object>(obj: T) => Object.keys(obj) as Array<keyof T>;
