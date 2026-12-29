// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { type HandoffTokenKind, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import {
  type DeleteHandoffTokenOpts,
  deleteHandoffToken,
  type FindHandoffTokenOpts,
  findHandoffToken,
  insertHandoffToken,
} from '#/modules/auth/core/tokens/tokens-queries';
import { generateHashedToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { isoDateIn } from '#/utils/iso-date';

// Standalone token queries run on the base pool outside route transactions.
const dbCtx = { var: { db: baseDb } };

/** Kind-specific payload columns stored on handoff tokens. */
interface HandoffIssues {
  'lti-launch': { createdBy: string; sessionId: string; ltiResourceLinkId: string };
  'lti-handoff': { userId: string; connectionId: string; browserKeyHash: string };
  'lti-nonce': { connectionId: string };
  'lti-registration': { createdBy: string };
  'lti-tool-registration': { createdBy: string };
}

type IssueHandoffTokenOpts = { [K in HandoffTokenKind]: { kind: K; organizationId: string } & HandoffIssues[K] }[HandoffTokenKind];

/** Issues a handoff token without replacing existing ones, returning `{ id, rawToken, expiresAt }`. */
export async function issueHandoffToken(ctx: DbContext, opts: IssueHandoffTokenOpts) {
  const { raw, hash } = generateHashedToken();
  const expiresAt = isoDateIn(tokenPolicies[opts.kind].ttl);
  // The browser key's hash is stored in `singleUseToken`.
  const { browserKeyHash, ...columns }: IssueHandoffTokenOpts & { browserKeyHash?: string } = opts;
  const values = { ...columns, singleUseToken: browserKeyHash, secretHash: hash, expiresAt };
  const { id } = await insertHandoffToken(ctx, { values });
  return { id, rawToken: raw, expiresAt };
}

/**
 * Returns an active handoff token by raw value without consuming it.
 * @throws AppError 401 `<kind>_not_found` or `<kind>_expired`.
 */
export const requireHandoffToken = async ({ kind, rawToken }: FindHandoffTokenOpts) =>
  requireActiveHandoff(kind, await findHandoffToken(dbCtx, { kind, rawToken }));

function requireActiveHandoff<T extends { id: string; expiresAt: string }>(kind: HandoffTokenKind, found: T | undefined) {
  if (!found) throw new AppError(401, `${kind}_not_found`, 'warn');
  if (isExpiredDate(found.expiresAt)) throw new AppError(401, `${kind}_expired`, 'warn', { meta: { tokenId: found.id } });
  return found;
}

/**
 * Atomically consumes a handoff token (deleting expired rows on match); only one concurrent request succeeds.
 * @throws AppError 401 `<kind>_not_found` or `<kind>_expired`.
 */
export const spendHandoffToken = async (ctx: DbContext, spend: DeleteHandoffTokenOpts) =>
  requireActiveHandoff(spend.kind, await deleteHandoffToken(ctx, spend));
