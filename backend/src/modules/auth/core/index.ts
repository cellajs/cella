// review status:unreviewed

/** What the rest of the app may import from the auth module; `backend/tests/auth-boundary.test.ts` enforces it. */

export { insertAnonymousUser, startAnonymousSession } from '#/modules/auth/core/anonymous/anonymous-account';
export { authEvents } from '#/modules/auth/core/auth-events';
export { type AuthMethod, amrOf, authMethodsEnum, type StepUpProof, stepUpProofs } from '#/modules/auth/core/auth-methods';
export { isRecognizedBrowser } from '#/modules/auth/core/devices/operations/recognized-browser';
export { isFederationConfigured, isFederationKey } from '#/modules/auth/core/federations/federations';
export { federationKeySchema } from '#/modules/auth/core/federations/federations-schema';
export { authCookieName, cookieSecrets, deleteAuthCookie, getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
export { sendSecurityInboxEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
export {
  asksForEmbeddedSession,
  findSession,
  type ResolvedSession,
  resolveSession,
  sessionRefusal,
} from '#/modules/auth/core/sessions/operations/resolve-session';
export { closeSessions, revokeConnectionSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
export type { SessionFacts, SessionModel, SessionRevocationReason } from '#/modules/auth/core/sessions/sessions-db';
export { findSessionStates } from '#/modules/auth/core/sessions/sessions-queries';
export { sessionBaseSchema } from '#/modules/auth/core/sessions/sessions-schema';
export { countingFactorMethods, type StepUpMethod, type StepUpTier, stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
export { readStepUp, requireStepUp, stepUpRequired } from '#/modules/auth/core/step-up/operations/read-step-up';
export { issueHandoffToken, issueTokens, readHandoffToken, spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
export { type LinkTokenKind, tokenLinkUrl, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
export {
  countLiveSystemInvitations,
  deleteInvitationTokens,
  deleteSystemInvitationTokens,
  findSystemInvitationTokens,
} from '#/modules/auth/core/tokens/tokens-queries';
