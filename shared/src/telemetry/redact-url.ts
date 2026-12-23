// review:unreviewed

import { escapeRegExp } from '../utils/escape-regexp.ts';
import { redactFailedQuery } from './failed-query.ts';

const redacted = '[REDACTED]';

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

const sensitiveQueryPattern = new RegExp(`(^|[?&#])(${sensitiveQueryKeys.map(escapeRegExp).join('|')})=[^&#\\s]*`, 'gi');

const userinfoPattern = /(:\/\/)[^/?#@\s]+@/g;

/** Redacts secret query values, token route segments and userinfo from any text; the rest stays byte for byte. */
export const redactUrl = (input: string): string => {
  if (!input) return input;
  let output = input.replace(userinfoPattern, `$1${redacted}@`);
  for (const pattern of secretPathPatterns) output = output.replace(pattern, `$1${redacted}`);
  return output.replace(sensitiveQueryPattern, `$1$2=${redacted}`);
};

/** Redacts URL secrets and the values of a quoted failed query from any text an error or a span carries. */
export const redactText = (text: string): string => redactUrl(redactFailedQuery(text));
