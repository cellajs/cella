import type { Federation } from '#/modules/auth/core/federations/federations';
import type { ConnectionModel } from '#/modules/connections/connections-db';

/**
 * Whether a sign-in through the connection proves the address it asserts: the federation vouches for its institutions'
 * mailboxes (`addressAuthority`) and the address is on one of the connection's domains. A subdomain counts only as a
 * domain of its own. The federation passes any address an IdP releases: this domain check ties the address to the
 * institution.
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
