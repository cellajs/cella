// review:reviewed by:flipvanhaaren (2026-12-16, 939ebb63)

import type { LinkComponentProps } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { appConfig, type ChannelEntityType, hierarchy, type ProductEntityType } from 'shared';
import type { ProductLocation } from 'shared/notification-link';
import type { BundleSection } from '~/modules/bundle/types';
import type { IconComponent } from '~/modules/common/icons/types';
import type { MenuSectionOptions } from '~/modules/navigation/types';
import type { ChannelListParams, ChannelListQuery, QueryOrgContext } from '~/query/types';

interface QueryOptionsWithKey {
  queryKey: readonly unknown[];
}

/** Declared by the channel's module: an app adding a channel edits no central map. */
export interface ChannelModuleConfig {
  entityType: ChannelEntityType;
  /** Without it, the channel stays out of the menu sheet. */
  menuSection?: Omit<MenuSectionOptions, 'entityType'>;
  /** Wrap the factory in an arrow: a direct reference throws in a Vite HMR import cycle. */
  listQuery?: (params: ChannelListParams) => QueryOptionsWithKey;
  /** Where a product homed here opens from another channel's page; undefined opens this channel's page. */
  productRoute?: (location: ProductLocation) => ChannelRoute | undefined;
  /** Hides the member-count column in the members table until a user shows it. */
  hideMemberCount?: boolean;
  /** Fetches a channel by id, including a channel no list holds. */
  fetchOne?: (params: ChannelFetchParams) => Promise<{ id: string; name: string }>;
  /** How an export writes these rows; without one they take `defaultChannelBundleSection`. */
  bundleSection?: BundleSection;
}

export interface ChannelFetchParams extends QueryOrgContext {
  id: string;
}

/** A channel of the menu whose lists the background fill primes; an organization's `channelId` is its own id. */
export interface BackgroundFillPlace {
  organizationId: string;
  channelType: ChannelEntityType;
  channelId: string;
}

/** Options of a standard or infinite list query. */
export interface BackgroundFillQuery extends QueryOptionsWithKey {
  getNextPageParam?: unknown;
}

export interface ProductModuleConfig {
  entityType: ProductEntityType;
  /** Icon of this product's per-member stat column, shown when `appConfig.memberCountProductTypes` lists the type. */
  memberStatIcon?: IconComponent;
  /** Hides the member-count column in the members table until a user shows it. */
  hideMemberCount?: boolean;
  /** Search param that opens a row on its list page; the page's `validateSearch` must declare it too. */
  deepLinkParam?: string;
  /** Product that shows this product on screen; a deep link opens the host at the notification's thread id. */
  deepLinkHost?: ProductEntityType;
  /** How an export writes these rows; without one they take `defaultBundleSection`. */
  bundleSection?: BundleSection;
  /** The canonical list the background fill primes for a channel; undefined for a channel without one of its own. Wrap the factory in an arrow, as `listQuery`. */
  backgroundFill?: (place: BackgroundFillPlace) => BackgroundFillQuery | undefined;
  /** Where a deep link opens when the page that lists these rows is not their channel's page. */
  pageRoute?: (location: ProductLocation) => ProductPageRoute;
  /** Visitor view for shared rows (reads only via `open<Type>Share` and `presignAttachmentShareUrls`). A `lazyNamed` view brings the `preload` the share page's loader calls. */
  visitorView?: ComponentType<VisitorViewProps> & { preload?: () => Promise<unknown> };
}

/** The shared row a visitor's page presents: its link code comes from the page's fragment. */
export interface VisitorViewProps {
  entityType: ProductEntityType;
  linkCode: string;
}

/** The page of a channel, with readable params and search. */
export interface ChannelRoute {
  to: LinkComponentProps['to'];
  params: Record<string, string>;
  search: Record<string, string>;
}

/** `hash` specifies the anchor section to scroll to. */
export interface ProductPageRoute extends ChannelRoute {
  hash?: string;
}

const channels = new Map<ChannelEntityType, ChannelModuleConfig>();
const products = new Map<ProductEntityType, ProductModuleConfig>();
// Cached once at registration to keep stable prop identity for the menu sheet.
const menuSections = new Map<ChannelEntityType, MenuSectionOptions>();
const typesHidingMemberCount = new Set<string>();

interface EntityModule {
  name: string;
  channel?: ChannelModuleConfig;
  product?: ProductModuleConfig;
}

export function registerEntityModule({ name, channel, product }: EntityModule): void {
  if (channel) {
    if (!hierarchy.isChannel(channel.entityType))
      throw new Error(`Module '${name}' declares channel '${channel.entityType}', which is no channel in the hierarchy`);
    channels.set(channel.entityType, channel);
    if (channel.menuSection) menuSections.set(channel.entityType, { ...channel.menuSection, entityType: channel.entityType });
  }
  if (product) {
    if (!hierarchy.isProduct(product.entityType))
      throw new Error(`Module '${name}' declares product '${product.entityType}', which is no product in the hierarchy`);
    products.set(product.entityType, product);
  }
  const entity = channel ?? product;
  if (entity?.hideMemberCount) typesHidingMemberCount.add(entity.entityType);
}

export const getChannelModule = (entityType: ChannelEntityType) => channels.get(entityType);

export const getProductModule = (entityType: ProductEntityType) => products.get(entityType);

/** The lists every product module primes for a channel. */
export const getBackgroundFills = (place: BackgroundFillPlace): BackgroundFillQuery[] =>
  [...products.values()].flatMap(({ backgroundFill }) => backgroundFill?.(place) ?? []);

export const getMenuSection = (entityType: ChannelEntityType): MenuSectionOptions | undefined => menuSections.get(entityType);

// Cast: a module's key and row types are not assignable to the shared shape.
export const getChannelListQuery = (entityType: ChannelEntityType) => channels.get(entityType)?.listQuery as ChannelListQuery | undefined;

const ownedHost = (entityType: ProductEntityType) =>
  appConfig.productEmbeddings.find(({ embeddedProductType, lifecycle }) => embeddedProductType === entityType && lifecycle === 'owned')
    ?.hostProductType;

/** This product's search param and its on-screen host's; a deep link may send both. */
export function getProductDeepLink(entityType: ProductEntityType): { param?: string; hostParam?: string } {
  const product = products.get(entityType);
  const host = product?.deepLinkHost ?? ownedHost(entityType);
  return { param: product?.deepLinkParam, hostParam: host ? products.get(host)?.deepLinkParam : undefined };
}

/** The search params that open a product; the value of each is a row id. */
export const getDeepLinkParams = (): string[] => [...new Set([...products.values()].flatMap(({ deepLinkParam }) => deepLinkParam ?? []))];

export const isMemberCountHidden = (entityType: string): boolean => typesHidingMemberCount.has(entityType);
