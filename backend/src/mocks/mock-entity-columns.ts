// review:unreviewed

import { faker } from '@faker-js/faker';
import { type ChannelEntityType, type EntityIdColumns, type EntityType, hierarchy, type ProductEntityType } from 'shared';
import { linkCodeLength } from 'shared/share-link';
import type { ToolsConfig } from 'shared/tools-config';
import { mockTenantId, mockUuid } from '#/mocks/mock-ids';
import { mockPastIsoDate } from '#/mocks/mock-past-iso-date';
import { mockStx } from '#/mocks/mock-stx';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { slugFromName } from '#/utils/slug';

type TenantEntityType = Exclude<EntityType, 'user'>;

interface MockTenantEntityColumns<T extends TenantEntityType> {
  createdAt: string;
  id: string;
  entityType: T;
  tenantId: string;
  name: string;
  updatedAt: string | null;
}

type MockTenantEntityColumnOptions = Partial<Omit<MockTenantEntityColumns<TenantEntityType>, 'entityType'>>;

/** Mirrors `tenantEntityColumns`, drawing from the calling code's faker seed. */
const mockTenantEntityColumns = <T extends TenantEntityType>(
  entityType: T,
  options: MockTenantEntityColumnOptions = {},
): MockTenantEntityColumns<T> => {
  const createdAt = options.createdAt ?? mockPastIsoDate();
  return {
    createdAt,
    id: options.id ?? mockUuid(),
    entityType,
    tenantId: options.tenantId ?? mockTenantId(),
    name: options.name ?? faker.lorem.words(3),
    updatedAt: options.updatedAt === undefined ? createdAt : options.updatedAt,
  };
};

interface MockProductColumns<T extends ProductEntityType> extends MockTenantEntityColumns<T> {
  stx: StxBase;
  description: string | null;
  keywords: string;
  createdBy: string | null;
  updatedBy: string | null;
  deletedAt: string | null;
  deletedBy: string | null;
  seq: number;
  linkCode: string;
}

type MockProductColumnOptions = Partial<Omit<MockProductColumns<ProductEntityType>, 'entityType'>>;

/** Mirrors `productColumns`; an entity's own and hierarchy-derived columns come from its module's mock. */
export const mockProductColumns = <T extends ProductEntityType>(entityType: T, options: MockProductColumnOptions = {}): MockProductColumns<T> => {
  const createdBy = options.createdBy === undefined ? mockUuid() : options.createdBy;
  return {
    ...mockTenantEntityColumns(entityType, options),
    stx: options.stx ?? mockStx(),
    description: options.description === undefined ? faker.lorem.paragraph() : options.description,
    keywords: options.keywords ?? faker.lorem.words(3),
    createdBy,
    updatedBy: options.updatedBy === undefined ? createdBy : options.updatedBy,
    deletedAt: options.deletedAt ?? null,
    deletedBy: options.deletedBy ?? null,
    seq: options.seq ?? faker.number.int({ min: 1, max: 500 }),
    linkCode: options.linkCode ?? `${faker.string.numeric(1)}${faker.string.alphanumeric({ length: linkCodeLength - 1, casing: 'lower' })}`,
  };
};

/** Mirrors `shareColumns`, for a row that is not shared. */
export const mockShareColumns = () => ({ shareCode: null, shared: false, sharedBy: null, shareEndsAt: null });

interface MockChannelColumns<T extends ChannelEntityType> extends MockTenantEntityColumns<T> {
  slug: string;
  thumbnailUrl: string | null;
  bannerUrl: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  publishedAt: string | null;
  archived: boolean;
  expiresAt: string | null;
  toolsConfig: ToolsConfig;
  path: string | null;
}

interface MockChannelColumnOptions extends Partial<Omit<MockChannelColumns<ChannelEntityType>, 'entityType' | 'path'>> {
  channelIds?: Partial<EntityIdColumns<ChannelEntityType, string>>;
}

/** Mirrors `channelColumns`, generated `path` included; `channelIds` serve only to compute `path`. */
export const mockChannelColumns = <T extends ChannelEntityType>(entityType: T, options: MockChannelColumnOptions = {}): MockChannelColumns<T> => {
  const base = mockTenantEntityColumns(entityType, options);
  return {
    ...base,
    slug: options.slug ?? slugFromName(base.name),
    thumbnailUrl: options.thumbnailUrl ?? null,
    bannerUrl: options.bannerUrl ?? null,
    createdBy: options.createdBy ?? null,
    updatedBy: options.updatedBy ?? null,
    publishedAt: options.publishedAt === undefined ? base.createdAt : options.publishedAt,
    archived: options.archived ?? false,
    expiresAt: options.expiresAt ?? null,
    toolsConfig: options.toolsConfig ?? {},
    path: hierarchy.computeChannelPath(entityType, { id: base.id, ...options.channelIds }),
  };
};
