// review:flipvanhaaren status:reviewed (2026-12-12, 3f147dae)

export const getFirstName = (name?: string | null) => name?.trim().split(/\s+/)[0] || null;
