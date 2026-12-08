import type { ComponentType } from 'react';
import { appConfig, type ChannelEntityType, isChannel, isProduct, type ProductEntityType } from 'shared';
import { onFrontendModuleRegister } from '~/lib/module';
import type { BundleSection } from '~/modules/bundle/types';
import type { IconComponent } from '~/modules/common/icons/types';
import type { MenuSectionOptions } from '~/modules/navigation/menu-sheet/section';
import type { ChannelListParams, ChannelListQuery, ChannelListQueryOptions, QueryOrgContext } from '~/query/types';
import type { ChannelRoute, ProductLocation } from '~/utils/channel-route';

/** Minimal structural query shape shared across heterogeneous query factories. */
export type QueryOptionsWithKey = { queryKey: readonly unknown[] };

export type ChannelListQueryMap = Partial<Record<ChannelEntityType, ChannelListQuery>>;

/** A channel entity's frontend registration, declared by its module: an app adding a channel edits no central map. */
export interface ChannelModuleConfig {
  entityType: ChannelEntityType;
  /** Menu sheet section for this channel; a channel without one stays out of the menu. */
  menuSection?: Omit<MenuSectionOptions, 'entityType'>;
  /**
   * List query behind the menu, the search sheet and parent pickers. Wrap the factory in an arrow so the binding is read at
   * call time: a direct reference throws "Cannot access X before initialization" when the file evaluates mid-cycle (Vite HMR).
   */
  listQuery?: (params: ChannelListParams) => QueryOptionsWithKey;
  /** The page a product homed in this channel opens on when the app shows it on another channel's page; undefined opens this channel's own. */
  productRoute?: (location: ProductLocation) => ChannelRoute | undefined;
  /** Keeps this channel's member-count column out of the members table until a user toggles it on. */
  hiddenMemberCount?: boolean;
  /** Reads one channel by id, for one a list leaves out, such as a project its reader is no member of, and for an export's scope. */
  readOne?: (params: ChannelReadParams) => Promise<{ id: string; name: string }>;
  /** How an export writes these rows; without one they take `defaultChannelBundleSection`. */
  bundleSection?: BundleSection;
}

export type ChannelReadParams = QueryOrgContext & { id: string };

/** A product entity's frontend registration, declared by its module. */
export interface ProductModuleConfig {
  entityType: ProductEntityType;
  /** Icon of this product's per-member stat column, shown when `appConfig.memberStatProductTypes` lists the type. */
  memberStatIcon?: IconComponent;
  /** Keeps this product's member-count column out of the members table until a user toggles it on. */
  hiddenMemberCount?: boolean;
  /**
   * Search param that opens one of these rows on the page that lists them: a sheet, a dialog, a
   * pinned row. A notification deep link sets it to the subject's id; the module that declares it
   * also declares it in that page's `validateSearch`, or the router strips it.
   */
  deepLinkParam?: string;
  /** Product that hosts this one on screen (a comment in its item); a deep link opens that host, at the notification's context id. */
  deepLinkHost?: ProductEntityType;
  /** How an export writes these rows; without one they take `defaultBundleSection`. */
  bundleSection?: BundleSection;
  /** The page that lists these rows when it is not their channel's own, such as a settings card its `hash` names; a deep link opens it. */
  pageRoute?: (location: ProductLocation) => ProductPageRoute;
  /**
   * What a share link's page shows of one of these rows, the frontend half of the backend module's `visitorView`. It
   * reads through the type's `open<Type>Share` and `presign<Type>ShareUrls` alone; a type without one opens nothing there.
   */
  visitorView?: ComponentType<VisitorViewProps>;
}

/** The share a visitor's page presents: the code comes from the page's fragment and stays in memory. */
export type VisitorViewProps = { tenantId: string; shareCode: string };

/** A product's own page, and the section of it a link scrolls to. */
export type ProductPageRoute = ChannelRoute & { hash?: string };

const channels = new Map<ChannelEntityType, ChannelModuleConfig>();
const products = new Map<ProductEntityType, ProductModuleConfig>();
/** Resolved once at registration: the menu sheet holds the section as a prop, so its identity stays put. */
const menuSections = new Map<ChannelEntityType, MenuSectionOptions>();
const hiddenMemberCounts = new Set<string>();
let listQueries: ChannelListQueryMap | null = null;

onFrontendModuleRegister(({ name, channel, product }) => {
  if (channel) {
    if (!isChannel(channel.entityType))
      throw new Error(`Module '${name}' declares channel '${channel.entityType}', which is no channel in the hierarchy`);
    channels.set(channel.entityType, channel);
    if (channel.menuSection) menuSections.set(channel.entityType, { ...channel.menuSection, entityType: channel.entityType });
    listQueries = null;
  }
  if (product) {
    if (!isProduct(product.entityType))
      throw new Error(`Module '${name}' declares product '${product.entityType}', which is no product in the hierarchy`);
    products.set(product.entityType, product);
  }
  const entity = channel ?? product;
  if (entity?.hiddenMemberCount) hiddenMemberCounts.add(entity.entityType);
});

/** The channel's menu sheet section, undefined when its module declares none. */
export const getMenuSection = (entityType: ChannelEntityType): MenuSectionOptions | undefined => menuSections.get(entityType);

/** The channel's list query, undefined when its module declares none. */
export const getChannelListQuery = (entityType: ChannelEntityType): ChannelListQuery | undefined => getChannelListQueries()[entityType];

/**
 * Every declared channel list query, keyed by entity type in `appConfig.channelEntityTypes` order. Registration
 * happens before first render and rebuilds the map when it does, so a caller that runs one hook per entry keeps
 * its hook count between renders.
 */
export function getChannelListQueries(): ChannelListQueryMap {
  if (listQueries) return listQueries;
  const map: ChannelListQueryMap = {};
  for (const entityType of appConfig.channelEntityTypes) {
    const listQuery = channels.get(entityType)?.listQuery;
    // A module's own key and row types are not assignable to the shared shape, so its options are cast where they are read.
    if (listQuery) map[entityType] = (params) => listQuery(params) as ChannelListQueryOptions;
  }
  listQueries = map;
  return map;
}

/** The single read of a channel, undefined when its module offers none. */
export const getChannelReader = (entityType: ChannelEntityType) => channels.get(entityType)?.readOne;

/** The page products homed in this channel open on, undefined when its module names none. */
export const getChannelProductRoute = (entityType: ChannelEntityType) => channels.get(entityType)?.productRoute;

/** The product an owned embedding keeps this one in, a task holding a file: its host on screen unless its module names one. */
const ownedHost = (entityType: ProductEntityType) =>
  appConfig.productEmbeddings.find(({ embeddedProductType, lifecycle }) => embeddedProductType === entityType && lifecycle === 'owned')
    ?.hostProductType;

/** Search params that open this product: its own and its on-screen host's. A deep link may send both: a route that declares neither strips both. */
export function getProductDeepLink(entityType: ProductEntityType): { param?: string; hostParam?: string } {
  const product = products.get(entityType);
  const host = product?.deepLinkHost ?? ownedHost(entityType);
  return { param: product?.deepLinkParam, hostParam: host ? products.get(host)?.deepLinkParam : undefined };
}

export const getDeclaredBundleSection = (entityType: ProductEntityType): BundleSection | undefined => products.get(entityType)?.bundleSection;

export const getDeclaredChannelBundleSection = (entityType: ChannelEntityType): BundleSection | undefined => channels.get(entityType)?.bundleSection;

export const getProductPageRoute = (entityType: ProductEntityType) => products.get(entityType)?.pageRoute;

export const getVisitorView = (entityType: ProductEntityType) => products.get(entityType)?.visitorView;

/** Icon for a product's per-member stat column; the members table falls back to a generic one. */
export const getMemberStatIcon = (entityType: ProductEntityType): IconComponent | undefined => products.get(entityType)?.memberStatIcon;

/** Whether this entity's `${type}Count` column starts hidden in the members table. */
export const isMemberCountHidden = (entityType: string): boolean => hiddenMemberCounts.has(entityType);
