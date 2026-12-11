// review status:unreviewed

import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import type { DbContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import { updateStamps } from '#/db/utils/stamps';
import { i18n } from '#/lib/i18n';
import { insertAnonymousUser } from '#/modules/auth/core/anonymous/anonymous-account';
import { findPasskeyCredentialsByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { countUserIdentities, insertIdentity } from '#/modules/user/identities-queries';
import { findUserById, isProvenAccount, updateUser } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/** A person as a platform names them: their `sub` and what the platform released of them. */
export interface LtiPerson {
  sub: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  email?: string;
}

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
export const createLtiAccount = async (ctx: DbContext, { connection, person, signedInAt }: CreateLtiAccountOpts): Promise<UserId> => {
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
      tenantId: connection.tenantId,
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
};

/**
 * Gives an LTI-made account the name the platform releases later, while the account still holds the placeholder.
 * An account with a proven address, a passkey or an identity besides its `lti` one keeps its name.
 */
export const nameLtiAccount = async (ctx: DbContext, { userId, person, by }: { userId: UserId; person: LtiPerson; by: ActorId }) => {
  const name = releasedName(person);
  if (!name || (await findUserById(ctx, { id: userId }))?.name !== placeholderName()) return;
  if (await isProvenAccount(ctx, { userId })) return;
  if ((await findPasskeyCredentialsByUser(ctx, { userId })).length || (await countUserIdentities(ctx, { userId })) > 1) return;
  await updateUser(ctx, { id: userId, values: { name, givenName: person.givenName, familyName: person.familyName, ...updateStamps(by) } });
  log.info('LTI account named', { userId });
};
