// review:unreviewed

import { isAuthMethodEnabled } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { factorMethods } from '#/modules/auth/core/auth-methods';
import { findHeldFactors } from '#/modules/auth/flows/mfa/mfa-queries';
import { findUserForUpdate } from '#/modules/user/user-queries';

/** While MFA is on, a user keeps a passkey and an authenticator app: with one lost, the other still signs in. */
export const mfaFactorRules = {
  /**
   * Runs a change to the MFA switch or the factors in a transaction that first locks the user's row.
   * Every such change takes this lock: each check reads what the change before it committed.
   * The checks below run inside `change`, on the context it hands them.
   */
  locked<T>(userId: string, change: (txCtx: DbContext) => Promise<T>): Promise<T> {
    return baseDb.transaction(async (tx) => {
      const txCtx = { var: { db: tx } };
      await findUserForUpdate(txCtx, { id: userId });
      return change(txCtx);
    });
  },

  /** Rejects enabling MFA unless both methods are enabled for the app and enrolled by the user. */
  async requireCanEnable(ctx: DbContext, userId: string) {
    const missing = factorMethods.find((method) => !isAuthMethodEnabled(method));
    if (missing) throw new AppError(400, 'invalid_auth_method', 'warn', { meta: { authMethod: missing } });

    const { hasPasskey, hasTotp } = await findHeldFactors(ctx, { userId });
    if (!hasPasskey || !hasTotp) throw new AppError(400, 'mfa_factors_required', 'warn');
  },

  /**
   * Deletes a factor through `deleteRow` in a `locked` transaction; a rejection rolls the delete back.
   * @throws AppError 400 `mfa_factor_in_use` when MFA is on and the user now lacks a passkey or an authenticator app.
   */
  deleteFactor<T>(userId: string, deleteRow: (txCtx: DbContext) => Promise<T>): Promise<T> {
    return mfaFactorRules.locked(userId, async (txCtx) => {
      const deleted = await deleteRow(txCtx);
      const { mfaRequired, hasPasskey, hasTotp } = await findHeldFactors(txCtx, { userId });
      if (mfaRequired && (!hasPasskey || !hasTotp)) throw new AppError(400, 'mfa_factor_in_use', 'warn');
      return deleted;
    });
  },
};
