// review status:unreviewed

import { onlineManager, useSuspenseQuery } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zStartLtiToolRegistrationBody } from 'sdk/zod.gen';
import { z } from 'zod';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { TileListHeading } from '~/modules/common/expandable-tile';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputFormField } from '~/modules/common/form-fields/input';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { LtiInstallationTile } from '~/modules/lti-platform/lti-installation-tile';
import { ltiInstallationsQueryOptions, useStartLtiToolRegistrationMutation } from '~/modules/lti-platform/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { Form } from '~/modules/ui/field';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { formResolver } from '~/utils/form-resolver';

const addDialogId = 'add-lti-tool';

const registrationDialogId = 'lti-tool-registration';

const formSchema = zStartLtiToolRegistrationBody.extend({ registrationUrl: z.url().max(2048) });

type FormValues = z.infer<typeof formSchema>;

/** The message an LTI tool posts when its registration ends (LTI Dynamic Registration 1.0, section 3.7). */
const isCloseMessage = (data: unknown) =>
  typeof data === 'object' && data !== null && 'subject' in data && data.subject === 'org.imsglobal.lti.close';

interface LtiRegistrationFrameProps {
  url: string;
  context: QueryOrgContext;
  onClose: () => void;
}

/** Accepts the close message only from the frame's window, from any origin its page has. */
function LtiRegistrationFrame({ url, context, onClose }: LtiRegistrationFrameProps) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [unregistered, setUnregistered] = useState(false);
  const listOptions = ltiInstallationsQueryOptions(context);
  const [knownIds] = useState(() => new Set(queryClient.getQueryData(listOptions.queryKey)?.results.map(({ id }) => id)));

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!event.source || event.source !== frameRef.current?.contentWindow || !isCloseMessage(event.data)) return;
      // A list that cannot be read tells nothing: the dialog closes
      const arrived = await queryClient.query({ ...listOptions, staleTime: 0 }).then(
        ({ results }) => results.some(({ id }) => !knownIds.has(id)),
        () => true,
      );
      if (arrived) return onClose();
      setUnregistered(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [url]);

  if (unregistered) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">{t('c:lti_tool_closed_unregistered.text')}</p>
        <Button variant="secondary" className="max-sm:w-full sm:self-start" onClick={onClose}>
          {t('c:close')}
        </Button>
      </div>
    );
  }

  return (
    <iframe
      ref={frameRef}
      src={url}
      title={t('c:add_resource', { resource: t('c:lti_tool') })}
      sandbox="allow-scripts allow-forms allow-same-origin"
      className="h-[60vh] min-h-80 w-full rounded-md border"
    />
  );
}

interface AddLtiToolFormProps {
  context: QueryOrgContext;
  /** The list's add button: focus returns to it once the registration frame closes. */
  triggerRef: RefObject<HTMLButtonElement | null>;
}

function AddLtiToolForm({ context, triggerRef }: AddLtiToolFormProps) {
  const { t } = useTranslation();
  const { mutate: start, isPending } = useStartLtiToolRegistrationMutation();
  const form = useForm<FormValues>({ resolver: formResolver(formSchema), defaultValues: { registrationUrl: '' } });
  const { isDirty } = useFormState({ control: form.control });

  const onSubmit = ({ registrationUrl }: FormValues) => {
    if (!onlineManager.isOnline()) return toastOffline();
    start(
      { path: context, body: { registrationUrl } },
      {
        onSuccess: ({ url }) => {
          dialoger.getState().remove(addDialogId);
          const close = () => dialoger.getState().remove(registrationDialogId);
          // Any close, by the LTI tool or by hand, refetches the list to show what the registration stored
          dialoger.getState().create(<LtiRegistrationFrame url={url} context={context} onClose={close} />, {
            id: registrationDialogId,
            triggerRef,
            className: 'md:max-w-3xl',
            title: t('c:add_resource', { resource: t('c:lti_tool') }),
            description: t('c:lti_registration_frame.text'),
            onClose: () => queryClient.invalidateQueries({ queryKey: ltiInstallationsQueryOptions(context).queryKey }),
          });
        },
      },
    );
  };

  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-6">
        <InputFormField
          control={form.control}
          name="registrationUrl"
          type="url"
          label={t('c:registration_url')}
          description={t('c:registration_url.text')}
          placeholder="https://"
          required
        />
        <FormActions>
          <SubmitButton loading={isPending}>{t('c:continue')}</SubmitButton>
          <CancelButton dirty={isDirty} onClick={() => form.reset()} />
        </FormActions>
      </form>
    </Form>
  );
}

/** The LTI tools installed in the organization's tenant, a list of the Integrations card. */
export function LtiToolsList({ organization }: { organization: EnrichedOrganization }) {
  const { t } = useTranslation();
  const context = { tenantId: organization.tenantId, organizationId: organization.id };
  const installations = useSuspenseQuery(ltiInstallationsQueryOptions(context)).data.results;
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [openTile, setOpenTile] = useState<string[]>([]);

  const openAddDialog = () =>
    dialoger.getState().create(<AddLtiToolForm context={context} triggerRef={addButtonRef} />, {
      id: addDialogId,
      triggerRef: addButtonRef,
      className: 'md:max-w-xl',
      title: t('c:add_resource', { resource: t('c:lti_tool') }),
    });

  return (
    <div className="flex flex-col gap-3">
      <div>
        <TileListHeading title={t('c:lti_tools')} count={installations.length}>
          <Button ref={addButtonRef} className="-mr-2" variant="ghost" size="sm" onClick={openAddDialog}>
            <PlusIcon />
            {t('c:add_resource', { resource: t('c:lti_tool') })}
          </Button>
        </TileListHeading>
        <p className="text-muted-foreground text-sm">{t('c:lti_tools.text')}</p>
      </div>
      {installations.length > 0 && (
        <Accordion value={openTile} onValueChange={setOpenTile} className="flex flex-col gap-2">
          {installations.map((installation) => (
            <LtiInstallationTile key={installation.id} installation={installation} organization={organization} />
          ))}
        </Accordion>
      )}
    </div>
  );
}
