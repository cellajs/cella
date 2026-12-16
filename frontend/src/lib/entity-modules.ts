// review:reviewed by:flipvanhaaren (2026-12-16, 939ebb63)

import type { LinkComponentProps } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { appConfig, type ChannelEntityType, isChannel, isProduct, type ProductEntityType } from 'shared';
import type { NotificationLinkSearch } from 'shared/notification-link';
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
  /** Reads a channel by id, including a channel no list holds. */
  readOne?: (params: ChannelReadParams) => Promise<{ id: string; name: string }>;
  /** How an export writes these rows; without one they take `defaultChannelBundleSection`. */
  bundleSection?: BundleSection;
}

export interface ChannelReadParams extends QueryOrgContext {
  id: string;
}

export interface ProductModuleConfig {
  entityType: ProductEntityType;
  /** Icon of this product's per-member stat column, shown when `appConfig.memberCountProductTypes` lists the type. */
  memberStatIcon?: IconComponent;
  /** Hides the member-count column in the members table until a user shows it. */
  hideMemberCount?: boolean;
  /** Search param that opens a row on its list page; the page's `validateSearch` must declare it too. */
  deepLinkParam?: string;
  /** Product that shows this product on screen; a deep link opens the host at the notification's context id. */
  deepLinkHost?: ProductEntityType;
  /** How an export writes these rows; without one they take `defaultBundleSection`. */
  bundleSection?: BundleSection;
  /** Where a deep link opens when the page that lists these rows is not their channel's page. */
  pageRoute?: (location: ProductLocation) => ProductPageRoute;
  /**
   * What a share link's page renders; it reads only through `open<Type>Share` and `presign<Type>ShareUrls`.
   * A type without one opens nothing there.
   */
  visitorView?: ComponentType<VisitorViewProps>;
}

/** The share a visitor's page presents: the code comes from the page's fragment and stays in memory. */
export interface VisitorViewProps {
  tenantId: string;
  shareCode: string;
}

/** Where a product sits. An inbox row's `contextId` is null when the subject has no grouping context. */
export interface ProductLocation extends Omit<NotificationLinkSearch, 'nid' | 'contextId'> {
  contextId?: string | null;
}

/** The page of a channel, with readable params and search. */
export interface ChannelRoute {
  to: LinkComponentProps['to'];
  params: Record<string, string>;
  search: Record<string, string>;
}

/** `hash` names the section a link scrolls to. */
export interface ProductPageRoute extends ChannelRoute {
  hash?: string;
}

const channels = new Map<ChannelEntityType, ChannelModuleConfig>();
const products = new Map<ProductEntityType, ProductModuleConfig>();
/** Resolved once at registration: the menu sheet holds the section as a prop, so its identity stays put. */
const menuSections = new Map<ChannelEntityType, MenuSectionOptions>();
const typesHidingMemberCount = new Set<string>();

interface EntityModule {
  name: string;
  channel?: ChannelModuleConfig;
  product?: ProductModuleConfig;
}

export function registerEntityModule({ name, channel, product }: EntityModule): void {
  if (channel) {
    if (!isChannel(channel.entityType))
      throw new Error(`Module '${name}' declares channel '${channel.entityType}', which is no channel in the hierarchy`);
    channels.set(channel.entityType, channel);
    if (channel.menuSection) menuSections.set(channel.entityType, { ...channel.menuSection, entityType: channel.entityType });
  }
  if (product) {
    if (!isProduct(product.entityType))
      throw new Error(`Module '${name}' declares product '${product.entityType}', which is no product in the hierarchy`);
    products.set(product.entityType, product);
  }
  const entity = channel ?? product;
  if (entity?.hideMemberCount) typesHidingMemberCount.add(entity.entityType);
}

export const getChannelModule = (entityType: ChannelEntityType) => channels.get(entityType);

export const getProductModule = (entityType: ProductEntityType) => products.get(entityType);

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

export const isMemberCountHidden = (entityType: string): boolean => typesHidingMemberCount.has(entityType);
