import { faker } from '@faker-js/faker';
import { type ChannelEntityType, type EntityIdColumns, type EntityType, hierarchy, type ProductEntityType } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import { mockTenantId, mockUuid } from '#/mocks/mock-ids';
import { mockPastIsoDate } from '#/mocks/mock-past-iso-date';
import { mockStx } from '#/mocks/mock-stx';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { slugFromName } from '#/utils/slug';

type TenantEntityType = Exclude<EntityType, 'user'>;

type MockTenantEntityColumns<T extends TenantEntityType> = {
  createdAt: string;
  id: string;
  entityType: T;
  tenantId: string;
  name: string;
  updatedAt: string | null;
};

type MockTenantEntityColumnOptions = Partial<Omit<MockTenantEntityColumns<TenantEntityType>, 'entityType'>>;

/** Mirrors `tenantEntityColumns`. Runs inside the caller's faker seed, so composing it needs no nested reset. */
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

type MockProductColumns<T extends ProductEntityType> = MockTenantEntityColumns<T> & {
  stx: StxBase;
  description: string | null;
  keywords: string;
  createdBy: string | null;
  updatedBy: string | null;
  deletedAt: string | null;
  deletedBy: string | null;
  public: boolean;
  seq: number;
};

type MockProductColumnOptions = Partial<Omit<MockProductColumns<ProductEntityType>, 'entityType'>>;

/** Mirrors `productColumns`. Entity-specific and hierarchy-derived columns stay in the owning module. */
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
    public: options.public ?? false,
    seq: options.seq ?? faker.number.int({ min: 1, max: 500 }),
  };
};

/** Mirrors `shareColumns`, for a row that is not shared. */
export const mockShareColumns = () => ({ shareCode: null, shared: false, sharedBy: null, shareEndsAt: null });

type MockChannelColumns<T extends ChannelEntityType> = MockTenantEntityColumns<T> & {
  slug: string;
  code: string;
  thumbnailUrl: string | null;
  bannerUrl: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  publishedAt: string | null;
  public: boolean;
  archived: boolean;
  toolsConfig: ToolsConfig;
  path: string | null;
};

type MockChannelColumnOptions = Partial<Omit<MockChannelColumns<ChannelEntityType>, 'entityType' | 'path'>> & {
  channelIds?: Partial<EntityIdColumns<ChannelEntityType, string>>;
};

/** Mirrors `channelColumns` including the generated path; `channelIds` only feeds the DB path rule. */
export const mockChannelColumns = <T extends ChannelEntityType>(entityType: T, options: MockChannelColumnOptions = {}): MockChannelColumns<T> => {
  const base = mockTenantEntityColumns(entityType, options);
  return {
    ...base,
    slug: options.slug ?? slugFromName(base.name),
    // An insert takes the code its trigger draws, whatever this says
    code: options.code ?? `${faker.string.numeric(1)}${faker.string.alphanumeric({ length: 6, casing: 'lower' })}`,
    thumbnailUrl: options.thumbnailUrl ?? null,
    bannerUrl: options.bannerUrl ?? null,
    createdBy: options.createdBy ?? null,
    updatedBy: options.updatedBy ?? null,
    publishedAt: options.publishedAt === undefined ? base.createdAt : options.publishedAt,
    public: options.public ?? false,
    archived: options.archived ?? false,
    toolsConfig: options.toolsConfig ?? {},
    path: hierarchy.computeChannelPath(entityType, { id: base.id, ...options.channelIds }),
  };
};
