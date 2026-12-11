// review status:unreviewed

/**
 * Waits at most `ms` for `pending`, which goes on in the background after a timeout.
 * @param ms - How long to wait, in milliseconds.
 * @param what - Names the call in the error a timeout returns.
 * @returns Undefined when `pending` resolved in time; else its rejection, or an error saying `what` got no answer.
 */
export async function withinTimeout(pending: Promise<unknown>, ms: number, what = 'The call'): Promise<Error | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<Error>((resolve) => {
    timer = setTimeout(() => resolve(new Error(`${what} got no answer within ${ms} ms`)), ms);
    timer.unref();
  });
  try {
    return await Promise.race([pending.then(() => undefined), timeout]);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  } finally {
    clearTimeout(timer);
  }
}
