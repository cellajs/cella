// review status:unreviewed

import type { Federation } from '#/modules/auth/core/federations/federations';
import type { ConnectionModel } from '#/modules/connections/connections-db';

/**
 * Whether a sign-in proves the address it asserts: the federation vouches and the domain is one of the connection's.
 * The domain check ties the address to the institution: a federation passes any address an IdP releases.
 * @param email - Lower case, as `transformSsoClaims` gives it.
 */
export const provesAddress = (
  federation: Pick<Federation, 'addressAuthority'>,
  connection: Pick<ConnectionModel, 'claimValues'>,
  email: string,
): boolean => {
  if (!federation.addressAuthority) return false;
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  return connection.claimValues.includes(email.slice(at + 1));
};
