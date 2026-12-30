// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import type { DbContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import { updateStamps } from '#/db/utils/stamps';
import { i18n } from '#/lib/i18n';
import { insertAnonymousUser } from '#/modules/auth/core/anonymous/anonymous-account';
import type { ltiPersonClaimsSchema } from '#/modules/auth/flows/lti/lti-schema';
import { findPasskeyCredentialsByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import type { LtiConnection } from '#/modules/connections/connections-db';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import { countUserIdentities, insertIdentity } from '#/modules/user/identities-queries';
import { usersTable } from '#/modules/user/user-db';
import { findUserById, isProvenAccount, updateUser } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/** Person identity and profile fields released by an LTI platform. */
export interface LtiPerson {
  sub: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  email?: string;
}

/** The person that a launch or a member list releases under the platform's id `sub`. */
export const ltiPersonOf = (sub: string, claims: z.infer<typeof ltiPersonClaimsSchema>): LtiPerson => ({
  sub,
  name: claims.name,
  givenName: claims.given_name,
  familyName: claims.family_name,
  email: claims.email,
});

/**
 * The person as the app stores them in `role`: without a name unless `appConfig.ltiNamedRoles` lists the role.
 * `role` is their role in the launched or imported channel, and their organization role in a launch without a context.
 * A stored name stays when the person later gets a role that keeps none.
 */
export const ltiKeptPerson = (person: LtiPerson, role: MembershipModel['role']): LtiPerson =>
  appConfig.ltiNamedRoles.includes(role) ? person : { sub: person.sub, email: person.email };

/** The email a platform released, kept only while the app asks for one; null otherwise. */
export const ltiKeptEmail = ({ email }: LtiPerson) => (appConfig.ltiAsksEmail ? (email ?? null) : null);

const releasedName = ({ name, givenName, familyName }: LtiPerson) => name ?? ([givenName, familyName].filter(Boolean).join(' ') || undefined);

const placeholderName = () => i18n.t('c:anonymous');

interface CreateLtiAccountOpts {
  connection: LtiConnection;
  person: LtiPerson;
  /** When the launch that creates the account signed the person in; absent for a member import. */
  signedInAt?: string;
}

/**
 * Creates an account without a proven address, and its `lti` identity; the caller holds `lockIdentityKey`.
 * The identity's email is a display snapshot and never links an account.
 */
export async function createLtiAccount(ctx: DbContext, { connection, person, signedInAt }: CreateLtiAccountOpts): Promise<UserId> {
  const { sub, givenName, familyName } = person;
  const user = await insertAnonymousUser(ctx, {
    id: generateId(),
    name: releasedName(person) ?? placeholderName(),
    slug: `lti-${nanoid(10)}`,
    givenName,
    familyName,
  });
  await insertIdentity(ctx, {
    values: {
      userId: user.id,
      kind: 'lti',
      organizationId: connection.organizationId,
      provider: connection.issuer,
      subject: sub,
      email: ltiKeptEmail(person),
      connectionId: connection.id,
      provenAt: signedInAt ?? null,
      lastSignInAt: signedInAt ?? null,
    },
  });
  log.info('User provisioned through LTI', { userId: user.id, connectionId: connection.id, launched: !!signedInAt });
  return user.id;
}

/**
 * Gives an LTI-made account the name the platform releases later, while the account still holds the placeholder.
 * An account with a proven address, a passkey or an identity besides its `lti` one keeps its name.
 */
export async function updateLtiAccountName(ctx: DbContext, { userId, person, by }: { userId: UserId; person: LtiPerson; by: ActorId }) {
  const name = releasedName(person);
  const placeholder = placeholderName();
  if (!name || (await findUserById(ctx, { id: userId }))?.name !== placeholder) return;
  if (await isProvenAccount(ctx, { userId })) return;
  if ((await findPasskeyCredentialsByUser(ctx, { userId })).length || (await countUserIdentities(ctx, { userId })) > 1) return;
  // The write repeats the placeholder: a name the user set since the read stays.
  const values = { name, givenName: person.givenName, familyName: person.familyName, ...updateStamps(by) };
  const named = await updateUser(ctx, { id: userId, values, where: eq(usersTable.name, placeholder) });
  if (named) log.info('LTI account named', { userId });
}
