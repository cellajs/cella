// review:unreviewed

/** Waits at most `ms` milliseconds for `pending`, which goes on in the background after a timeout; a rejection is dropped. */
export async function withinTimeout(pending: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms).unref();
  });
  await Promise.race([pending.catch(() => undefined), timeout]);
  clearTimeout(timer);
}
