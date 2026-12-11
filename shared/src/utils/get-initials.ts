// review status:unreviewed

/** First letter or digit of a name's first and last word; a single word gives one initial, no name gives none. */
export const getInitials = (name?: string | null) => {
  const letters = (name ?? '')
    .normalize('NFC')
    .split(/\s+/)
    .flatMap((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? []);

  const initials = letters.length > 1 ? [...letters.slice(0, 1), ...letters.slice(-1)] : letters;
  return initials.map((letter) => letter.toUpperCase());
};
