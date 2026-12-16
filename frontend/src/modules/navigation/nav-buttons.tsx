// review:unreviewed

import { type ReactNode, type Ref, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useTriggerNavItem } from '~/modules/navigation/trigger-nav-item';
import type { NavItem } from '~/modules/navigation/types';
import { SidebarMenuButton, SidebarMenuItem } from '~/modules/ui/sidebar';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const { sidebarTextLabels } = appConfig.theme.navigation;

interface NavItemButtonProps {
  navItem: NavItem;
  isActive: boolean;
  isCollapsed: boolean;
}

/** The button's 4px inset from the sidebar edge, plus a 4px gap outside it. */
const tooltipSideOffset = 8;

/** Larger below sm, where the bottom bar shows the icons. */
const navItemIconClass = tw('size-6 shrink-0 transition-transform group-hover:scale-110 sm:size-5');

function NavItemIcon({ navItem }: { navItem: NavItem }) {
  if (navItem.iconComponent) {
    const ItemIcon = navItem.iconComponent;
    return <ItemIcon className={navItemIconClass} icon={navItem.icon} />;
  }

  const Icon = navItem.icon;
  return <Icon className={navItemIconClass} />;
}

interface NavItemBadgeProps {
  navItem: NavItem;
  isActive: boolean;
  className?: string;
}

function NavItemBadge({ navItem, isActive, className }: NavItemBadgeProps) {
  if (!navItem.badge) return null;
  const ItemBadge = navItem.badge;
  return <ItemBadge isActive={isActive} className={className} />;
}

interface SidebarNavButtonProps {
  label: string;
  isCollapsed: boolean;
  onClick: () => void;
  isActive?: boolean;
  /** Sets `aria-current`; the caller draws the cue. */
  isCurrent?: boolean;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
  itemClassName?: string;
  /** The icon. */
  children: ReactNode;
  badge?: ReactNode;
}

export function SidebarNavButton({
  label,
  isCollapsed,
  onClick,
  isActive,
  isCurrent,
  ref,
  className,
  itemClassName,
  children,
  badge,
}: SidebarNavButtonProps) {
  const showTooltip = isCollapsed || !sidebarTextLabels;

  return (
    <SidebarMenuItem className={cn('flex', itemClassName)}>
      <SidebarMenuButton
        ref={ref}
        size="lg"
        data-collapsed={isCollapsed}
        tooltip={{ children: label, hidden: !showTooltip, sideOffset: tooltipSideOffset }}
        onClick={onClick}
        isActive={isActive}
        aria-current={isCurrent || undefined}
        // Hover scales the icon and adds no fill: a fill means only that the button's sheet is open
        className={cn(
          'group text-foreground data-[collapsed=true]:w-sidebar-collapsed focus-inset h-14 justify-center transition-[width] duration-200 ease-linear data-[active=false]:hover:bg-transparent [&>svg]:size-5',
          className,
        )}
      >
        {children}
        {!sidebarTextLabels && <span className="sr-only">{label}</span>}
        {badge}
        {sidebarTextLabels && (
          <span className="overflow-hidden pl-1.5 font-medium whitespace-nowrap transition-[opacity,width] duration-200 ease-linear group-data-[collapsed=true]:w-0 group-data-[collapsed=true]:opacity-0">
            {label}
          </span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function SidebarNavItemButton({
  navItem,
  isActive,
  isCollapsed,
  itemClassName,
}: NavItemButtonProps & Pick<SidebarNavButtonProps, 'itemClassName'>) {
  const { t } = useTranslation();
  const triggerNavItem = useTriggerNavItem();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const label = t(`c:${navItem.id}`);

  return (
    <SidebarNavButton
      ref={buttonRef}
      {...{ label, isCollapsed, isActive, itemClassName }}
      onClick={() => triggerNavItem(navItem.id, buttonRef)}
      className="relative"
      badge={
        <>
          <NavItemBadge navItem={navItem} isActive={isActive} className="top-2 left-8" />
          {navItem.statusBadge && <navItem.statusBadge className="bottom-2 left-8" />}
        </>
      }
    >
      <NavItemIcon navItem={navItem} />
    </SidebarNavButton>
  );
}

export function BottomBarNavItemButton({ navItem, isActive }: Omit<NavItemButtonProps, 'isCollapsed'>) {
  const { t } = useTranslation();
  const triggerNavItem = useTriggerNavItem();
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <button
      ref={buttonRef}
      type="button"
      id={`${navItem.id}-nav`}
      data-active={isActive}
      onClick={() => triggerNavItem(navItem.id, buttonRef)}
      className="group active:press text-foreground hover:bg-background/35 data-[active=true]:bg-background/35 relative flex size-14 items-center justify-center rounded-md"
    >
      <NavItemIcon navItem={navItem} />
      <span className="sr-only">{t(`c:${navItem.id}`)}</span>
      <NavItemBadge navItem={navItem} isActive={isActive} className="top-1 right-1" />
      {navItem.statusBadge && <navItem.statusBadge className="right-1 bottom-1" />}
    </button>
  );
}
