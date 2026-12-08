import { pause } from '~/utils/wait-for';

export { userReadShare } from 'shared/sync/sync-pace';

/** The API's last report of a budget; `resetsAt` is its window's end. */
interface ReportedBudget {
  quota: number;
  remaining: number;
  resetsAt: number;
}

const budgets = new Map<string, ReportedBudget>();

/** The numeric parameters of each `"name";key=value` member of a structured-field list, by name. */
const parseMembers = (field: string | null) => {
  const members = new Map<string, Record<string, number>>();
  for (const member of field?.split(',') ?? []) {
    const [name, ...params] = member.trim().split(';');
    if (!name?.startsWith('"') || !name.endsWith('"')) continue;
    const values = params.map((param) => param.split('=')).map(([key, value]) => [key.trim(), Number(value)]);
    members.set(name.slice(1, -1), Object.fromEntries(values));
  }
  return members;
};

/** Reads the IETF httpapi draft's rate limit fields; a refusal reports only the refusing limiter, at zero. */
export const recordReportedBudgets = (response: Response) => {
  const { headers } = response;
  const left = headers.get('ratelimit');
  if (!left) return;
  const policies = parseMembers(headers.get('ratelimit-policy'));
  for (const [name, { r, t }] of parseMembers(left)) {
    const quota = policies.get(name)?.q;
    if (!quota || !Number.isFinite(r) || !Number.isFinite(t)) continue;
    budgets.set(name, { quota, remaining: r, resetsAt: Date.now() + t * 1000 });
    if (name === 'read') wakeHeldReads(r > 0);
  }
};

/** Whether the response itself reports `policy` with nothing left, as the refusal of that limiter does. */
export const reportsSpent = (response: Response, policy: string) => parseMembers(response.headers.get('ratelimit')).get(policy)?.r === 0;

/** Milliseconds until `policy` has more than `share` of its quota left; 0 for an unreported policy. */
export const msUntilBudget = (policy: string, share: number) => {
  const budget = budgets.get(policy);
  const msLeft = budget ? budget.resetsAt - Date.now() : 0;
  if (!budget || msLeft <= 0 || budget.remaining > budget.quota * share) return 0;
  return msLeft;
};

let reportHeld: (heldMs: number) => void = () => {};
/** The end of the hold that was reported; 0 while reads go. */
let reportedUntil = 0;
/**
 * How long held reads wait before one of them asks the API again, in ms. The record that holds them may be another
 * reader's, as after a sign-in, or of a count the API lost in a restart, and a held read brings no answer to correct it.
 */
const askAgainMs = 15_000;
let askAgainAt = 0;
let wake = () => {};
let reported = new Promise<void>((resolve) => (wake = resolve));

/** Wakes the held reads to read the record again: with reads left (`hasReads`) the next hold is reported anew. */
function wakeHeldReads(hasReads: boolean) {
  if (hasReads) reportedUntil = 0;
  wake();
  reported = new Promise<void>((resolve) => (wake = resolve));
}

/** Sets what hears that reads are held: once per hold, with the wait in ms. */
export const onReadsHeld = (listener: (heldMs: number) => void) => {
  reportHeld = listener;
};

/**
 * Waits while the read budget is spent, until its window ends or an answer reports reads left; nothing while it has
 * reads. Every read waits here, so no caller handles the budget's refusal.
 * @returns true for the one held read that asks again ahead of the window's end, false for a read free to go.
 * @throws the signal's reason once it aborts.
 */
export async function untilReadBudget(signal?: AbortSignal): Promise<boolean> {
  for (let heldMs = msUntilBudget('read', 0); heldMs > 0; heldMs = msUntilBudget('read', 0)) {
    const now = Date.now();
    if (now >= reportedUntil) {
      reportedUntil = now + heldMs;
      askAgainAt = now + askAgainMs;
      reportHeld(heldMs);
    } else if (now >= askAgainAt) {
      askAgainAt = now + askAgainMs;
      return true;
    }
    await Promise.race([pause(Math.min(heldMs, askAgainAt - now), signal), reported]);
  }
  return false;
}
