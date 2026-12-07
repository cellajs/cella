/**
 * The oldest PostgreSQL release, as `server_version_num`, that a release migrates and the test setup runs on: 17.12.
 * `backend/db/Dockerfile` pins the same release.
 */
export const minimumServerVersionNum = 170_012;

const releaseName = (versionNum: number) => `${Math.floor(versionNum / 10_000)}.${versionNum % 10_000}`;

/**
 * Why a server of `versionNum` is refused.
 * @returns The refusal naming both releases, or null when the server meets {@link minimumServerVersionNum}.
 */
export function serverVersionRefusal(versionNum: number): string | null {
  if (versionNum >= minimumServerVersionNum) return null;
  return `PostgreSQL ${releaseName(versionNum)} is below the minimum ${releaseName(minimumServerVersionNum)}`;
}
