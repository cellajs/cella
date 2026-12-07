import { escapeRegExp } from '../utils/escape-regexp.ts';
import { redactFailedQuery } from './failed-query.ts';

const redacted = '[REDACTED]';

/**
 * Query keys whose value is a secret, matched case-insensitively: the app's own tokens (magic link, unsubscribe, Yjs,
 * an LTI registration link, the embedded session on the stream and its handoff code), the push endpoint a browser
 * sends to turn push off, OAuth, OIDC and LTI parameters, and the keys OpenTelemetry's HTTP instrumentation redacts by
 * default (signed storage URLs).
 */
const sensitiveQueryKeys = [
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
];

/**
 * Route templates whose `{token}` segment is a secret: a sign-in link's token, and the code of a share link that the
 * edge sends on to `/links`. They match anywhere in a path: a mount prefix such as `/api` may precede them.
 */
const secretPathTemplates = ['/auth/invoke-token/{type}/{token}', '/links/{token}'];

/** Group 1 keeps the route up to the secret segment; any other `{param}` matches one segment, empty included. */
const toSecretPathPattern = (template: string): RegExp => {
  const [head = ''] = template.split('{token}');
  const prefix = head
    .split(/\{[^}]+\}/)
    .map(escapeRegExp)
    .join('[^/?#\\s]*');
  return new RegExp(`(${prefix})[^/?#\\s]+`, 'gi');
};

const secretPathPatterns = secretPathTemplates.map(toSecretPathPattern);

/** A sensitive key opening a bare query string, or following `?`, `&` or `#`, with its value up to the next separator. */
const sensitiveQueryPattern = new RegExp(`(^|[?&#])(${sensitiveQueryKeys.map(escapeRegExp).join('|')})=[^&#\\s]*`, 'gi');

/** The userinfo of a URL authority (`scheme://user:password@`). */
const userinfoPattern = /(:\/\/)[^/?#@\s]+@/g;

/**
 * Redacts secrets from a URL, a path, a bare query string or any text that contains them: the value of every sensitive
 * query key, the secret segment of known token routes, and URL userinfo. Everything else is kept byte for byte, so logs
 * and spans still show the route and the harmless parameters. `createLogger` runs it on every logged `url`, and the
 * redacting span processor on every span string before export.
 */
export const scrubUrl = (input: string): string => {
  if (!input) return input;
  let scrubbed = input.replace(userinfoPattern, `$1${redacted}@`);
  for (const pattern of secretPathPatterns) scrubbed = scrubbed.replace(pattern, `$1${redacted}`);
  return scrubbed.replace(sensitiveQueryPattern, `$1$2=${redacted}`);
};

/**
 * Any text an error or a span carries (a message, a stack, an attribute) without the secrets of a URL or the values of
 * a failed query it quotes: what the loggers and the redacting span processor write.
 * @param text - Any text.
 */
export const scrubText = (text: string): string => scrubUrl(redactFailedQuery(text));
