// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { InfoIcon, SendIcon } from 'lucide-react';
import { useState } from 'react';
import { FormProvider, type UseFormProps, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
// biome-ignore lint/style/noRestrictedImports: colocated mutation for a single-use admin newsletter send.
import { type SendNewsletterData, type SendNewsletterResponse, sendNewsletter } from 'sdk';
import { zSendNewsletterBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { systemUploadPrefix } from 'shared/upload-visibility';
import type { z } from 'zod';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up';
import { AlertBanner } from '~/modules/common/alerter/alert-banner';
import { blocknoteHasContent } from '~/modules/common/blocknote/helpers/blocknote-has-content';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { InputFormField } from '~/modules/common/form-fields/input-form-field';
import { LazyBlockNoteContentFormField } from '~/modules/common/form-fields/lazy-blocknote-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';
import { SelectRoles } from '~/modules/system/select-roles';
import { Checkbox } from '~/modules/ui/checkbox';
import { FormField, FormItem, FormMessage } from '~/modules/ui/form';
import { Label } from '~/modules/ui/label';
import type { MutationData } from '~/query/types';
import { formResolver } from '~/utils/form-resolver';

// Imported on submit, so @blocknote/core stays off the boot path.
const loadBlocknoteHelpers = () => import('~/modules/common/blocknote/helpers/blocknote-helpers');

/** Id of both the form's unsaved values and the sheet it renders in. */
export const newsletterFormId = 'create-newsletter';

// A newsletter goes out to every member it picks, so it never leaves without a subject
const formSchema = zSendNewsletterBody.extend({ subject: zSendNewsletterBody.shape.subject.trim().min(1) });

type FormValues = z.infer<typeof formSchema>;
export function CreateNewsletterForm({ organizationIds }: { organizationIds: string[] }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();

  const [testOnly, setTestOnly] = useState(false);

  const formOptions: UseFormProps<FormValues> = {
    resolver: formResolver(formSchema),
    defaultValues: { organizationIds, subject: '', roles: [], content: '' },
  };

  const form = useFormWithUnsaved<FormValues>(newsletterFormId, { formOptions });

  const { mutate: send, isPending } = useMutation<SendNewsletterResponse, ApiError, MutationData<SendNewsletterData>>({
    mutationFn: (variables) => withStepUp(() => sendNewsletter(variables)),
    onSuccess: () => {
      if (testOnly) {
        toaster.success(t('c:success.test_email'));
        return;
      }
      form.reset();
      toaster.success(t('c:success.create_newsletter'));
      overlay?.close();
    },
  });

  const onSubmit = async (values: FormValues) => {
    const { blocksToHTML } = await loadBlocknoteHelpers();
    // The selected organizations override those of restored unsaved values.
    const body = { ...values, organizationIds, content: blocksToHTML(values.content) };
    send({ body, query: { toSelf: testOnly } });
  };

  const [content, roles] = useWatch({ control: form.control, name: ['content', 'roles'] });
  const canSend = blocknoteHasContent(content) && roles.length > 0;

  if (form.loading) return null;

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-6 pb-8">
        <InputFormField
          control={form.control}
          inputClassName="font-bold"
          name="subject"
          placeholder={t('c:placeholder.type_input', { inputLabel: t('c:subject') })}
          label={t('c:subject')}
          required
        />

        <LazyBlockNoteContentFormField
          control={form.control}
          name="content"
          label={t('c:message')}
          required
          autoFocus
          baseBlockNoteProps={{
            id: `${appConfig.name}-blocknote-newsletter`,
            className: '[--bn-field-inset:2.5rem]',
            // Newsletter images go to the public bucket under the system prefix, where email clients load them.
            files: { organizationId: systemUploadPrefix },
            upload: { mediaMode: 'public-no-attachment', templateId: 'newsletter' },
            excludeBlockTypes: ['video', 'audio', 'file'],
            // The fill status line names a description, which a newsletter is not.
            showFillStatus: false,
          }}
        />

        <FormField
          control={form.control}
          name="roles"
          render={({ field: { value, onChange } }) => (
            <FormItem>
              <SelectRoles value={value} onChange={onChange} label={t('c:roles')} required />
              <FormMessage />
            </FormItem>
          )}
        />

        {testOnly && (
          <AlertBanner id="test-email" variant="info" icon={InfoIcon} animate>
            {t('c:test_email.text')}
          </AlertBanner>
        )}

        <div className="flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
          <SubmitButton disabled={!canSend} loading={isPending} icon={<SendIcon />}>
            {testOnly ? t('c:send_test_email') : t('c:send')}
          </SubmitButton>
          <CancelButton dirty={form.isDirty} onClick={() => form.reset()} />
          <div className="flex items-center gap-2 max-sm:mt-2">
            <Checkbox id="testOnly" checked={testOnly} onCheckedChange={setTestOnly} className="ml-4 size-4" />
            <Label htmlFor="testOnly">{t('c:test_email')}</Label>
          </div>
        </div>
      </form>
    </FormProvider>
  );
}
