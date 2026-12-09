import type { GeneratePasskeyChallengeData, GeneratePasskeyChallengeResponse, GetRedeemedLinkResponse } from 'sdk';

export type PasskeyChallengeBody = GeneratePasskeyChallengeData['body'];

export type PasskeyVerifyKind = Exclude<PasskeyChallengeBody['kind'], 'registration'>;

/** A passkey a challenge names, with the transports its registration reported. */
export type PasskeyCredential = GeneratePasskeyChallengeResponse['credentials'][number];

export type RedeemedLink = GetRedeemedLinkResponse;

export type TokenInvitation = NonNullable<RedeemedLink['invitation']>;

export type AuthStep = 'checkEmail' | 'signIn' | 'invitation' | 'waitlist' | 'magicLinkSent';
