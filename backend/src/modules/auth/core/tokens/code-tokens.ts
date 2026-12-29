// review:unreviewed

import { baseDb } from '#/db/db';
import { issueToken } from '#/modules/auth/core/tokens/issue-tokens';
import type { CodeTokenKind } from '#/modules/auth/core/tokens/token-policies';
import { type DeleteSessionCodeTokenOpts, deleteSessionCodeToken, type TokenModel } from '#/modules/auth/core/tokens/tokens-queries';

// Standalone token queries run on the base pool outside route transactions.
const dbCtx = { var: { db: baseDb } };

interface IssueCodeTokenOpts {
  kind: CodeTokenKind;
  userId: string;
  email: string;
  /** Session bound to this verification code. */
  sessionId: string;
}

/** Issues a session-bound emailed code, replacing any earlier code of the same kind for that session. */
export async function issueCodeToken({ kind, userId, email, sessionId }: IssueCodeTokenOpts) {
  const { token, rawToken } = await issueToken(dbCtx, { kind, userId, email, createdBy: userId, sessionId });
  return { token, code: rawToken };
}

/** Consumes a matching, unexpired session code token, or returns null on mismatch or expiry. */
export const spendCodeToken = async (opts: DeleteSessionCodeTokenOpts): Promise<TokenModel | null> =>
  (await deleteSessionCodeToken(dbCtx, opts)) ?? null;
