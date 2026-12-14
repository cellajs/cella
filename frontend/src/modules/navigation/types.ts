// review:unreviewed

import type { ComponentType, ReactNode, RefObject } from 'react';
import type { MembershipBase } from 'sdk';
import type { ChannelEntityType, MenuSection } from 'shared';
import type { IconComponent } from '~/modules/common/icons/types';
import type { EnrichedChannel } from '~/modules/entities/types';
import type { navItems } from '~/modules/navigation/nav-items';
import type { DraggableItemData } from '~/utils/get-draggable-item-data';

export type UserMenu = Record<MenuSection['entityType'], UserMenuItem[]>;

export interface UserMenuItem extends EnrichedChannel {
  membership: MembershipBase;
  submenu?: UserMenuItem[];
}

export type MenuItemDragData = DraggableItemData<UserMenuItem, 'menuItem'>;

export type NavItemId = (typeof navItems)[number]['id'];

/** A result opened from AppSearch, by reference: the query cache holds the entity. */
export interface RecentSelection {
  entityType: ChannelEntityType | 'user';
  id: string;
}

/** `isActive` while the item's sheet is open; `className` positions the badge per bar. */
export interface NavBadgeProps {
  isActive: boolean;
  className?: string;
}

export interface NavItem {
  id: NavItemId;
  icon: IconComponent;
  type: 'base' | 'floating' | 'footer' | 'hidden';
  sheet?: () => ReactNode;
  action?: (ref: RefObject<HTMLButtonElement | null>) => void;
  href?: string;
  /** Draws the icon in place of `icon` alone, which it receives; `className` holds the base icon classes. */
  iconComponent?: ComponentType<{ className?: string; icon: IconComponent }>;
  /** Renders over the button. */
  badge?: ComponentType<NavBadgeProps>;
  /** Renders at the button's bottom right; `className` positions it per bar. */
  mark?: ComponentType<{ className?: string }>;
}
