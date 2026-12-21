// review:unreviewed

import i18n from 'i18next';
import { ChevronRightIcon, ClipboardPasteIcon, ClockIcon, MailIcon, SendIcon, UsersRoundIcon } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { type ComponentType, Fragment, type RefObject, type SubmitEvent, useRef, useState } from 'react';
import { FormProvider, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type ChannelEntityType, hierarchy, isUnpublishedDraft } from 'shared';
import type { TKey } from '~/lib/i18n-locales';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { SelectRoleRadio } from '~/modules/common/form-fields/select-role-radio';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import type { IconComponent } from '~/modules/common/icons/types';
import { fadeMotion, scaleInMotion } from '~/modules/common/motion-presets';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import type { EnrichedChannel } from '~/modules/entities/types';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';
import { FormField, FormItem, FormLabel } from '~/modules/ui/form';
import { InviteBulkField, InviteEmailField, type InviteFieldProps, InviteSearchField } from '~/modules/user/invite/invite-fields';
import { InviteGroups } from '~/modules/user/invite/invite-groups';
import { inviteFormId } from '~/modules/user/invite/invite-result';
import { type InviteForm, inviteDialogId, useInviteForm, useInviteSubmit } from '~/modules/user/invite/invite-submit';
import { useInviteCheck } from '~/modules/user/invite/use-invite-check';
import { useInviteList } from '~/modules/user/invite/use-invite-list';
import { focusOnMount } from '~/utils/focus-on-mount';
import { tw } from '~/utils/tw';

type InviteMode = 'email' | 'search' | 'bulk';

interface OpenInviteDialogOptions {
  /** Absent for a system invite. */
  channel?: EnrichedChannel;
  triggerRef: TriggerRef;
  /** The element under the table bar the dialog renders into; without it the dialog opens over the page. */
  containerRef?: RefObject<HTMLDivElement | null>;
}

export function openInviteDialog({ channel, triggerRef, containerRef }: OpenInviteDialogOptions) {
  dialoger.getState().create(<InviteUsers channel={channel} />, {
    id: inviteDialogId,
    triggerRef,
    drawerOnMobile: false,
    className: tw('w-auto border shadow-none sm:max-w-4xl'),
    container: containerRef && { ref: containerRef, overlay: true },
    title: <UnsavedBadge title={i18n.t('c:invite')} formId={inviteFormId(channel?.id)} />,
    description: channel ? <NamedText i18nKey="c:invite_members.text" name={channel.name} /> : i18n.t('c:invite_users.text'),
  });
}

/** Per mode: `label` names it on the chooser, `crumb` in the dialog title. */
const inviteModes: Record<InviteMode, { label: TKey; crumb: TKey; icon: IconComponent; Field: ComponentType<InviteFieldProps> }> = {
  email: { label: 'c:invite_mode_email', crumb: 'c:email', icon: MailIcon, Field: InviteEmailField },
  search: { label: 'c:invite_mode_search', crumb: 'c:people', icon: UsersRoundIcon, Field: InviteSearchField },
  bulk: { label: 'c:invite_mode_bulk', crumb: 'c:paste', icon: ClipboardPasteIcon, Field: InviteBulkField },
};

interface InviteTitleProps {
  formId: string;
  mode: InviteMode | null;
  onBack: () => void;
}

function InviteTitle({ formId, mode, onBack }: InviteTitleProps) {
  const { t } = useTranslation();

  return (
    <span className="flex items-center gap-2">
      {mode ? (
        <button type="button" className="focus-effect link-reveal rounded-sm" onClick={onBack}>
          {t('c:invite')}
        </button>
      ) : (
        <UnsavedBadge title={t('c:invite')} formId={formId} />
      )}
      <AnimatePresence>
        {mode && (
          <motion.span className="flex items-center gap-2" {...fadeMotion}>
            <ChevronRightIcon className="text-muted-foreground" />
            <UnsavedBadge title={t(inviteModes[mode].crumb)} formId={formId} />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

interface SubmitLabelOptions {
  invite: number;
  resend: number;
  isEmpty: boolean;
  draft: boolean;
}

const submitLabel = ({ invite, resend, isEmpty, draft }: SubmitLabelOptions): TKey => {
  if (!invite && !resend) return isEmpty ? 'c:invite' : 'c:nothing_to_send';
  if (draft) return 'c:save';
  if (invite && resend) return 'c:invite_and_resend';
  return resend ? 'c:resend' : 'c:invite';
};

function RoleHelp({ entityType }: { entityType: ChannelEntityType }) {
  const { t } = useTranslation();

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pt-1">
      {hierarchy.getInviteRoles(entityType).map((role) => (
        <Fragment key={role}>
          <dt className="font-medium">{t(`c:${role}`)}</dt>
          <dd>{t(`c:role_description.${role}`)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

interface InviteRoleFieldProps {
  form: InviteForm;
  channel: EnrichedChannel;
  /** The picked role's email waits for its draft channel's publish. */
  draft: boolean;
}

function InviteRoleField({ form, channel, draft }: InviteRoleFieldProps) {
  const { t } = useTranslation();

  return (
    <FormField
      control={form.control}
      name="role"
      render={({ field: { value, onChange } }) => (
        <FormItem>
          <FormLabel nativeLabel={false} help={<RoleHelp entityType={channel.entityType} />}>
            {t('c:join_as')}
          </FormLabel>
          <SelectRoleRadio value={value} onChange={onChange} options={hierarchy.getInviteRoles(channel.entityType)} />
          {isUnpublishedDraft(channel) && (
            <Alert variant="info">
              <ClockIcon />
              <AlertDescription>
                <NamedText
                  i18nKey={draft ? 'c:invite_draft.text' : 'c:invite_prepare.text'}
                  name={channel.name}
                  values={{ roles: t(`c:${value}`, { count: 2 }) }}
                />
              </AlertDescription>
            </Alert>
          )}
        </FormItem>
      )}
    />
  );
}

interface InviteUsersProps {
  channel?: EnrichedChannel;
}

/**
 * A mode switch swaps only the field: the form, its unsaved values and a running send survive the switch.
 * A send closes its overlay once nothing is left to send again.
 */
export function InviteUsers({ channel }: InviteUsersProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const formRef = useRef<HTMLFormElement>(null);

  const [inviteMode, setInviteMode] = useState<InviteMode | null>(null);

  const form = useInviteForm(channel?.id, channel?.entityType);
  const list = useInviteList(form);
  const role = useWatch({ control: form.control, name: 'role' });

  const draft = !!channel && isUnpublishedDraft(channel) && !hierarchy.getPrepareRoles(channel.entityType).includes(role);
  const check = useInviteCheck(channel, list.emails, list.unparsed, draft, list.people, role);

  const { onSubmit, isPending } = useInviteSubmit({
    channel,
    shownOut: check.groups.out,
    onSent: (unsent) => {
      if (unsent.length) return list.keep(unsent);
      list.reset();
      overlay?.close();
    },
  });

  // The list stays across a switch.
  const chooseMode = (mode: InviteMode | null) => {
    list.leaveField();
    setInviteMode(mode);
    const title = <InviteTitle formId={inviteFormId(channel?.id)} mode={mode} onBack={() => chooseMode(null)} />;
    dialoger.getState().update(inviteDialogId, { title });
  };

  // Searching people needs a channel to check them against.
  const modes: InviteMode[] = channel ? ['email', 'search', 'bulk'] : ['email', 'bulk'];
  const Field = inviteMode ? inviteModes[inviteMode].Field : null;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (list.commitTyped() && list.commitPasted()) void form.handleSubmit(onSubmit)(event);
  };

  const cancel = () => {
    list.reset();
    formRef.current?.querySelector<HTMLElement>('input, textarea, button')?.focus();
  };

  // An address the check could not answer for still goes: the send decides, and its result says what happened.
  const invite = check.groups.new.length + check.groups.unchecked.length + (list.typedAddress ? 1 : 0);
  const resend = check.groups.again.length;
  const isEmpty = !list.hasList && !list.typed.trim();

  return (
    <MotionConfig transition={scaleInMotion.transition}>
      <FormProvider {...form}>
        {/* popLayout takes the leaving chooser out of the flow, which needs a positioned parent */}
        <form ref={formRef} noValidate onSubmit={submit} className="relative">
          <AnimatePresence mode="popLayout">
            {inviteMode && Field ? (
              <motion.div key="invite-form" {...scaleInMotion} className="flex flex-col gap-6">
                <Field channel={channel} check={check} list={list} autoFocus onToEmail={() => chooseMode('email')} />
                {channel && <InviteRoleField form={form} channel={channel} draft={draft} />}
                {/* The chooser stands alone: a list kept from unsaved values or an earlier mode shows after the pick */}
                {list.hasList && <InviteGroups check={check} list={list} draft={draft} role={channel ? role : undefined} />}
                <FormActions>
                  <SubmitButton disabled={!invite && !resend} loading={isPending}>
                    <SendIcon />
                    {t(submitLabel({ invite, resend, isEmpty, draft }))}
                  </SubmitButton>
                  <CancelButton dirty={form.isDirty} onClick={cancel} />
                </FormActions>
              </motion.div>
            ) : (
              // What held focus is gone: the pressed crumb, or the trigger behind the dialog on arrival
              <motion.div
                key="invite-initial"
                ref={focusOnMount}
                tabIndex={-1}
                {...scaleInMotion}
                exit={{ scale: 0.9, opacity: 0 }}
                className="grid w-full gap-2 py-3 outline-hidden sm:h-40 sm:auto-cols-fr sm:grid-flow-col sm:gap-3"
              >
                {modes.map((mode) => {
                  const { label, icon: Icon } = inviteModes[mode];
                  return (
                    <Button
                      key={mode}
                      type="button"
                      variant="outline"
                      size="auto"
                      className="group/tile gap-3 rounded-xl p-3 py-6 text-left sm:py-10"
                      onClick={() => chooseMode(mode)}
                    >
                      <Icon className="size-12 stroke-1" />
                      <span className="flex flex-col truncate">
                        <span>{t(label)}</span>
                        <span className="text-muted-foreground group-hover/tile:text-foreground mt-1 flex items-center truncate transition-colors">
                          <strong>{t('c:continue')}</strong>
                          <ChevronRightIcon className="ml-1" />
                        </span>
                      </span>
                    </Button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </FormProvider>
    </MotionConfig>
  );
}
