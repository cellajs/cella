// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { CheckIcon, ChevronDownIcon, PencilIcon, UsersIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LtiResourceLink } from 'sdk';
import { zLtiResourceLink } from 'sdk/zod.gen';
import { ltiTabId } from 'shared/tools-config';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { NamedText } from '~/modules/common/named-text';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { LtiToolOrigin } from '~/modules/lti-platform/lti-tool-origin';
import { ltiTabsQueryOptions, useCreateLtiResourceLinkMutation, useUpdateLtiResourceLinkMutation } from '~/modules/lti-platform/query';
import type { LtiTab } from '~/modules/lti-platform/types';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { Button } from '~/modules/ui/button';
import { Switch } from '~/modules/ui/switch';
import { cn } from '~/utils/cn';

/** A row of a channel's tabs for an approved LTI tool, placed once its resource link exists, on or off. */
export interface LtiTabRow {
  id: string;
  name: string;
  tab: LtiTab;
}

/** Placed rows first, in placement order like the tab bar, then the LTI tools never placed in the channel. */
export function useLtiTabRows(channel: EnrichedChannel) {
  const query = useQuery(ltiTabsQueryOptions(channel));
  const rows: LtiTabRow[] = (query.data?.results ?? []).map((tab) => ({ id: ltiTabId(tab.id), name: tab.name, tab }));
  // Resource link ids are UUID v7: their order is the order they were placed
  const placed = rows
    .filter((row) => row.tab.resourceLink)
    .sort((a, b) => (a.tab.resourceLink?.id ?? '').localeCompare(b.tab.resourceLink?.id ?? ''));
  return { rows: [...placed, ...rows.filter((row) => !row.tab.resourceLink)], query };
}

/** While its tab is on and opens, the row's LTI tool reads the channel's people, for any audience. */
function LtiTabReads({ row, channel }: { row: LtiTabRow; channel: EnrichedChannel }) {
  if (!row.tab.readsMembers || !row.tab.resourceLink?.enabled || row.tab.refusal) return null;
  return (
    <span className="text-muted-foreground text-xs leading-tight">
      <NamedText i18nKey="c:lti_tab_reads.text" name={channel.name} />
    </span>
  );
}

/** Why the row's tab cannot be switched on, or for a placed tab why it does not open. */
function LtiTabRefusal({ row, channel }: { row: LtiTabRow; channel: EnrichedChannel }) {
  const { t } = useTranslation();
  const { refusal } = row.tab;
  if (!refusal) return null;
  return (
    <span className="text-muted-foreground text-xs leading-tight">{t(`error:${refusal}.text`, { resource: t(`c:${channel.entityType}`) })}</span>
  );
}

type LtiAudience = LtiResourceLink['audience'];

const audienceIcons = { members: UsersIcon, editors: PencilIcon } as const satisfies Record<LtiAudience, IconComponent>;

interface LtiAudienceChoiceProps {
  /** The tab's audience now; none for a tab never placed. */
  current?: LtiAudience;
  onChoose: (audience: LtiAudience) => void;
}

/** Whom a tab opens for: the channel's members, or those who may change the channel. */
function LtiAudienceChoice({ current, onChoose }: LtiAudienceChoiceProps) {
  const { t } = useTranslation();
  return zLtiResourceLink.shape.audience.options.map((audience) => (
    <DropdownActionItem
      key={audience}
      icon={audienceIcons[audience]}
      selected={audience === current}
      className="h-auto min-h-11"
      onSelect={() => onChoose(audience)}
    >
      <span className="min-w-0 grow text-left whitespace-normal">{t(`c:lti_audience.${audience}`)}</span>
      <CheckIcon className={cn('text-success size-4 shrink-0', audience !== current && 'invisible')} />
    </DropdownActionItem>
  ));
}

function LtiTabAudience({ channel, row, tabIndex }: LtiTabCellProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { mutate: update, isPending, variables } = useUpdateLtiResourceLinkMutation();
  const link = row.tab.resourceLink;
  if (!link) return null;

  const audience = (isPending && variables?.body.audience) || link.audience;
  const path = { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel), ltiResourceLinkId: link.id };
  const id = `lti-tab-audience-${link.id}`;
  const choose = (next: LtiAudience) => next !== audience && update({ path, body: { audience: next } });
  const open = () =>
    dropdowner.getState().create(<LtiAudienceChoice current={audience} onChoose={choose} />, {
      id,
      triggerRef,
      align: 'start',
      kind: 'menu',
    });

  return (
    <Button
      ref={triggerRef}
      variant="ghost"
      size="micro"
      tabIndex={tabIndex}
      aria-label={`${row.name}: ${t(`c:lti_audience.${audience}`)}`}
      className="text-muted-foreground -ml-1 w-fit font-normal"
      onClick={open}
    >
      {t(`c:lti_audience.${audience}`)}
      <ChevronDownIcon className="size-3" />
    </Button>
  );
}

interface LtiTabCellProps {
  channel: EnrichedChannel;
  row: LtiTabRow;
  tabIndex: number;
}

/** The name cell of an LTI tool's row among a channel's tabs: the tool's origin, its audience, what it reads and why it is off. */
export function LtiTabNameCell({ channel, row, tabIndex }: LtiTabCellProps) {
  return (
    <>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="text-sm leading-tight font-medium">{row.name}</span>
        <LtiToolOrigin launchOrigins={row.tab.launchOrigins} createdAt={row.tab.createdAt} />
      </span>
      <LtiTabAudience channel={channel} row={row} tabIndex={tabIndex} />
      <LtiTabReads row={row} channel={channel} />
      <LtiTabRefusal row={row} channel={channel} />
    </>
  );
}

/** A members tab does not open for a non-member. */
export function useLtiTabOn(channel: EnrichedChannel) {
  const { mutateAsync: create, isPending: placing } = useCreateLtiResourceLinkMutation();
  const { mutateAsync: update, isPending: switching } = useUpdateLtiResourceLinkMutation();
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const isMember = !!myMemberships?.results.some((membership) => membership.channelId === channel.id);
  const path = { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel) };

  const switchOn = ({ tab }: LtiTabRow, audience: LtiAudience, onOn?: (link: LtiResourceLink) => void) => {
    const link = tab.resourceLink;
    const write = link
      ? update({ path: { ...path, ltiResourceLinkId: link.id }, body: { enabled: true, audience } })
      : create({ path, body: { channelType: channel.entityType, channelId: channel.id, installationId: tab.id, audience } });
    // The promise settles after the menu that asked has closed. The mutation reports its own failures.
    write.then(onOn, () => {});
  };

  /** The confirmation that switches `row`'s tab on; `onOn` runs once it is on. */
  const confirmTabOn = (row: LtiTabRow, onOn?: (link: LtiResourceLink) => void) => ({
    title: (
      <>
        <NamedText
          i18nKey={row.tab.readsMembers ? 'c:confirm.add_lti_tab_reads' : 'c:confirm.add_lti_tab'}
          name={row.name}
          values={{ channel: channel.name }}
        />
        {!isMember && (
          <span className="text-muted-foreground mt-1 block">
            <NamedText i18nKey="c:lti_tab_not_member.text" name={channel.name} />
          </span>
        )}
      </>
    ),
    content: <LtiAudienceChoice current={row.tab.resourceLink?.audience} onChoose={(audience) => switchOn(row, audience, onOn)} />,
  });

  return { confirmTabOn, pending: placing || switching };
}

/** Switches an LTI tool's tab on and off, keeping its resource link. */
export function LtiTabSwitch({ channel, row, tabIndex }: LtiTabCellProps) {
  const { t } = useTranslation();
  const switchRef = useRef<HTMLElement>(null);
  const { confirmTabOn, pending: switchingOn } = useLtiTabOn(channel);
  const { mutate: update, isPending: switchingOff } = useUpdateLtiResourceLinkMutation();
  const { tab } = row;
  const link = tab.resourceLink;

  const switchOff = () => {
    if (!link) return;
    update({
      path: { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel), ltiResourceLinkId: link.id },
      body: { enabled: false },
    });
  };

  const onCheckedChange = (checked: boolean) => {
    if (!checked) return switchOff();
    if (switchRef.current) openConfirm(switchRef.current, { id: `switch-on-lti-tab-${tab.id}`, ...confirmTabOn(row) });
  };

  const on = !switchingOff && (switchingOn || !!link?.enabled);
  const refused = !on && !!tab.refusal;

  return (
    <Switch
      ref={switchRef}
      aria-label={`${row.name}: ${t('c:visible')}`}
      tabIndex={tabIndex}
      checked={on}
      disabled={switchingOn || switchingOff || refused}
      onCheckedChange={onCheckedChange}
    />
  );
}
