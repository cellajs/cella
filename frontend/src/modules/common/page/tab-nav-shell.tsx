// review:unreviewed

import { useRender } from '@base-ui/react/use-render';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { type PageHeaderContent, PageTitle, useTitleInTabRow } from '~/modules/common/page/header';
import { ActiveTabMarker, type TabIndicator, TabIndicatorBar } from '~/modules/common/page/tab-indicator';
import { StickyBox } from '~/modules/common/sticky-box';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const truncateMiddle = (text: string, maxLength: number) => {
  if (text.length <= maxLength) return text;
  const edgeLength = Math.floor((maxLength - 1) / 2);
  return `${text.slice(0, edgeLength)}…${text.slice(-edgeLength)}`;
};

// A tab in a row that holds the page's title is 64 px high, level with the sidebar's first button
const tabNavItemClass = tw(
  'focus-effect focus-inset group/tab text-muted-foreground standalone:[-webkit-touch-callout:none] hover:text-foreground focus-visible:text-foreground data-[active=true]:text-foreground relative rounded-sm px-2 py-3 font-medium transition-colors select-none group-data-title-row/sticky:py-5 last:mr-4 lg:px-4',
);

/** A translation key, or `text` shown as written. */
export type TabLabel = { label: TKey } | { text: string };

type TabNavLabelProps = TabLabel & { icon?: ReactNode };

function TabNavLabel({ icon, ...caption }: TabNavLabelProps) {
  const { t } = useTranslation();
  const text = 'text' in caption ? caption.text : t(caption.label);
  const shortText = truncateMiddle(text, 20);
  return (
    <span className={cn('group-active/tab:press block', icon && 'flex items-center gap-1.5')} title={shortText === text ? undefined : text}>
      {icon}
      {shortText}
    </span>
  );
}

type TabNavItemProps = TabNavLabelProps & {
  /** The tab's link or button. */
  render: useRender.RenderProp;
  active: boolean;
  indicator: TabIndicator;
};

export function TabNavItem({ render, active, indicator, ...caption }: TabNavItemProps) {
  return useRender({
    render,
    props: {
      className: tabNavItemClass,
      'data-active': active || undefined,
      children: (
        <>
          <TabNavLabel {...caption} />
          {active && <ActiveTabMarker indicator={indicator} />}
        </>
      ),
    },
  });
}

interface TabNavShellProps {
  /** The page's header: a stuck row shows its avatar and name. */
  header?: PageHeaderContent;
  className?: string;
  indicator?: TabIndicator;
  /** After the tabs, outside the row that scrolls sideways. */
  end?: ReactNode;
  children: ReactNode;
}

/** Container queries size the left cell: the shell also fits inside a sheet. */
export function TabNavShell({ header, className, indicator, end, children }: TabNavShellProps) {
  const titleHeader = useTitleInTabRow() ? header : undefined;

  return (
    <StickyBox
      publishVar="--sticky-stack-nav"
      data-title-row={titleHeader ? true : undefined}
      className={cn(
        'group/sticky bg-background after:bg-border @container z-80 grid grid-cols-[1fr_auto_1fr] pb-px after:absolute after:inset-x-0 after:bottom-0 after:h-px sm:after:inset-x-3',
        className,
      )}
    >
      {titleHeader ? (
        <div className="col-start-1 flex min-w-0 items-center pl-4">
          <PageTitle {...titleHeader} />
        </div>
      ) : (
        <div className="col-start-1 hidden min-w-max items-center transition-opacity duration-300 @2xl:group-data-stuck/sticky:flex starting:opacity-0">
          {header && <EntityAvatar className="m-3 mr-2 size-5" entity={header.entity} />}
          {header && <div className="hidden max-w-42 truncate text-sm leading-5 font-semibold @4xl:block">{header.entity.name}</div>}
        </div>
      )}
      {/* Each fade is no wider than the row's padding on its side: it shows only on a tab cut off by the edge */}
      <div className="no-scrollbar col-start-2 min-w-0 overflow-x-auto mask-r-from-[calc(100%-1rem)] mask-l-from-[calc(100%-0.75rem)]">
        <div className="relative flex min-w-max justify-center-safe gap-1 px-1">
          {indicator && <TabIndicatorBar indicator={indicator} />}
          {children}
        </div>
      </div>
      {/* A control that renders nothing takes no width from the tabs */}
      {(end || titleHeader?.panel) && (
        <div className="col-start-3 flex items-center pr-3 empty:hidden">
          {end}
          {titleHeader?.panel && <div className="ml-auto flex items-center pr-1 pl-3">{titleHeader.panel}</div>}
        </div>
      )}
    </StickyBox>
  );
}
