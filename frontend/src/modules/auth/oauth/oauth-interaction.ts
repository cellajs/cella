// review:unreviewed

import { appConfig } from 'shared';
import { consentDetailsSchema } from 'shared/oauth-consent';
import { z } from 'zod';
import { apiFetch } from '~/lib/api-client';

/** No SDK function: the interaction routes live on the authorization server, outside the OpenAPI spec. */
const interactionUrl = (uid: string, suffix: string) => `${appConfig.oauthUrl}/interaction/${encodeURIComponent(uid)}/${suffix}`;

export const fetchConsentDetails = (uid: string) => request(interactionUrl(uid, 'details'), consentDetailsSchema);

/** @throws {z.ZodError} For a response that does not match `schema`. */
async function request<S extends z.ZodType>(url: string, schema: S, init: RequestInit = {}): Promise<z.infer<S>> {
  const response = await apiFetch(url, init);
  return schema.parse(await response.json());
}

export const decideConsent = (uid: string, accept: boolean) =>
  request(interactionUrl(uid, 'consent'), z.object({ redirectUrl: z.string() }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accept }),
  });
