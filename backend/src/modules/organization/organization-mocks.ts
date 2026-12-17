// review:unreviewed

import { faker } from '@faker-js/faker';
import { appConfig, type Language } from 'shared';
import {
  generateMockChannelCounts,
  mockBatchResponse,
  mockChannelColumns,
  mockListPage,
  mockPastIsoDate,
  mockTenantId,
  mockUniqueEnforcer,
  mockUuid,
  withFakerSeed,
} from '#/mocks';
import { mockMembershipOf } from '#/modules/memberships/memberships-mocks';
import type { InsertOrganizationModel } from '#/modules/organization/organization-db';
import { mockActorRefs } from '#/schemas/entity-base-mocks';

const organizationName = mockUniqueEnforcer();

const generateOrganizationBase = (id: string, tenantId: string, name: string, createdAt: string) => {
  const base = mockChannelColumns('organization', { id, tenantId, name, createdAt });
  const { slug } = base;

  return {
    ...base,
    shortName: name.split(' ')[0],
    regionCode: faker.location.countryCode(),
    timeZone: faker.location.timeZone(),
    defaultLanguageCode: appConfig.defaultLanguageCode,
    languageCodes: [appConfig.defaultLanguageCode] as Language[],
    notificationEmail: `notifications@${slug}.example`,
    color: faker.color.rgb().toLowerCase(),
    websiteUrl: `https://${slug}.example`,
    welcomeText: `Welcome to ${name}!`,
    chatSupport: faker.datatype.boolean(),
    organizationFlags: { ...appConfig.defaultOrganizationFlags },
    setupConfig: { ...appConfig.defaultSetupConfig },
  };
};

export const mockOrganization = ({
  id = mockUuid(),
  name,
  createdAt,
}: {
  id?: string;
  name?: string;
  createdAt?: string;
} = {}): InsertOrganizationModel =>
  generateOrganizationBase(id, mockTenantId(), name ?? organizationName.enforce(() => faker.company.name()), createdAt ?? mockPastIsoDate());

/** The base mock with its API-only fields: writer references and `included`. */
export const mockOrganizationResponse = (key = 'organization:default') =>
  withFakerSeed(key, () => {
    const createdAt = mockPastIsoDate();
    const organizationId = mockUuid();
    const tenantId = mockTenantId();

    const base = generateOrganizationBase(organizationId, tenantId, faker.company.name(), createdAt);

    return {
      ...base,
      ...mockActorRefs(base, key),
      included: { membership: mockMembershipOf(`${key}:membership`, base), counts: generateMockChannelCounts('organization', `${key}:counts`) },
    };
  });
export const mockOrganizationPublishResponse = () => ({ organization: mockOrganizationResponse(), invitationCount: 12 });

/** The update body a caller with an API key or access token sends: only the fields it changes. */
export const mockUpdateOrganizationBody = () => {
  const { name, timeZone } = mockOrganizationResponse();
  return { name: `${name} Group`, timeZone };
};

export const mockOrganizationsPageResponse = (count = 2) => mockListPage(mockOrganizationResponse, count);

/** One organization: a tenant holds no more. */
export const mockBatchOrganizationsResponse = () => mockBatchResponse(mockOrganizationResponse, 1);
