// review:unreviewed

import { appConfig } from 'shared';
import { yjsTokenTtlMs } from 'shared/documents/yjs-protocol';
import { isRecord } from 'shared/utils/as-record';
import type { RequestContext } from '#/core/context';
import { bulkBodyLength } from '#/middlewares/rate-limiter/buckets';
import { rateLimiter } from '#/middlewares/rate-limiter/core';
import { readRateLimit } from '#/middlewares/rate-limiter/read-rate-limit';
import { isRecognizedBrowser } from '#/modules/auth/core';
import { defaultRestrictions } from '#/modules/tenants/tenant-restrictions';

/**
 * Status codes for verified proofs (302 included; redirected rejections count by `errorStatus`).
 * Routes returning 204 for any outcome never use these codes, as they must not reset a failure series.
 */
const proofSuccessStatusCodes = [200, 201, 204, 302];

/** Keyed per actor when authenticated to give invite flows behind shared NAT IPs their own budget. */
export const spamLimiter = rateLimiter('success', 'spam', [['actorId', 'ip']], {
  limits: { successStatusCodes: [200, 201, 204] },
  name: 'Requests that send email',
  description:
    'Requests that send email for each user, or for each IP address when not signed in, however many addresses one emails. A failed request does not count.',
});

/** Lookups per IP an hour, hits included: check-email is truthful only to a browser that signed in to the address. */
export const emailEnumLimiter = rateLimiter('limit', 'emailEnum', ['ip'], {
  limits: { points: 30, duration: 60 * 60 },
  name: 'Email lookups',
  description: 'Lookups for each IP address. Every lookup counts, whatever the response; past the budget, sign-in goes on without lookups.',
});

/** Demos taken per IP a day: each one is a tenant with an account, built on the spot. */
export const demoLimiter = rateLimiter('limit', 'demo', ['ip'], {
  limits: { points: 5, duration: 24 * 60 * 60 },
  // Repeated demo starts in development would spend this budget
  exempt: () => appConfig.mode === 'development',
  name: 'Demos',
  description: 'Demos taken from each IP address a day; a browser that holds a demo gets it back without taking another.',
});

/**
 * Visitor reads that open nothing, per IP: what guessing link codes on the visitor routes runs into.
 * A short link's page takes no part: a chat fetches every link a member pastes there, shared or not.
 */
export const sharedReadLimiter = rateLimiter('fail', 'sharedRead', ['ip'], {
  // Under the 24-hour bucket's 100 failures: a client meets this one-hour block first
  limits: { points: 50, duration: 60 * 60, blockDuration: 60 * 60 },
  name: 'Rejected visitor reads',
  description: 'Visitor reads of a row that is not shared, for each IP address.',
});

/** Failed proofs per IP, one series per kind of proof (`tokenType`: a link type, `sso`, `passkey`, `step-up`). */
export const tokenLimiter = (tokenType: string, { signsIn = true } = {}) =>
  rateLimiter('failseries', `token_${tokenType}`, ['ip'], {
    limits: { successStatusCodes: proofSuccessStatusCodes },
    failureEvent: signsIn ? 'auth.sign_in' : undefined,
    functionName: 'tokenLimiter',
    name: 'Failed proofs',
    description: 'Failed attempts for each IP address and kind of proof, such as a link or a passkey. A success resets the count.',
  });

/**
 * Rate limit for one-click unsubscribe (RFC 8058): one recipient's dead link cannot block another's valid link.
 * Guessing is prevented by the link's HMAC.
 */
export const oneClickUnsubscribeLimiter = rateLimiter('limit', 'oneClickUnsubscribe', ['ip'], {
  limits: { points: 1000, duration: 60 * 5 },
  countsInProcess: true,
  name: 'One-click unsubscribes',
  description: "Requests for each IP address, whatever the response: an email provider posts many recipients' unsubscribes from one address.",
});

/** Rate limit for app counts requests per IP; requests within 10 minutes of a count return 429 without querying Postgres. */
export const appCountsAskLimiter = rateLimiter('limit', 'appCountsAsk', ['ip'], {
  limits: { points: 30, duration: 60 * 60 },
  countsInProcess: true,
  name: 'Asks for app counts',
  description: 'Asks for each IP address, whatever the response.',
});

/** A budget that holds for the hour, like API points: the client keeps the links it got. */
export const presignedUrlLimiter = rateLimiter('limit', 'presignedUrl', [['actorId', 'ip']], {
  limits: { points: 2000, duration: 60 * 60 },
  name: 'File links',
  description: 'Requests for each user or service account. One request can cover up to 50 files.',
});

/** A budget: each volume start signs up to 500 file links and creates a packing job that Transloadit bills. */
export const bundleLimiter = rateLimiter('limit', 'bundle', [['actorId', 'ip']], {
  limits: { points: 100, duration: 60 * 60 },
  name: 'Exports',
  description: 'Export creates and volume starts for each user or service account.',
});

/** A pace: an open exports card refreshes now and then, and each refresh reads the packing jobs' status. */
export const bundleRefreshLimiter = rateLimiter('limit', 'bundleRefresh', ['actorId'], {
  limits: { points: 120, duration: 60 * 60 },
  name: 'Export refreshes',
  description: 'Refreshes of an export for each user or service account.',
});

/** Counts all requests: Transloadit sends notifications from a few IPs and retries rejected ones; signatures prevent forgery. */
export const bundleNotifyLimiter = rateLimiter('limit', 'bundleNotify', ['ip'], {
  limits: { points: 600, duration: 60 },
  countsInProcess: true,
  name: 'Export notifications',
  description: 'Notifications for each IP address, whatever the response.',
});

/** A budget: each token signs one assembly of up to `appConfig.uploads.maxFilesPerUpload` files; offline uploads take one per file. */
export const uploadTokenLimiter = rateLimiter('limit', 'uploadToken', [['actorId', 'ip']], {
  limits: { points: 300, duration: 60 * 60 },
  name: 'Upload tokens',
  description: 'Tokens for each user or service account.',
});

/** A budget: a browser registers when its user turns push on and when its push service rotates the subscription. */
export const pushSubscriptionLimiter = rateLimiter('limit', 'pushSubscription', ['actorId'], {
  limits: { points: 30, duration: 60 * 60 },
  name: 'Push subscriptions',
  description: 'Registrations for each user.',
});

/** True when a JSON body, or an item of a batch body, holds a slug. */
const bodyHoldsSlug = async (ctx: RequestContext): Promise<boolean> => {
  try {
    const body: unknown = await ctx.req.json();
    const items: unknown[] = Array.isArray(body) ? body : [body];
    return items.some((item) => isRecord(item) && typeof item.slug === 'string');
  } catch {
    return false;
  }
};

/**
 * One budget per actor for every response that tells whether any tenant holds an organization slug: the check, and the
 * 409 `slug_exists` of a create or a rename. Every such request counts, whatever the response; one without a slug is exempt.
 */
export const organizationSlugCheckLimiter = rateLimiter('limit', 'organizationSlugCheck', ['actorId'], {
  limits: { points: 200, duration: 60 * 60 },
  name: 'Organization slug checks',
  description: 'Organization slug checks, creates and renames for each user or service account, whatever the response.',
  exempt: async (ctx) => !(await bodyHoldsSlug(ctx)),
});

/** Rate limit for link cards and image imports (each fetches a user-supplied host; cache hits also count). */
export const linkCardsLimiter = rateLimiter('limit', 'linkCards', ['actorId'], {
  limits: { points: 30, duration: 60 },
  name: 'Link previews',
  description: 'Link cards and image imports for each user.',
});

/** Keyed by IP, across accounts. Each account also has its own budget, with a lockout email, in `verifyTotp`. */
export const totpVerificationLimiter = rateLimiter('failseries', 'totpVerification', ['ip'], {
  limits: { points: 5, duration: 60 * 60, blockDuration: 60 * 30, successStatusCodes: proofSuccessStatusCodes },
  failureEvent: 'auth.sign_in',
  name: 'Failed TOTP codes',
  description: 'Wrong codes for each IP address. A correct code resets the count.',
});

/** Blocks second-factor guessing per account across IPs (wrong factor returns 401, unheld factor returns 404). */
export const stepUpLimiter = rateLimiter('failseries', 'stepUp', ['actorId'], {
  limits: { points: 5, duration: 60 * 60, blockDuration: 60 * 30, successStatusCodes: [200, 201, 204], failStatusCodes: [401, 404] },
  failureEvent: 'auth.step_up',
  name: 'Failed step-ups',
  description: 'Failed checks for each account. A passed check resets the count.',
});

/** Magic links per inbox from unrecognized browsers (responses do not distinguish existing from unknown addresses). */
export const magicLinkLimiter = rateLimiter('limit', 'magicLink', ['email'], {
  limits: { points: 3, duration: 60 * 30 },
  rejectionType: 'magic_link_recently_sent',
  exempt: (ctx, { email }) => !!email && isRecognizedBrowser(ctx, email),
  name: 'Magic links, new browser',
  description: 'Emails for each address, when the browser has never signed in to it.',
});

/** Links per inbox from recognized browsers, which know the account exists; copied device cookies work from any IP. */
export const recognizedMagicLinkLimiter = rateLimiter('limit', 'recognizedMagicLink', ['email'], {
  limits: { points: 10, duration: 60 * 30 },
  rejectionType: 'magic_link_recently_sent',
  exempt: async (ctx, { email }) => !email || !(await isRecognizedBrowser(ctx, email)),
  name: 'Magic links, known browser',
  description: 'Emails for each address, when the browser has signed in to it before.',
});

/** A flat pace: challenge generation has no failure signal, and many people may share the IP. */
export const passkeyChallengeLimiter = rateLimiter('limit', 'passkeyChallenge', ['ip'], {
  limits: { points: 30, duration: 60 * 5 },
  name: 'Passkey challenges',
  description: 'Challenges for each IP address.',
});

const startBudgetText = () => {
  const budget = defaultRestrictions().rateLimits.apiPointsPerHour;
  return budget === 'unlimited' ? 'the ceiling' : budget.toLocaleString('en');
};

/**
 * Points per tenant, capped at the hourly ceiling; a missing budget takes the default, and `unlimited` the ceiling.
 * @param cost Static request cost, or zero to derive it from the request.
 * @public
 */
export const pointsLimiter = (cost = 1) =>
  rateLimiter('limit', 'apiPoints', ['organizationId', 'actorId'], {
    limits: { points: 5000, duration: 60 * 60 },
    functionName: 'pointsLimiter',
    name: 'API points',
    description: `Points for each user or service account in a tenant: 1 per request, 1 per item on a bulk route. A tenant starts at ${startBudgetText()} an hour, which a system admin can raise up to the ceiling shown.`,
    getConsumePoints: cost > 0 ? () => cost : bulkBodyLength,
    countsInProcess: true,
    getPointsBudget: (ctx) => {
      const tenant = ctx.var.tenant;
      const budget = tenant?.restrictions?.rateLimits?.apiPointsPerHour ?? defaultRestrictions().rateLimits.apiPointsPerHour;
      return budget === 'unlimited' ? null : budget;
    },
  });

/** Charged per metadata fetch by `chargeLimiter`: an uncached client id may be a URL on a host the caller picks. */
export const clientMetadataFetchLimiter = rateLimiter('limit', 'clientMetadataFetch', ['ip'], {
  limits: { points: 60, duration: 60 },
  name: 'Client metadata fetches',
  description: 'Fetches for each IP address.',
});

/** LTI tool registrations per IP at the issuer: each one presents a registration token, and a tool registers once. */
export const ltiToolRegistrationLimiter = rateLimiter('limit', 'ltiToolRegistration', ['ip'], {
  limits: { points: 20, duration: 60 * 60 },
  name: 'LTI tool registrations',
  description: 'Registration requests for each IP address, rejected or not.',
});

/** Each LTI login stores a one-use nonce; the ceiling fits a class that launches at once behind one school address. */
export const ltiLoginLimiter = rateLimiter('limit', 'ltiLogin', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI logins',
  description: 'Login initiations for each IP address, rejected or not.',
});

/** An app that is its own platform reads each key set from one IP, at most once per OAuth process in five minutes. */
export const ltiKeySetLimiter = rateLimiter('limit', 'ltiKeySet', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI key sets',
  description: 'Key set reads for each IP address, whatever the response.',
});

/** LTI launch steps per IP, two per launch in either role, the second checking a signature or signing an ID token. */
export const ltiLaunchLimiter = rateLimiter('limit', 'ltiLaunch', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI launches',
  description: 'Launch steps for each IP address, rejected or not.',
});

/** Well under `ltiLaunchLimiter`, which counts two steps per launch: launches ahead of a click never use up what clicks need. */
export const ltiPreloadLimiter = rateLimiter('limit', 'ltiPreload', ['ip'], {
  limits: { points: 100, duration: 60 },
  name: 'LTI preloads',
  description: 'Launches started before the person opens the tab, for each IP address.',
  exempt: (ctx) => ctx.req.query('preload') !== 'true',
});

/** Per-second ceiling for machine callers: a runaway integration hits it long before the hourly points budget. */
export const machineBurstLimiter = rateLimiter('limit', 'machineBurst', ['actorId'], {
  limits: { points: 30, duration: 1 },
  name: 'Request burst',
  description: 'Requests for each user or service account using an API key or access token.',
});

/** Per-second ceiling apart from `machineBurstLimiter`, which charges an MCP tool call at the route it runs. */
export const mcpRequestLimiter = rateLimiter('limit', 'mcpRequest', ['actorId'], {
  limits: { points: 30, duration: 1 },
  name: 'MCP requests',
  description: 'Requests for each user or service account.',
});

/**
 * Default rate limit for GET routes without a custom limiter; rejected range fetches retain their range and wait for `Retry-After`.
 * Counted in process to avoid a database transaction per read.
 */
export const readLimiter = rateLimiter('limit', 'read', [['actorId', 'ip']], {
  limits: readRateLimit,
  countsInProcess: true,
  reportsRateLimit: true,
  name: 'Reads',
  description:
    'Reads for each user or service account, or for each IP address when not signed in. Each read responds with what is left, in `RateLimit` and `RateLimit-Policy` under `"read"`.',
});

/** A pace: a browser with a dropping stream reconnects about 20 times in 5 minutes, and a user may have several. */
export const streamConnectLimiter = rateLimiter('limit', 'streamConnect', [['actorId', 'ip']], {
  limits: { points: 60, duration: 60 * 5 },
  name: 'Stream connections',
  description: 'Connection attempts for each user.',
});

/** In place of API points, which a socket never spends; the window is as long as the client's longest backoff. */
export const yjsHttpLimiter = rateLimiter('limit', 'yjsHttp', [['actorId', 'ip']], {
  limits: { points: 600, duration: 60 },
  name: 'Yjs over HTTP',
  description: 'Pulls and pushes for each user, counted together.',
});

/** In place of API points: 100 open documents take at most 300 tokens per window, leaving the rest for reconnects. */
export const yjsTokenLimiter = rateLimiter('limit', 'yjsToken', [['actorId', 'ip']], {
  limits: { points: 500, duration: yjsTokenTtlMs / 1000 },
  name: 'Yjs tokens',
  description: 'Token requests for each user, renewals of open documents included.',
});

/** Costs the length of the request body array, top-level or `{ ids: [...] }`. */
export const bulkPointsLimiter = pointsLimiter(0);

/** Costs one point per request. */
export const singlePointsLimiter = pointsLimiter();
