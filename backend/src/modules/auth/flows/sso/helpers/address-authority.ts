// review:unreviewed

import type { Federation } from '#/modules/auth/core/federations/federations';
import type { ConnectionModel } from '#/modules/connections/connections-db';

/**
 * Whether a sign-in proves the address it asserts: the federation vouches, and the connection lists the address's domain,
 * which is the asserted institution's or a subdomain of it. A connection can list the domains of two institutions.
 * @param asserted - Both lower case, as `assertedInstitution` and `transformSsoClaims` give them.
 */
export const provesAddress = (
  federation: Pick<Federation, 'addressAuthority'>,
  connection: Pick<ConnectionModel, 'claimValues'>,
  { institution, email }: { institution: string; email: string },
): boolean => {
  if (!federation.addressAuthority) return false;
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  const domain = email.slice(at + 1);
  return connection.claimValues.includes(domain) && (domain === institution || domain.endsWith(`.${institution}`));
};
