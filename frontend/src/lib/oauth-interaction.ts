// review:unreviewed

import { appConfig } from 'shared';
import { consentDetailsSchema } from 'shared/oauth-consent';
import { z } from 'zod';
import { apiFetch } from '~/lib/api-client';
import { setSessionBaggage } from '~/lib/monitoring';

/** No SDK function: the interaction routes live on the authorization server, outside the OpenAPI spec. */
const interactionUrl = (uid: string, suffix: string) => `${appConfig.oauthUrl}/interaction/${encodeURIComponent(uid)}/${suffix}`;

/** @throws {z.ZodError} For an answer that does not match `schema`. */
async function request<S extends z.ZodType>(url: string, schema: S, init: RequestInit = {}): Promise<z.infer<S>> {
  // This request bypasses the SDK client, whose interceptor names the page's session on every other API request.
  const headers = new Headers(init.headers);
  setSessionBaggage(headers);
  const response = await apiFetch(url, { ...init, headers });
  return schema.parse(await response.json());
}

export const getConsentDetails = (uid: string) => request(interactionUrl(uid, 'details'), consentDetailsSchema);

export const decideConsent = (uid: string, accept: boolean) =>
  request(interactionUrl(uid, 'consent'), z.object({ redirectUrl: z.string() }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accept }),
  });
