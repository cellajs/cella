// review:unreviewed

import { ChevronDownIcon, InfoIcon, PlusIcon, Settings2Icon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hierarchy } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { AlertBanner } from '~/modules/common/alerter/alert-banner';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { CountBadge } from '~/modules/common/count-badge';
import { collapseMotion } from '~/modules/common/motion-presets';
import { TooltipButton } from '~/modules/common/tooltip-button';
import type { CanCheck } from '~/modules/entities/use-can';
import { FoldingChevron } from '~/modules/navigation/menu-sheet/folding-chevron';
import { menuListMotion } from '~/modules/navigation/menu-sheet/helpers/menu-list-motion';
import { foldedToggleLabel, menuGroup } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import { type MenuListState, useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import {
  activeUnseenChannelIds,
  menuUnseenChannelIds,
  useOrganizationUnseenCounts,
} from '~/modules/navigation/menu-sheet/helpers/use-menu-item-unseen-count';
import { MenuSheetHiddenGroup } from '~/modules/navigation/menu-sheet/hidden-group';
import { MenuSheetItemsList } from '~/modules/navigation/menu-sheet/items-list';
import { MenuSheetItemsListEdit } from '~/modules/navigation/menu-sheet/items-list-edit';
import { RowEndSlot } from '~/modules/navigation/menu-sheet/row-end-slot';
import { closeNavSheet } from '~/modules/navigation/nav-sheet';
import { navigationStore, useNavigationStore } from '~/modules/navigation/navigation-store';
import type { MenuSectionOptions, UserMenuItem } from '~/modules/navigation/types';
import { useUnseenCount } from '~/modules/seen/use-unseen-count';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import { useCurrentUser } from '~/modules/user/user-store';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/**
 * Whether the section's create flow is open to the person in one of `organizations`. Checks grants only for a channel
 * whose parent is the organization, the one parent known here.
 */
export const mayCreateIn = (can: CanCheck, { entityType, createAction, createsIn }: MenuSectionOptions, organizations: UserMenuItem[]) =>
  !!createAction &&
  (hierarchy.getParent(entityType) !== 'organization' ||
    organizations.some((organization) => can('create', entityType, organization) && (createsIn?.(organization) ?? true)));

/** False when nothing is listed and the person may create nothing: the section would hold its empty placeholder only. */
export const hasSectionContent = ({
  items,
  options,
  listState,
  canCreate,
}: Pick<MenuSheetSectionProps, 'items' | 'options' | 'listState' | 'canCreate'>) =>
  !!items.length || canCreate || !!options.emptyText || listState.isLoading || !!listState.error;

// Widens to the icon button's size-10. The clip would cut an outside focus ring: the buttons use `focus-inset`.
const widenClass = tw(
  'flex w-0 shrink-0 overflow-hidden opacity-0 transition-[width,margin-left,opacity] duration-200 ease-out motion-reduce:transition-opacity',
);
const widenOpenClass = tw('ml-2 w-10 opacity-100');

interface MenuSheetSectionProps {
  items: UserMenuItem[];
  options: MenuSectionOptions;
  /** Of the lists the section shows: rows that are not there yet, or could not be fetched, never show as none. */
  listState: MenuListState;
  /** Only a section beside others collapses: collapsing a lone one would hide the whole sheet. */
  hasSiblings?: boolean;
  organizationId?: string;
  /** False leaves out the create button; callers read it from {@link mayCreateIn}. */
  canCreate?: boolean;
  /** On a page of its own, the label is the page heading, the header does not stick and each row counts its organization's total. */
  surface?: 'sheet' | 'page';
  emptyState?: ReactNode;
}

export function MenuSheetSection(props: MenuSheetSectionProps) {
  return props.surface === 'page' ? <PageSection {...props} /> : <SectionView {...props} />;
}

/** On a page, an organization row counts everything its menu sheet lists. */
function PageSection(props: MenuSheetSectionProps) {
  const { menu } = useMenu(useCurrentUser().id);
  return <SectionView {...props} rowCounts={useOrganizationUnseenCounts(menu)} />;
}

interface SectionViewProps extends MenuSheetSectionProps {
  /** Unseen counts by row id, for rows that count nothing themselves. */
  rowCounts?: Map<string, number>;
}

function SectionView({
  items,
  options,
  listState,
  hasSiblings = false,
  organizationId,
  canCreate = true,
  surface = 'sheet',
  emptyState,
  rowCounts,
}: SectionViewProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm', false);

  const [isEditing, setIsEditing] = useState(false);

  // Own entries only: toggling one section re-renders that section alone
  const hiddenSectionKey = `${options.entityType}-hidden`;
  const isHiddenVisible = useNavigationStore((state) => state.activeSections[hiddenSectionKey] ?? true);
  const archivedSectionKey = `${options.entityType}-archived`;
  const isArchivedVisible = useNavigationStore((state) => state.activeSections[archivedSectionKey] ?? false);
  // Beside other sections the organization section starts collapsed: users seldom use it to navigate
  const isOpenByDefault = options.entityType !== 'organization';
  const canCollapse = hasSiblings && options.collapsible !== false;
  const isSectionVisible = useNavigationStore((state) => !canCollapse || (state.activeSections[options.entityType] ?? isOpenByDefault));
  const hiddenItems = items.filter((item) => menuGroup(item) === 'hidden');
  const hiddenCount = hiddenItems.length;
  const archivedItems = items.filter((item) => menuGroup(item) === 'archived');
  const activeChannelIds = activeUnseenChannelIds(items);

  const handleCreate =
    options.createAction && canCreate
      ? (ref: RefObject<HTMLButtonElement | null>) => {
          if (isMobile) closeNavSheet();
          options.createAction?.(ref, organizationId);
        }
      : undefined;

  const handleToggleEditing = () => setIsEditing(!isEditing);

  const handleToggleHidden = () => navigationStore.getState().setSectionOpen(hiddenSectionKey, !isHiddenVisible);

  const prepareHide = () => {
    if (isHiddenVisible) return false;
    navigationStore.getState().setSectionOpen(hiddenSectionKey, true);
    return !!hiddenCount;
  };

  const hasHiddenGroup = !!hiddenCount || (!!items.length && isEditing);
  const isUnlisted = !items.length && (listState.isLoading || !!listState.error);
  const failedList = listState.error && <ErrorPlaceholder error={listState.error} size="sm" onRetry={listState.retry} />;

  return (
    <div className="group/menu-section px-3" data-visible={isSectionVisible} data-surface={surface}>
      <MenuSheetSectionButton
        {...{ items, options, isEditing, isSectionVisible, surface }}
        isCollapsible={canCollapse}
        channelIds={activeChannelIds}
        onToggleEditing={handleToggleEditing}
        onCreate={handleCreate}
      />
      <AnimatePresence initial={false}>
        {isEditing && (
          <motion.div key="alert" {...collapseMotion} className="overflow-hidden">
            <AlertBanner id="menu_management" variant="info" className="my-2" icon={InfoIcon} animate>
              {t('c:configure_menu.text')}
            </AlertBanner>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {isSectionVisible &&
          (isUnlisted ? (
            <motion.div key="unlisted" {...menuListMotion}>
              {failedList || <MenuRowsSkeleton />}
            </motion.div>
          ) : emptyState && !items.length ? (
            <motion.div key="empty" {...menuListMotion}>
              {emptyState}
            </motion.div>
          ) : (
            <motion.ul key={options.entityType} {...menuListMotion}>
              {isEditing ? (
                <MenuSheetItemsListEdit entityType={options.entityType} items={items} group="active" prepareHide={prepareHide} />
              ) : (
                <MenuSheetItemsList entityType={options.entityType} items={items} group="active" rowCounts={rowCounts} />
              )}
              {hasHiddenGroup && (
                <li>
                  <MenuSheetHiddenGroup
                    entityType={options.entityType}
                    isOpen={isHiddenVisible}
                    onToggle={handleToggleHidden}
                    count={hiddenCount}
                    mode={
                      isEditing
                        ? { type: 'edit', dropItems: items }
                        : { type: 'view', channelIds: hiddenItems.flatMap((item) => menuUnseenChannelIds(item, true)) }
                    }
                  >
                    {isEditing ? (
                      <MenuSheetItemsListEdit entityType={options.entityType} items={items} group="hidden" />
                    ) : (
                      <MenuSheetItemsList entityType={options.entityType} items={items} group="hidden" rowCounts={rowCounts} />
                    )}
                  </MenuSheetHiddenGroup>
                </li>
              )}
              {!!archivedItems.length && (
                <li>
                  <MenuSheetHiddenGroup
                    entityType={options.entityType}
                    variant="archived"
                    isOpen={isArchivedVisible}
                    onToggle={() => navigationStore.getState().setSectionOpen(archivedSectionKey, !isArchivedVisible)}
                    count={archivedItems.length}
                    mode={
                      isEditing ? { type: 'edit' } : { type: 'view', channelIds: archivedItems.flatMap((item) => menuUnseenChannelIds(item, true)) }
                    }
                  >
                    {isEditing ? (
                      <MenuSheetItemsListEdit entityType={options.entityType} items={items} group="archived" />
                    ) : (
                      <MenuSheetItemsList entityType={options.entityType} items={items} group="archived" rowCounts={rowCounts} />
                    )}
                  </MenuSheetHiddenGroup>
                </li>
              )}
              {/* The nested list's failure: its rows are missing from the rows above */}
              {failedList && <li>{failedList}</li>}
            </motion.ul>
          ))}
      </AnimatePresence>
    </div>
  );
}

/** As high as the menu rows that take its place. */
function MenuRowsSkeleton() {
  return Array.from({ length: 3 }).map((_, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder.
    <div key={index} className="flex h-12 items-center gap-1">
      <Skeleton className="mx-3 size-8 shrink-0" />
      <Skeleton className="h-4 w-40" />
    </div>
  ));
}

interface MenuSheetSectionButtonProps {
  options: MenuSectionOptions;
  isEditing: boolean;
  isCollapsible: boolean;
  isSectionVisible: boolean;
  surface: 'sheet' | 'page';
  items: UserMenuItem[];
  channelIds: string[];
  onToggleEditing: () => void;
  onCreate?: (ref: RefObject<HTMLButtonElement | null>) => void;
}

/** Reads the unseen count itself: a count change re-renders this row alone. */
function MenuSheetSectionButton({
  items,
  channelIds,
  options,
  isEditing,
  isCollapsible,
  isSectionVisible,
  surface,
  onCreate,
  onToggleEditing,
}: MenuSheetSectionButtonProps) {
  const { t } = useTranslation();

  // Cumulative over the section's non-hidden, non-muted items and their subitems.
  const sectionUnseenCount = useUnseenCount(channelIds);
  const showsBadge = sectionUnseenCount > 0 && !isSectionVisible;
  // Rows neither hidden nor archived, subitems left out
  const activeCount = items.filter((item) => menuGroup(item) === 'active').length;

  const createButtonRef = useRef<HTMLButtonElement>(null);
  const hasSettings = isSectionVisible && items.length > 0;
  const Label = surface === 'page' ? 'h1' : 'div';

  return (
    <div className="bg-card sticky top-0 z-10 flex items-center pt-2 group-data-[surface=page]/menu-section:static group-data-[surface=page]/menu-section:bg-transparent">
      {isCollapsible ? (
        <Button
          onClick={() => {
            // Collapsing hides the button that ends editing
            if (isEditing) onToggleEditing();
            navigationStore.getState().setSectionOpen(options.entityType, !isSectionVisible);
          }}
          aria-expanded={isSectionVisible}
          aria-label={isSectionVisible ? undefined : foldedToggleLabel(t, t(options.label), activeCount, sectionUnseenCount)}
          // Inset focus ring: the next sticky header would cover one outside
          className="group/chevron-host group-label focus-inset aria-expanded:text-muted-foreground aria-expanded:hover:bg-hover aria-expanded:hover:text-foreground min-w-0 flex-1 gap-0 border-0 aria-expanded:bg-transparent"
          variant="ghost"
        >
          <span className="flex min-w-0 grow items-center gap-2">
            <span className="truncate">{t(options.label)}</span>
            {activeCount > 0 && (
              <span className="text-muted-foreground font-normal group-data-[visible=true]/menu-section:hidden">{activeCount}</span>
            )}
          </span>
          {showsBadge && (
            <RowEndSlot className="ml-2">
              <CountBadge count={sectionUnseenCount} className="shrink-0" />
            </RowEndSlot>
          )}
          <FoldingChevron
            icon={ChevronDownIcon}
            folded={showsBadge}
            className="ml-2 transition-transform duration-200 group-data-[visible=true]/menu-section:rotate-180"
          />
        </Button>
      ) : (
        // Sized to sit where a collapsible section's toggle shows its label
        <Label className="group-label group-data-[surface=page]/menu-section:text-foreground flex h-10 min-w-0 flex-1 items-center px-3 whitespace-nowrap group-data-[surface=page]/menu-section:text-lg group-data-[surface=page]/menu-section:font-semibold">
          {t(options.label)}
        </Label>
      )}

      <div inert={!hasSettings} className={cn(widenClass, hasSettings && widenOpenClass, 'max-sm:group-data-[surface=sheet]/menu-section:hidden')}>
        <TooltipButton toolTipContent={t('c:manage_content')} sideOffset={10}>
          <Button variant={isEditing ? 'secondary' : 'quiet'} size="icon" aria-pressed={isEditing} className="focus-inset" onClick={onToggleEditing}>
            <Settings2Icon className="size-5" />
          </Button>
        </TooltipButton>
      </div>
      {onCreate && (
        <div inert={!isSectionVisible} className={cn(widenClass, isSectionVisible && widenOpenClass)}>
          <TooltipButton toolTipContent={t('c:create')} sideOffset={22} side="right">
            <Button ref={createButtonRef} variant="quiet" size="icon" className="focus-inset" onClick={() => onCreate(createButtonRef)}>
              <PlusIcon className="size-5" />
            </Button>
          </TooltipButton>
        </div>
      )}
    </div>
  );
}
