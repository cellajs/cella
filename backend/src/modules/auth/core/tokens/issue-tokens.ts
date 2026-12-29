// review:unreviewed

import { randomInt } from 'node:crypto';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { type AddressedTokenKind, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import type { InsertTokenModel } from '#/modules/auth/core/tokens/tokens-db';
import { deleteReplacedTokens, insertTokens, type TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { generateHashedToken, hashToken } from '#/utils/hash-token';
import { isoDateIn } from '#/utils/iso-date';

/** Input for issuing a new addressed token; id, secret hash, and expiry are populated on insert. */
export interface IssueTokenOpts
  extends Partial<
    Omit<InsertTokenModel, 'kind' | 'email' | 'organizationId' | 'secretHash' | 'singleUseToken' | 'expiresAt' | 'redeemedAt' | 'createdAt'>
  > {
  kind: AddressedTokenKind;
  email: string;
}

/** Issues a single addressed token. */
export async function issueToken(ctx: DbContext, token: IssueTokenOpts) {
  const [issued] = await issueTokens(ctx, [token]);
  return issued;
}

/** Issues addressed tokens, storing only hashes and returning `{ token, rawToken }` in input order. */
export async function issueTokens(ctx: DbContext, tokens: IssueTokenOpts[]): Promise<{ token: TokenModel; rawToken: string }[]> {
  if (!tokens.length) return [];

  await deleteReplacedTokens(ctx, { tokens });

  const issued = tokens.map((token) => ({
    token,
    id: token.id ?? generateId(),
    ...(tokenPolicies[token.kind].carrier === 'code' ? generateHashedCode() : generateHashedToken()),
  }));
  const rows = await insertTokens(ctx, {
    values: issued.map(
      ({ token, id, hash }): InsertTokenModel => ({
        ...token,
        id,
        secretHash: hash,
        expiresAt: isoDateIn(tokenPolicies[token.kind].ttl),
      }),
    ),
  });

  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return issued.map(({ id, raw }) => {
    const token = rowsById.get(id);
    if (!token) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'token_not_stored' } });
    return { token, rawToken: raw };
  });
}

/** Generates a numeric code matching `appConfig.totp.digits` length and its hash. */
function generateHashedCode() {
  const raw = randomInt(0, 10 ** appConfig.totp.digits)
    .toString()
    .padStart(appConfig.totp.digits, '0');
  return { raw, hash: hashToken(raw) };
}
