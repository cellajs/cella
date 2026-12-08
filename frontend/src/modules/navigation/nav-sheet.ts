import i18n from 'i18next';
import type { ReactNode, RefObject } from 'react';
import { appConfig } from 'shared';
import { navSheetId, type SheetData, sheeter } from '~/modules/common/sheeter/use-sheeter';
import type { UserMenuItem } from '~/modules/me/types';
import { navigationStore } from '~/modules/navigation/navigation-store';
import type { NavItemId } from '~/modules/navigation/types';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const navSheetClassName = cn(
  tw(
    'xs:max-w-nav-sheet sm:w-nav-sheet [--sheet-bg:var(--card)] max-sm:[--sheet-edge-shadow:0_0_2px_5px_rgba(0,0,0,0.1)] sm:z-90 sm:in-[.keep-nav-open]:border-r sm:in-[.keep-nav-open]:shadow-none dark:max-sm:[--sheet-edge-shadow:0_0_2px_5px_rgba(255,255,255,0.05)]',
  ),
  appConfig.navigation.navBar ? 'sm:left-(--container-sidebar-collapsed)' : 'sm:left-0',
);

type SheetOrganization = Pick<UserMenuItem, 'id' | 'name'>;

/** The content key omits the organization: the menu sheet fades between organizations itself. */
const navSheetIdentity = (id: NavItemId, organization?: SheetOrganization) => ({ title: organization?.name ?? i18n.t(`c:${id}`), contentKey: id });

interface OpenNavSheetOptions {
  /** The organization the menu sheet shows alone. */
  organization?: SheetOrganization;
  /** Opens over the menu sheet, for a layout with no nav bar to open this sheet from. */
  stacked?: boolean;
}

export function openNavSheet(
  id: NavItemId,
  content: ReactNode,
  triggerRef: RefObject<HTMLButtonElement | null>,
  { organization, stacked = false }: OpenNavSheetOptions = {},
) {
  navigationStore.getState().setNavSheetOpen(id, organization?.id);

  const data: Omit<SheetData, 'id'> = {
    triggerRef,
    ...navSheetIdentity(id, organization),
    side: 'left',
    headerClassName: 'hidden',
    modal: 'trap-focus',
    className: navSheetClassName,
    onClose: () => navigationStore.getState().setNavSheetOpen(null),
  };

  if (stacked) {
    sheeter.getState().create(content, { ...data, id: `${id}-sheet`, disablePointerDismissal: true });
    return;
  }
  // The sheeter disables outside-press while pinned; `true` here would suppress outside presses in every state.
  sheeter.getState().replace(content, { ...data, id: navSheetId, disablePointerDismissal: false, autoScrollOnDrag: 'vertical' });
}

/** Shows `organization` alone in the open menu sheet. */
export function showMenuOrganization(organization: SheetOrganization) {
  navigationStore.getState().setNavSheetOpen('menu', organization.id);
  sheeter.getState().update(navSheetId, navSheetIdentity('menu', organization));
}

export function closeStackedNavSheet() {
  const { navSheetOpen } = navigationStore.getState();
  if (navSheetOpen) sheeter.getState().remove(`${navSheetOpen}-sheet`);
}

export function closeNavSheet() {
  navigationStore.getState().setNavSheetOpen(null);
  sheeter.getState().remove(navSheetId);
}
