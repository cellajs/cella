// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, userGuard } from '#/middlewares/guard';
import { emailEnumLimiter, spamLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { mockRedeemedLinkResponse } from '#/modules/auth/auth-mocks';
import { emailBodySchema, redeemedLinkSchema, signInOfferSchema } from '#/modules/auth/core/general/general-schema';
import { heldLinkKinds, linkTokenKinds } from '#/modules/auth/core/tokens/token-policies';
import { locationSchema, maxLength, validIdSchema, validUuidSchema } from '#/schemas';
import { channelBaseSchema } from '#/schemas/entity-base';

export const authGeneralRoutes = createXRoutes(['auth', 'cella'], {
  getSignInOffer: xRoute({
    method: 'get',
    path: '/sign-in-offer',
    xGuard: [publicGuard],
    summary: 'Get sign-in offer',
    description:
      'Returns the options the sign-in page may display, including whether the client IP is rate-limited for email enumeration protection.',
    responses: { 200: json('Sign-in offer', signInOfferSchema) },
  }),
  checkEmail: xRoute({
    method: 'post',
    path: '/check-email',
    xGuard: [publicGuard],
    xRateLimiter: [emailEnumLimiter],
    middleware: requireNoBot,
    summary: 'Check email',
    description:
      'Reports whether this browser has previously signed in to the account with the given email address using its device cookie. Any other browser receives `recognized: false`, regardless of whether the address has an account.',
    request: { body: jsonBody(emailBodySchema) },
    responses: {
      200: json(
        'Browser recognition\n\nWhether this browser previously signed in to the account with this email address.',
        z.object({ recognized: z.boolean() }),
      ),
    },
  }),
  getMfaChallenge: xRoute({
    method: 'get',
    path: '/mfa-challenge',
    xGuard: [publicGuard],
    summary: 'Get MFA challenge',
    description: 'Returns the email address of the account for the pending MFA challenge stored in this browser.',
    responses: {
      200: json('Pending sign-in email\n\nThe email address of the account for the pending MFA challenge.', z.object({ email: z.string() })),
      ...errors(401),
    },
  }),
  openLinkToken: xRoute({
    method: 'get',
    path: '/invoke-token/{kind}/{token}',
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('token')],
    middleware: requireNoBot,
    summary: 'Open link token',
    description:
      'Opens an emailed token link and redirects to the app. A magic link signs in once in the browser that requested it. An invitation link is held in the browser for the confirmation page to redeem via `redeemLinkToken`, preventing email scanners from consuming it; a link already redeemed in this browser continues immediately.',
    request: { params: z.object({ kind: z.enum(linkTokenKinds), token: z.string().max(maxLength.field) }) },
    responses: { 302: { description: 'Redirect to the app', headers: locationSchema }, ...errors(401, 403, 404, 409) },
  }),
  redeemLinkToken: xRoute({
    method: 'post',
    path: '/invoke-token/{kind}',
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('token')],
    middleware: requireNoBot,
    summary: 'Redeem held link',
    description:
      'Redeems the invitation link held by this browser after confirmation, sets a single-use cookie, and returns the redirect URL for the app.',
    request: { params: z.object({ kind: z.enum(heldLinkKinds) }) },
    responses: {
      200: json('Link redeemed\n\nRedirect URL for the app with the single-use cookie set.', z.object({ redirectUrl: z.string() })),
      ...errors(401, 409),
    },
  }),
  getRedeemedLink: xRoute({
    method: 'get',
    path: '/token/{kind}/{id}',
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('token')],
    middleware: requireNoBot,
    summary: 'Get redeemed link',
    description:
      'Returns metadata for the token stored in the single-use cookie, including the email address, invitation sender, and assigned membership target. Responds only while the cookie is valid.',
    request: { params: z.object({ kind: z.enum(linkTokenKinds), id: validIdSchema }) },
    responses: { 200: json('Token is valid', redeemedLinkSchema, mockRedeemedLinkResponse()), ...errors(401) },
  }),
  acceptInvitationToken: xRoute({
    method: 'post',
    path: '/accept-invitation-token',
    xGuard: [userGuard],
    xRateLimiter: [tokenLimiter('token')],
    middleware: requireNoBot,
    summary: 'Accept invitation token as current user',
    description:
      'Accepts the membership invitation in the single-use cookie for the signed-in user, who must hold the invited email address. Accounts on another email must confirm it first via `confirmInvitationAddress` or receive 403 `invitation_address_unproven`; accounts without a verified email receive 403 `anonymous_account`. Rejects invitations already accepted by another user.',
    responses: { 200: json('Invitation accepted', channelBaseSchema), ...errors(404, 409) },
  }),
  confirmInvitationAddress: xRoute({
    method: 'post',
    path: '/confirm-invitation-address',
    xGuard: [userGuard],
    xRateLimiter: [spamLimiter],
    middleware: requireNoBot,
    summary: 'Confirm invited email address',
    description:
      'Emails a new confirmation link for the signed-in account to the invited address in the single-use cookie, invalidating older links. Opening the link lets the account accept the invitation without adding the email to the account. Returns 403 `anonymous_account` for accounts without a verified email.',
    responses: {
      204: {
        description: 'Confirmation link sent\n\nA new link for the signed-in account was emailed to the invited address, invalidating older links.',
      },
      ...errors(404, 409),
    },
  }),
  resendInvitationWithToken: xRoute({
    method: 'post',
    path: '/resend-invitation',
    xGuard: [publicGuard],
    xRateLimiter: [spamLimiter],
    summary: 'Resend invitation',
    description:
      'Resends a pending invitation identified by one of its token IDs to the original email address, invalidating older links. Always returns 204 regardless of whether an email was sent.',
    request: { body: jsonBody(z.object({ tokenId: validUuidSchema })) },
    responses: {
      204: {
        description:
          'Accepted\n\nAn email is sent only if the ID matches a pending invitation. The response is identical either way to avoid disclosing which invitations exist.',
      },
    },
  }),
  signOut: xRoute({
    method: 'post',
    path: '/sign-out',
    xGuard: [publicGuard],
    summary: 'Sign out',
    description:
      'Revokes the current session and clears the session cookie, leaving the revoked row in the sessions list for audit retention. Targeting an embedded session leaves the regular session active, and vice versa. Signing out an anonymous session also deletes its account and the demo organization it administers.',
    responses: { 204: { description: 'User signed out' }, ...errors(401, 409) },
  }),
});
