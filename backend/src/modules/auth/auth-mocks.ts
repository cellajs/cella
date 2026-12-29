// review:unreviewed

import { faker } from '@faker-js/faker';
import { mockPastIsoDate, mockRefDate, mockTimestamps, mockUuid, withFakerSeed } from '#/mocks';
import { mockActorRef, mockChannelBase } from '#/schemas/entity-base-mocks';
import { TimeSpan } from '#/utils/time-span';

export const mockRedeemedLinkResponse = (key = 'token-data:default') =>
  withFakerSeed(key, () => ({
    email: faker.internet.email({ provider: 'demo.local' }).toLowerCase(),
    userId: mockUuid(),
    inviterName: faker.person.fullName(),
  }));

export const mockMeAuthResponse = (key = 'me-auth:default') =>
  withFakerSeed(key, () => {
    const sessionCreatedAt = faker.date.past({ refDate: mockRefDate });
    const sessionExpiresAt = new Date(sessionCreatedAt.getTime() + new TimeSpan(1, 'w').milliseconds());

    return {
      institutions: [],
      secondaryEmails: [],
      totp: null,
      sessions: [
        {
          id: mockUuid(),
          userId: mockUuid(),
          kind: 'regular' as const,
          createdAt: sessionCreatedAt.toISOString(),
          expiresAt: sessionExpiresAt.toISOString(),
          deviceName: faker.helpers.arrayElement(['Chrome on Mac', 'Firefox on Windows', 'Safari on iPhone']),
          deviceType: faker.helpers.arrayElement(['desktop', 'mobile'] as const),
          deviceOs: faker.helpers.arrayElement(['macOS', 'Windows', 'iOS', 'Android']),
          deviceOsVersion: null,
          browser: faker.helpers.arrayElement(['Chrome', 'Firefox', 'Safari', 'Edge']),
          authMethod: 'passkey' as const,
          connectionId: null,
          ipHash: null,
          ipSubnetHash: null,
          ipRegionCode: null,
          ipAsn: null,
          ipAsnName: null,
          deviceIdHash: faker.string.hexadecimal({ length: 32, prefix: '', casing: 'lower' }),
          revokedAt: null,
          revocationReason: null,
          steppedUpAt: null,
          steppedUpVia: null,
          current: true,
          newDevice: false,
        },
      ],
      passkeys: [],
    };
  });

export const mockPasskeyChallengeResponse = (key = 'passkey-challenge:default') =>
  withFakerSeed(key, () => ({
    challenge: faker.string.alphanumeric(43),
    credentials: [{ id: faker.string.alphanumeric(32), transports: ['hybrid', 'internal'] }],
  }));

export const mockPasskeyResponse = (key = 'passkey:default') =>
  withFakerSeed(key, () => {
    const device = faker.helpers.arrayElement([
      { deviceName: 'MacBook Pro', deviceType: 'desktop', deviceOs: 'macOS', browser: 'Chrome' },
      { deviceName: 'iPhone', deviceType: 'mobile', deviceOs: 'iOS', browser: 'Safari' },
    ] as const);
    return {
      id: mockUuid(),
      userId: mockUuid(),
      ...device,
      nameOnDevice: `${device.browser} on ${device.deviceName}`,
      createdAt: mockPastIsoDate(),
      lastUsedAt: null,
    };
  });

export const mockTotpKeyResponse = () => ({
  totpUri: 'otpauth://totp/App:user@example.com?secret=EXAMPLE-BASE32-KEY&issuer=App',
  manualKey: 'EXAMPLE-BASE32-KEY',
});

export const mockSsoEntryResponse = (key = 'sso-entry:default') =>
  withFakerSeed(key, () => {
    const name = faker.company.name();
    return {
      id: mockUuid(),
      status: 'active' as const,
      federation: { key: 'surfconext', name: 'SURFconext' },
      institution: { name: 'Utrecht University' },
      organization: { id: mockUuid(), name, slug: faker.helpers.slugify(name).toLowerCase(), thumbnailUrl: null },
    };
  });

/** Mock LTI connection response with one context whose import has an issue. */
export const mockLtiConnectionResponse = (key = 'connection:lti') =>
  withFakerSeed(key, () => ({
    id: mockUuid(),
    organizationId: mockUuid(),
    kind: 'lti' as const,
    federation: null,
    issuer: 'https://lms.example.com',
    clientId: '10000000000123',
    claimValues: [],
    name: 'lms.example.com',
    status: 'active' as const,
    jitProvisioning: false,
    config: {
      authorizationEndpoint: 'https://lms.example.com/lti/authorize',
      tokenEndpoint: 'https://lms.example.com/oauth/token',
      authorizationServer: 'https://lms.example.com',
      jwksUri: 'https://lms.example.com/oauth/jwks',
      productFamilyCode: 'moodle',
      version: '4.5',
    },
    contextCount: 12,
    issueCount: 1,
    importIssue: null,
    createdBy: mockActorRef(`${key}:created-by`),
    updatedBy: null,
    ...mockTimestamps(),
  }));

/** Mock LTI context response after a successful member import. */
export const mockLtiContextResponse = (key = 'ltiContext:default') =>
  withFakerSeed(key, () => {
    const { createdAt, updatedAt } = mockTimestamps();
    return {
      id: mockUuid(),
      connectionId: mockUuid(),
      contextId: 'biology-101',
      label: 'BIO-101',
      title: 'Introduction to biology',
      channel: mockChannelBase(`${key}:channel`),
      membershipsUrl: 'https://lms.example.com/api/lti/courses/biology-101/memberships',
      importRanAt: updatedAt,
      importFoundCount: 42,
      importIssue: null,
      createdAt,
    };
  });
