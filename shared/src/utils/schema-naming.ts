// review status:unreviewed

/** Mirrors drizzle `snakeCase` for the Yjs relay, which builds without the backend's tables. */
export const toColumnName = (key: string): string => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** Drizzle convention, snake_cased `type + 's'`: `courseSection` gives `course_sections`. */
export const toTableName = (entityType: string): string => `${toColumnName(entityType)}s`;
