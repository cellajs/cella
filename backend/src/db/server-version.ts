// review status:unreviewed

/** The oldest PostgreSQL release that migrations and tests run on, 17.12; `backend/db/Dockerfile` pins the same. */
const minimumServerVersionNum = 170_012;

const releaseName = (versionNum: number) => `${Math.floor(versionNum / 10_000)}.${versionNum % 10_000}`;

/**
 * Why a server of `versionNum` is refused.
 * @returns The refusal naming both releases, or null when the server meets the minimum.
 */
export function serverVersionRefusal(versionNum: number): string | null {
  if (versionNum >= minimumServerVersionNum) return null;
  return `PostgreSQL ${releaseName(versionNum)} is below the minimum ${releaseName(minimumServerVersionNum)}`;
}
