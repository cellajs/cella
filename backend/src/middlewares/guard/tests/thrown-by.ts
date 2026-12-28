// review:unreviewed

import type { AppError } from '#/core/app-error';

/** The error `run` throws; fails the test, stating `guardName`, when `run` resolves. */
export const thrownBy = async (run: () => Promise<unknown>, guardName: string) => {
  try {
    await run();
  } catch (error) {
    return error as AppError;
  }
  throw new Error(`expected ${guardName} to throw`);
};
