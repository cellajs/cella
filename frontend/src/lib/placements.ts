import type { ReactNode } from 'react';
import type { UserBase } from 'sdk';
import { type ChannelEntityType, type EntityActionType, hierarchy, type ProductEntityType } from 'shared';
import { type ChannelSlot, type Slot, surfaceArrangement } from 'shared/placements';
import { type ContextRole, type SlotToolsConfig, stackSlotConfigs, type ToolsConfig } from 'shared/tools-config';
import type { TKey } from '~/lib/i18n-locales';
import { onFrontendModuleRegister } from '~/lib/module';
import type { EnrichedChannel } from '~/modules/entities/types';
import type { MeUser } from '~/modules/me/types';
import type { EnrichedOrganization } from '~/modules/organization/types';

/** `archive`: update a channel even when archived. `people`: read the channel's people. `create:<product>`: create that product in the channel. */
export type PlacementGrant = EntityActionType | 'archive' | 'people' | `create:${ProductEntityType}`;

/** Fields of a placed tab or tool; route tabs reuse them in `staticData.navTab`. */
export interface PlacementDescriptor {
  /** Stable: stored configs, anchors, tab ids and React keys use it. */
  id: string;
  label: TKey;
  /** Key interpolated into `label`. */
  resource?: TKey;
  /** One sentence, shown where placements are arranged. */
  description?: TKey;
  /** Lower first, 50 by default. Settings slots put built-ins at 10/20, archive at 85 and the danger zone at 90. */
  order?: number;
  /** Hidden unless the consumer passes this grant. */
  requires?: PlacementGrant;
  /** Context-role pairs that may see this placement. A UI condition, never data authorization. */
  visibleTo?: ContextRole[];
  /** Channel-stored config cannot hide a locked placement (reorder still works); the app's `surfaces` entry still can. */
  locked?: boolean;
}

/** Render context per channel type, augmented by apps via `declare module '~/lib/placements'`. */
export interface ChannelEntityByType {
  organization: EnrichedOrganization;
}

export type ChannelEntityContext<C extends ChannelEntityType> = EnrichedChannel &
  (C extends keyof ChannelEntityByType ? ChannelEntityByType[C] : unknown);

type ChannelSettingsSlotContexts = { [C in ChannelEntityType as `${C}.settings`]: ChannelEntityContext<C> };

type ChannelTabsSlotContexts = { [C in ChannelEntityType as `${C}.tabs`]: ChannelEntityContext<C> };

/** Render context of the profile page; `organizationId` is set when an organization route opened the page. */
interface UserProfileContext {
  user: UserBase;
  organizationId?: string;
  isSheet: boolean;
}

/** The context `render` receives in each slot. */
export interface SlotContexts extends ChannelSettingsSlotContexts, ChannelTabsSlotContexts {
  /** The consumer passes no grants or pairs. */
  'account.settings': MeUser;
  /** A group per tool below the appearance group. No context: these are settings of this device. */
  'account.preferences': undefined;
  /** Stacked below the built-in content; the consumer passes no grants or pairs. */
  'home.sections': MeUser;
  /** Stacked below the header, with no grants or pairs. Each tool renders its container. */
  'user.profile': UserProfileContext;
  /** The system admin panel's tab bar, which shows no entity. */
  'system.tabs': undefined;
}

/** Fails to compile unless `SlotContexts` covers exactly the app's slots. */
type _SlotsCovered = [keyof SlotContexts] extends [Slot] ? ([Slot] extends [keyof SlotContexts] ? true : never) : never;
const _slotsCovered: _SlotsCovered = true;
void _slotsCovered;

interface SlotToolFields {
  'account.preferences': {
    /** Rendered after the panel toggle's label while the panel is closed. */
    indicator?: () => ReactNode;
  };
  'home.sections': {
    /** Loads code and data in the home route's loader, which keeps a late section from shifting the page. */
    preload?: () => Promise<unknown>;
  };
}

/** `render` returns the tool's whole content and lazy-loads heavy UI. */
type ToolFor<S extends Slot> = PlacementDescriptor & {
  slot: S;
  render: (context: SlotContexts[S]) => ReactNode;
} & (S extends keyof SlotToolFields ? SlotToolFields[S] : unknown);

export type Tool = { [S in Slot]: ToolFor<S> }[Slot];

export type { Slot };

/** Render context erased, which lets every slot family share one map. */
type RegisteredTool = PlacementDescriptor & { slot: string; render: (context: never) => ReactNode };

const bySlot = new Map<string, RegisteredTool[]>();

function assertContextRoles(tool: Tool): void {
  for (const pair of tool.visibleTo ?? []) {
    const dot = pair.indexOf('.');
    const channelType = pair.slice(0, dot);
    const role = pair.slice(dot + 1);
    const roles = hierarchy.getRoles(channelType) as readonly string[];
    if (!roles.includes(role)) throw new Error(`Tool '${tool.id}' declares invalid context-role pair '${pair}' (slot '${tool.slot}')`);
  }
}

/** A tab that data adds to a channel's bar. `id` is the `$tool` param and its key in the stored order; a channel cannot hide the tab. */
export interface DataTab {
  id: string;
  title: string;
}

/** Puts a `DataTab` that the channel's stored order does not name after every declared tab. */
export const dataTabOrder = Number.MAX_SAFE_INTEGER;

onFrontendModuleRegister((module) => {
  for (const tool of module.tools ?? []) {
    assertContextRoles(tool);
    const list = bySlot.get(tool.slot) ?? [];
    list.push(tool);
    list.sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
    bySlot.set(tool.slot, list);
  }
});

export function getTools<S extends Slot>(slot: S): (ToolFor<S> & { order: number })[] {
  const registered = bySlot.get(slot) ?? [];
  // Cast: registration erased the render context; the slot key guarantees the family's shape
  return registered.map((tool) => ({ ...tool, order: tool.order ?? 50 })) as (ToolFor<S> & { order: number })[];
}

/** For a slot id known only at runtime, with `order` as declared. */
export function getSlotDescriptors(slot: string): (PlacementDescriptor & { slot: string })[] {
  return bySlot.get(slot) ?? [];
}

type Arrangeable = Pick<PlacementDescriptor, 'id' | 'requires' | 'visibleTo' | 'locked'> & { order: number };

/** Puts back the `stored` ids that `arranged` lacks, each after every id stored before it; a leading id goes first. */
export function keepUnshownIds(stored: readonly string[], arranged: readonly string[]): string[] {
  const result = [...arranged];
  let after = -1;
  for (const id of stored) {
    const at = result.indexOf(id);
    if (at >= 0) after = Math.max(after, at);
    else result.splice(++after, 0, id);
  }
  return result;
}

/** Items named in `order` first, in its sequence; the rest after them, by `item.order`. */
function orderByIds<T extends Arrangeable>(items: T[], order: readonly string[]): T[] {
  const rank = new Map<string, number>();
  for (const id of order) if (!rank.has(id)) rank.set(id, rank.size);
  const rankOf = (item: T) => rank.get(item.id) ?? rank.size;
  return [...items].sort((a, b) => rankOf(a) - rankOf(b) || a.order - b.order);
}

export interface ResolvePlacementOptions {
  /** Grants the actor holds; placements declaring `requires` hide without a match. */
  grants?: readonly PlacementGrant[];
  /** Context-role pairs the actor holds; placements declaring `visibleTo` hide without a match. */
  pairs?: readonly ContextRole[];
  /** Channel-stored arrangement for this slot (order + hidden), reconciled fail-closed. */
  slotConfig?: SlotToolsConfig;
}

/** A channel row's layer and, below the organization, the layer of the channels above it. */
export interface ArrangedChannel {
  toolsConfig?: ToolsConfig;
  /** Open to other fields: the organization's `included` has no `inheritedToolsConfig` and shares no field with this type. */
  included?: { inheritedToolsConfig?: ToolsConfig; [field: string]: unknown };
}

/** The inherited layer with the row's layer on top; a row that lacks the inherited layer uses its layer alone until refetched. */
export const channelSlotConfig = (channel: ArrangedChannel, slot: ChannelSlot): SlotToolsConfig | undefined =>
  stackSlotConfigs(channel.included?.inheritedToolsConfig?.[slot], channel.toolsConfig?.[slot]);

/** Ignores `requires` and `visibleTo`. */
export function isPlacementHidden(slot: Slot, item: Arrangeable, options: Pick<ResolvePlacementOptions, 'slotConfig'> = {}): boolean {
  if (surfaceArrangement(slot)?.hidden?.includes(item.id)) return true;
  return !item.locked && (options.slotConfig?.hidden ?? []).includes(item.id);
}

/** A slot's placements in display order, including those the channel hides: the list a channel arranges. */
export function arrangePlacements<T extends Arrangeable>(slot: Slot, items: T[], slotConfig?: SlotToolsConfig): T[] {
  const { order = [], hidden = [] } = surfaceArrangement(slot) ?? {};
  const shown = items.filter((item) => !hidden.includes(item.id));
  return orderByIds(shown, [...(slotConfig?.order ?? []), ...order]);
}

/** `arrangePlacements` narrowed to what a viewer sees. */
export function resolvePlacementList<T extends Arrangeable>(slot: Slot, items: T[], options: ResolvePlacementOptions = {}): T[] {
  const { grants = [], pairs = [], slotConfig } = options;

  const visible = items
    .filter((item) => !isPlacementHidden(slot, item, { slotConfig }))
    .filter((item) => !item.requires || grants.includes(item.requires))
    .filter((item) => !item.visibleTo || item.visibleTo.some((pair) => pairs.includes(pair)));

  return arrangePlacements(slot, visible, slotConfig);
}
