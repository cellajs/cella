import { isRateLimited } from '~/lib/api';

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

/** Reads the `RateLimit` and `RateLimit-Policy` fields of the IETF httpapi draft. A refusal reports only the refusing limiter, at zero. */
export const recordReportedBudgets = (response: Response) => {
  const { headers } = response;
  const left = headers.get('ratelimit');
  if (!left) return;
  const policies = parseMembers(headers.get('ratelimit-policy'));
  for (const [name, { r, t }] of parseMembers(left)) {
    const quota = policies.get(name)?.q;
    if (!quota || !Number.isFinite(r) || !Number.isFinite(t)) continue;
    budgets.set(name, { quota, remaining: r, resetsAt: Date.now() + t * 1000 });
  }
};

/** Milliseconds until `policy` has more than `share` of its quota left; 0 for an unreported policy. */
export const msUntilBudget = (policy: string, share: number) => {
  const budget = budgets.get(policy);
  const msLeft = budget ? budget.resetsAt - Date.now() : 0;
  if (!budget || msLeft <= 0 || budget.remaining > budget.quota * share) return 0;
  return msLeft;
};

/** True for a 429 of the read budget, which the API client records before it throws; false for a 429 of a route's limiter. */
export const isReadBudgetRefusal = (error: unknown) => isRateLimited(error) && msUntilBudget('read', 0) > 0;
