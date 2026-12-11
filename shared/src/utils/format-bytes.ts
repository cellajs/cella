// review status:unreviewed

const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** Human-readable file size from a byte count; anything that is no positive finite number reads as `0 B`. */
export const formatBytes = (bytes: number): string => {
  if (!(bytes > 0) || !Number.isFinite(bytes)) return '0 B';

  const index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1));

  // Number() drops trailing zeros: 50 MB, 1.5 GB
  const formattedSize = Number((bytes / 1024 ** index).toFixed(index > 1 ? 2 : 0));

  return `${formattedSize} ${units[index]}`;
};
