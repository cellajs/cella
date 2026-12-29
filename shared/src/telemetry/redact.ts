// review:unreviewed

import { escapeRegExp } from '../utils/escape-regexp.ts';

/** Stands in for every value redaction takes out. */
export const redacted = '[REDACTED]';

/** Query keys with a secret or private value: app tokens, push endpoints, OAuth, OIDC and LTI parameters, signed storage URLs, a list's search words. */
const sensitiveQueryKeys = [
  'q',
  'token',
  'embeddedSession',
  'handoff',
  'link',
  'registration_token',
  'endpoint',
  'code',
  'state',
  'access_token',
  'id_token',
  'id_token_hint',
  'refresh_token',
  'login_hint',
  'lti_message_hint',
  'code_verifier',
  'client_secret',
  'sig',
  'signature',
  'awsaccesskeyid',
  'x-goog-signature',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  // A Sentry project's secret key, which a misconfigured Sentry SDK sends in the query.
  'sentry_secret',
];

/**
 * Route templates whose `{token}` segment is a secret; a mount prefix such as `/api` may precede the route.
 * A link code is one in each of its three paths: the short link, the API route behind it and the app page.
 */
const secretPathTemplates = ['/auth/invoke-token/{type}/{token}', '/links/{token}', '/link/{token}', '/+{token}'];

/**
 * A request parameter name that ends like a secret. A test fails on a route parameter that matches, keeps its value
 * through `redactText` and is no `plainParams` entry.
 */
export const secretParamPattern = /(secret|token|password|signature|code|hint|state)$/i;

/** Parameters that match `secretParamPattern` and hold no secret. */
export const plainParams: readonly string[] = [
  // An encrypted list position.
  'pageToken',
];

/** One character of a path segment. Every value pattern here stops at a quote and a backslash: redacted JSON text stays JSON. */
const segmentCharacter = '[^/?#\\s"\\\\]';

/** A segment that reads as a source position, such as `links-handlers.ts:42`: a stack frame's file in a folder a route shares its name with. */
const sourcePosition = `${segmentCharacter}*\\.\\w+:\\d`;

/** Group 1 keeps the route up to the secret segment; any other `{param}` matches one segment, empty included. */
const toSecretPathPattern = (template: string): RegExp => {
  const [head = ''] = template.split('{token}');
  const prefix = head
    .split(/\{[^}]+\}/)
    .map(escapeRegExp)
    .join(`${segmentCharacter}*`);
  return new RegExp(`(${prefix})(?!${sourcePosition})${segmentCharacter}+`, 'gi');
};

const secretPathPatterns = secretPathTemplates.map(toSecretPathPattern);

const sensitiveQueryPattern = new RegExp(`(^|[?&#])(${sensitiveQueryKeys.map(escapeRegExp).join('|')})=[^&#\\s"\\\\]*`, 'gi');

/** A password may hold a quote: escaped it is part of the value, bare it ends the value only where JSON ends a string. */
const userinfoPattern = /(:\/\/)(?:[^/?#@\s"\\]|\\.|"(?![,:\]}]))+@/g;

/** Text between whitespace, quotes and URL delimiters: a URL inside a query value is percent-encoded into one such stretch. */
const stretchPattern = /[^\s"\\&=#?/]+/g;

/** How many URLs deep a percent-encoded URL is read; a stretch encoded deeper is redacted whole. */
const maxUrlDepth = 3;

/** Redacts inside a percent-encoded stretch and encodes the result again; a stretch without a secret stays byte for byte. */
const redactEncoded = (stretch: string, depth: number): string => {
  // ASCII escapes alone: they hold every URL delimiter, and a cut escape beside them stays as it is.
  const decoded = stretch.replace(/%[2-7][0-9a-f]/gi, (encoded) => String.fromCharCode(Number.parseInt(encoded.slice(1), 16)));
  if (decoded === stretch) return stretch;
  if (depth === maxUrlDepth) return redacted;
  const safe = redactAtDepth(decoded, depth + 1);
  return safe === decoded ? stretch : encodeURIComponent(safe);
};

const redactAtDepth = (text: string, depth: number): string => {
  let output = text;
  // No pattern matches without its delimiter, and most strings of a span hold none.
  if (output.includes('/')) {
    output = output.replace(userinfoPattern, `$1${redacted}@`);
    for (const pattern of secretPathPatterns) output = output.replace(pattern, `$1${redacted}`);
  }
  if (output.includes('=')) output = output.replace(sensitiveQueryPattern, `$1$2=${redacted}`);
  return output.includes('%') ? output.replace(stretchPattern, (stretch) => redactEncoded(stretch, depth)) : output;
};

/**
 * Redacts secret query values, token route segments and userinfo from any text, also in a URL that a query value holds
 * percent-encoded; the rest stays byte for byte.
 */
export const redactText = (text: string): string => redactAtDepth(text, 0);

/** A plain object or an array: what a parsed log line, a span's attributes and a browser report are built from. */
const isPlainContainer = (value: unknown): value is object =>
  Array.isArray(value) || (typeof value === 'object' && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value)));

const noSecretKeys: ReadonlySet<string> = new Set();

/**
 * Redacts, in place, every string a plain object or array holds at any depth, and the whole value under a secret key.
 * Every exit of telemetry runs it: spans, log lines, log records and browser reports.
 * @param secretKeys - Keys whose value is secret whatever it holds, such as a secret column's.
 * @throws When a value cannot be written: a string that stays unredacted must not leave the process.
 */
export const redactValues = <T extends object>(target: T, secretKeys: ReadonlySet<string> = noSecretKeys, seen = new WeakSet<object>()): T => {
  if (seen.has(target)) return target;
  seen.add(target);
  for (const [key, value] of Object.entries(target)) {
    const safe = secretKeys.has(key) ? redacted : typeof value === 'string' ? redactText(value) : value;
    if (safe !== value && !Reflect.set(target, key, safe)) throw new Error(`Redaction cannot write "${key}"`);
    if (safe === value && isPlainContainer(value)) redactValues(value, secretKeys, seen);
  }
  return target;
};
