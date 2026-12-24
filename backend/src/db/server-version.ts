// review:unreviewed

/** The oldest PostgreSQL release that migrations and tests run on, 17.12; `backend/db/Dockerfile` pins the same. */
const minimumServerVersionNum = 170_012;

const releaseName = (versionNum: number) => `${Math.floor(versionNum / 10_000)}.${versionNum % 10_000}`;

/**
 * Checks whether `versionNum` meets the minimum PostgreSQL release.
 * @returns Rejection message citing both releases, or null if supported.
 */
export function serverVersionRejection(versionNum: number): string | null {
  if (versionNum >= minimumServerVersionNum) return null;
  return `PostgreSQL ${releaseName(versionNum)} is below the minimum ${releaseName(minimumServerVersionNum)}`;
}
