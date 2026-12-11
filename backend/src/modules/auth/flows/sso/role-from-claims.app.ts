// review status:unreviewed

import { hierarchy, type OrganizationRole } from 'shared';
import type { SsoClaims } from '#/modules/auth/flows/sso/helpers/federation-client';
import type { ConnectionModel } from '#/modules/connections/connections-db';

/** What an institution sign-in hands `roleFromClaims`. */
export interface SsoRoleFacts {
  /** The federation's config key, which is also the identity's provider. */
  federation: string;
  /** The connection the sign-in came through: its tenant holds the organization the membership is in. */
  connection: ConnectionModel;
  /** Every verified claim of the sign-in, not only the snapshot kept on the identity row. */
  claims: SsoClaims;
}

/**
 * The role of the membership an institution sign-in creates in the connection's organization. The app fills this
 * pinned file: it maps what the institution asserts, such as `eduperson_affiliation`, to its own organization roles.
 * The default is the organization's least privileged role, and a role that administers anything gives the highest below
 * it that administers nothing (`capFederationRole`): an institution names no inviter whose rank could allow more. The
 * organization's `defaultRole` only preselects a form.
 *
 * Consulted once, when the membership is created: on a first sign-in, or when a user connects their institution
 * account and holds no membership there yet. Later sign-ins never change a role, and an invitation to the
 * organization names its own role, so it never reaches this function.
 */
export const roleFromClaims = (_facts: SsoRoleFacts): OrganizationRole => hierarchy.getLeastPrivilegedRole('organization');
