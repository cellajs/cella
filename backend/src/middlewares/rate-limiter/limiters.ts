// review:unreviewed

import { appConfig } from 'shared';
import { yjsTokenTtlMs } from 'shared/documents/yjs-protocol';
import { readRateLimit } from 'shared/sync/sync-pace';
import { bulkBodyLength } from '#/middlewares/rate-limiter/buckets';
import { rateLimiter } from '#/middlewares/rate-limiter/core';
import { isRecognizedBrowser } from '#/modules/auth/core';
import { defaultRestrictions } from '#/modules/tenants/tenant-restrictions';

/**
 * Statuses of a verified proof, 302 included: a refusal that redirects counts by its `errorStatus`.
 * A route that answers 204 for any outcome never takes these codes: its answers never end a failure series.
 */
const proofSuccessStatusCodes = [200, 201, 204, 302];

/** Keyed per actor when authenticated, so invite flows behind a shared NAT IP get their own budget. */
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
  description: 'Lookups for each IP address. Every lookup counts, whatever the answer; past the budget, sign-in goes on without lookups.',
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
  name: 'Refused visitor reads',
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
 * A pace for one-click unsubscribe (RFC 8058): one recipient's dead link never refuses another's valid one.
 * The link's HMAC is what guessing runs into.
 */
export const oneClickUnsubscribeLimiter = rateLimiter('limit', 'oneClickUnsubscribe', ['ip'], {
  limits: { points: 1000, duration: 60 * 5 },
  countsInProcess: true,
  name: 'One-click unsubscribes',
  description: "Requests for each IP address, whatever the answer: an email provider posts many recipients' unsubscribes from one address.",
});

/**
 * Asks for the app's counts per IP: a monitor asks a few times an hour. An ask within the 10 minutes after a count
 * answers 429 without reading the database.
 */
export const appCountsAskLimiter = rateLimiter('limit', 'appCountsAsk', ['ip'], {
  limits: { points: 30, duration: 60 * 60 },
  countsInProcess: true,
  name: 'Asks for app counts',
  description: 'Asks for each IP address, whatever the answer.',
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

/**
 * Every answer counts: Transloadit posts all apps' notifications from a few addresses and retries a refused one.
 * The signature is what forging runs into.
 */
export const bundleNotifyLimiter = rateLimiter('limit', 'bundleNotify', ['ip'], {
  limits: { points: 600, duration: 60 },
  countsInProcess: true,
  name: 'Export notifications',
  description: 'Notifications for each IP address, whatever the answer.',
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

/** A pace: each card or image import fetches from a host the member names; a card read from the cache counts too. */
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

/** Blocks guessing second factors per account from any IP; a wrong factor answers 401, an unheld one 404. */
export const stepUpLimiter = rateLimiter('failseries', 'stepUp', ['actorId'], {
  limits: { points: 5, duration: 60 * 60, blockDuration: 60 * 30, successStatusCodes: [200, 201, 204], failStatusCodes: [401, 404] },
  failureEvent: 'auth.step_up',
  name: 'Failed step-ups',
  description: 'Failed checks for each account. A passed check resets the count.',
});

/** Links per inbox from unrecognized browsers: no answer tells an address with an account from one without. */
export const magicLinkLimiter = rateLimiter('limit', 'magicLink', ['email'], {
  limits: { points: 3, duration: 60 * 30 },
  refusalType: 'magic_link_recently_sent',
  exempt: (ctx, { email }) => !!email && isRecognizedBrowser(ctx, email),
  name: 'Magic links, new browser',
  description: 'Emails for each address, when the browser has never signed in to it.',
});

/** Links per inbox from recognized browsers, which know the account exists; copied device cookies work from any IP. */
export const recognizedMagicLinkLimiter = rateLimiter('limit', 'recognizedMagicLink', ['email'], {
  limits: { points: 10, duration: 60 * 30 },
  refusalType: 'magic_link_recently_sent',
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
  rateLimiter('limit', 'apiPoints', ['tenantId', 'actorId'], {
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
  description: 'Registration requests for each IP address, refused or not.',
});

/** Each LTI login stores a one-use nonce; the ceiling fits a class that launches at once behind one school address. */
export const ltiLoginLimiter = rateLimiter('limit', 'ltiLogin', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI logins',
  description: 'Login initiations for each IP address, refused or not.',
});

/** An app that is its own platform reads each key set from one IP, at most once per OAuth process in five minutes. */
export const ltiKeySetLimiter = rateLimiter('limit', 'ltiKeySet', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI key sets',
  description: 'Key set reads for each IP address, answered or not.',
});

/** LTI launch steps per IP, two per launch in either role, the second checking a signature or signing an ID token. */
export const ltiLaunchLimiter = rateLimiter('limit', 'ltiLaunch', ['ip'], {
  limits: { points: 600, duration: 60 },
  name: 'LTI launches',
  description: 'Launch steps for each IP address, refused or not.',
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
 * Pace of every GET route that declares no limiter; a refused range fetch keeps its range and waits for `Retry-After`.
 * Counted in process: a transaction per read would cost as much as the read.
 */
export const readLimiter = rateLimiter('limit', 'read', [['actorId', 'ip']], {
  limits: readRateLimit,
  countsInProcess: true,
  reportsRateLimit: true,
  name: 'Reads',
  description:
    'Reads for each user or service account, or for each IP address when not signed in. Each read answers with what is left, in `RateLimit` and `RateLimit-Policy` under `"read"`.',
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
