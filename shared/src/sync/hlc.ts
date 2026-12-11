// review status:unreviewed

/** An HLC's tie-breaker: a djb2 hash of the sourceId in five base-36 characters. */
function hashSourceId(sourceId: string): string {
  let hash = 0;
  for (let i = 0; i < sourceId.length; i++) {
    hash = ((hash << 5) - hash + sourceId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36).padStart(5, '0').slice(0, 5);
}

/** The HLC string `millis:counter:sourceHash` that the frontend, the backend and bench stamp a field with. */
export const formatHlc = (millis: number | bigint, counter: number | bigint, sourceId: string): string =>
  `${millis}:${String(counter).padStart(4, '0')}:${hashSourceId(sourceId)}`;

/** The source hash an HLC string ends with: two stamps of one tab's writes share it. */
export const hlcSourceOf = (stamp: string): string => stamp.slice(stamp.lastIndexOf(':') + 1);
