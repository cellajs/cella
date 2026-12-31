// review:unreviewed

import i18n from 'i18next';
import { CheckIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { hierarchy } from 'shared';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { ResponsiveSelect } from '~/modules/common/form-fields/responsive-select';
import { SelectRoleRadio } from '~/modules/common/form-fields/select-role-radio';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { useCan } from '~/modules/entities/use-can';
import { useInviteMemberMutation } from '~/modules/memberships/query-mutations';
import { menuOrganizations } from '~/modules/navigation/menu-sheet/helpers/menu-organizations';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { invalidateSubmissions, useApproveSubmissionsMutation } from '~/modules/submissions/query';
import { Button } from '~/modules/ui/button';
import { FieldContent, FieldDescription, FieldLabel, FieldLayout, FieldLegend, FieldSet, FieldTitle } from '~/modules/ui/field';
import { RadioGroup, RadioGroupItem } from '~/modules/ui/radio-group';
import { useCurrentUser } from '~/modules/user/user-store';
import { cn } from '~/utils/cn';

const starts = ['own', 'organization'] as const;
type Start = (typeof starts)[number];

interface ApproveSubmissionsProps {
  submissions: Submission[];
  onApproved?: () => void;
}

export function openApproveDialog(triggerRef: TriggerRef, props: ApproveSubmissionsProps) {
  dialoger.getState().create(<ApproveSubmissions {...props} />, {
    id: 'approve-submissions',
    triggerRef,
    className: 'sm:max-w-xl',
    title: i18n.t('c:approve_waitlist', { count: props.submissions.length }),
  });
}

/** A waitlist address that nobody approved yet. */
export const awaitsApproval = ({ kind, invited }: Submission) => kind === 'waitlist' && !invited;

/** Lets waitlist addresses in: each creates its own organization after signing up, or is invited to a picked one. */
export function ApproveSubmissions({ submissions, onApproved }: ApproveSubmissionsProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const id = useId();
  const organizations = useInvitableOrganizations();

  const [start, setStart] = useState<Start>('own');
  const [organizationId, setOrganizationId] = useState<string>();
  const [role, setRole] = useState(hierarchy.getLeastInviteRole('organization'));

  const { mutate: approve, isPending: isApproving } = useApproveSubmissionsMutation();
  const { mutate: invite, isPending: isInviting } = useInviteMemberMutation();

  const organization = organizations.find((item) => item.id === organizationId);

  const finish = () => {
    onApproved?.();
    overlay?.close();
  };

  const submit = () => {
    if (start === 'own') return approve(submissions, { onSuccess: finish });
    if (!organization) return;

    const body = { emails: submissions.map(({ email }) => email), role };
    const onSuccess = () => {
      // Each address the invitation emailed is marked invited on the server.
      void invalidateSubmissions();
      finish();
    };
    invite({ body, channel: organization, shownOut: [] }, { onSuccess });
  };

  return (
    <div className="flex flex-col gap-6">
      <FieldSet>
        <FieldLegend id={`${id}-start`}>{t('c:approve_waitlist_start')}</FieldLegend>
        <RadioGroup value={start} onValueChange={(value: Start) => setStart(value)} aria-labelledby={`${id}-start`}>
          {starts.map((option) => {
            // A system admin may invite only to an organization it joined
            const disabled = option === 'organization' && !organizations.length;
            return (
              <FieldLabel key={option} htmlFor={`${id}-${option}`} className={disabled ? 'cursor-not-allowed' : 'cursor-pointer'}>
                <FieldLayout>
                  <RadioGroupItem
                    id={`${id}-${option}`}
                    value={option}
                    disabled={disabled}
                    aria-labelledby={`${id}-${option}-title`}
                    aria-describedby={`${id}-${option}-hint`}
                  />
                  <FieldContent>
                    <FieldTitle id={`${id}-${option}-title`} className={cn(disabled && 'text-muted-foreground')}>
                      {t(`c:approve_waitlist_${option}`)}
                    </FieldTitle>
                    <FieldDescription id={`${id}-${option}-hint`}>
                      {t(disabled ? 'c:approve_waitlist_no_organization.text' : `c:approve_waitlist_${option}.text`)}
                    </FieldDescription>
                  </FieldContent>
                </FieldLayout>
              </FieldLabel>
            );
          })}
        </RadioGroup>
      </FieldSet>

      {start === 'organization' && (
        <>
          <FieldSet>
            <FieldLegend>{t('c:organization')}</FieldLegend>
            <ResponsiveSelect
              aria-label={t('c:organization')}
              options={organizations.map((item) => ({ value: item.id, label: item.name }))}
              value={organizationId}
              onChange={setOrganizationId}
              placeholder={t('c:select_resource', { resource: t('c:organization') })}
              className="w-full"
            />
          </FieldSet>
          <FieldSet>
            <FieldLegend>{t('c:join_as')}</FieldLegend>
            <SelectRoleRadio options={hierarchy.getInviteRoles('organization')} value={role} onChange={setRole} />
          </FieldSet>
        </>
      )}

      <FormActions>
        <Button loading={isApproving || isInviting} disabled={start === 'organization' && !organization} onClick={submit}>
          <CheckIcon />
          {t('c:approve')}
        </Button>
      </FormActions>
    </div>
  );
}

/** The organizations whose members the signed-in user may invite to: a system admin joins one first. */
function useInvitableOrganizations() {
  const user = useCurrentUser();
  const can = useCan();
  const { menu } = useMenu(user.id);
  return menuOrganizations(menu).filter((organization) => can('update', 'organization', organization));
}
