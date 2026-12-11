// review status:unreviewed

export const getFirstName = (name?: string | null) => name?.trim().split(/\s+/)[0] || null;
