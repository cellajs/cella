// review:unreviewed

import type { GetRedeemedLinkResponse, IssuePasskeyChallengeData, IssuePasskeyChallengeResponse } from 'sdk';

export type PasskeyChallengeBody = IssuePasskeyChallengeData['body'];

export type PasskeyVerifyPurpose = Exclude<PasskeyChallengeBody['purpose'], 'registration'>;

/** A passkey listed with a passkey challenge, with the transports its registration reported. */
export type PasskeyCredential = IssuePasskeyChallengeResponse['credentials'][number];

export type TokenInvitation = NonNullable<GetRedeemedLinkResponse['invitation']>;

export type AuthStep = 'checkEmail' | 'signIn' | 'invitation' | 'waitlist' | 'magicLinkSent';
