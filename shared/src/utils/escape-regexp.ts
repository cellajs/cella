// review status:unreviewed

/** Escapes every pattern character: the RegExp source matches `text` literally. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
