// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { SendIcon } from 'lucide-react';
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
import { blocknoteHasContent } from '~/modules/common/blocknote/helpers/blocknote-has-content';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { LazyBlockNoteContentFormField } from '~/modules/common/form-fields/lazy-blocknote-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';
import { SelectRoles } from '~/modules/system/select-roles';
import { Button } from '~/modules/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { Input } from '~/modules/ui/input';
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

  const formOptions: UseFormProps<FormValues> = {
    resolver: formResolver(formSchema),
    defaultValues: { organizationIds, subject: '', roles: [], content: '' },
  };

  const form = useFormWithUnsaved<FormValues>(newsletterFormId, { formOptions });

  const {
    mutate: send,
    isPending,
    variables,
  } = useMutation<SendNewsletterResponse, ApiError, MutationData<SendNewsletterData>>({
    mutationFn: (variables) => withStepUp(() => sendNewsletter(variables)),
    onSuccess: (_, { query }) => {
      // A test goes to the sender alone and leaves the sheet open.
      if (query?.toSelf === true) {
        toaster.success(t('c:success.test_email'));
        return;
      }
      form.reset();
      toaster.success(t('c:success.create_newsletter'));
      overlay?.close();
    },
  });

  const submit = (toSelf: boolean) =>
    form.handleSubmit(async (values) => {
      const { blocksToHTML } = await loadBlocknoteHelpers();
      // The selected organizations override those of restored unsaved values.
      const body = { ...values, organizationIds, content: blocksToHTML(values.content) };
      send({ body, query: { toSelf } });
    });

  const [content, roles] = useWatch({ control: form.control, name: ['content', 'roles'] });
  const canSend = blocknoteHasContent(content) && roles.length > 0;
  const sendingTest = isPending && variables?.query?.toSelf === true;

  if (form.loading) return null;

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit(false)} className="flex flex-col gap-6 pt-6 pb-8">
        {/* The subject is the message's title: neither draws a box, and both keep the side menu's gutter */}
        <div className="flex flex-col">
          <FormField
            control={form.control}
            name="subject"
            render={({ field }) => (
              <FormItem name="subject">
                <FormLabel className="sr-only">{t('c:subject')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder={t('c:subject')}
                    autoComplete="off"
                    className="border-border h-auto rounded-none border-0 border-b bg-transparent pt-1 pb-3 pl-10 text-2xl font-semibold focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-2xl"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <LazyBlockNoteContentFormField
            control={form.control}
            name="content"
            framed={false}
            autoFocus
            baseBlockNoteProps={{
              id: `${appConfig.name}-blocknote-newsletter`,
              ariaLabel: t('c:message'),
              className: '[--bn-field-inset:2.5rem]',
              // Newsletter images go to the public bucket under the system prefix, where email clients load them.
              files: { organizationId: systemUploadPrefix },
              upload: { mediaMode: 'public-no-attachment', templateId: 'newsletter' },
              excludeBlockTypes: ['video', 'audio', 'file'],
              // The fill status line states a description, which a newsletter is not.
              showFillStatus: false,
            }}
          />
        </div>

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

        <div className="flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
          <SubmitButton disabled={!canSend} loading={isPending && !sendingTest} icon={<SendIcon />}>
            {t('c:send')}
          </SubmitButton>
          <Button variant="secondary" disabled={!canSend} loading={sendingTest} onClick={submit(true)}>
            <SendIcon />
            {t('c:send_test_to_me')}
          </Button>
          <CancelButton dirty={form.isDirty} onClick={() => form.reset()} />
        </div>
      </form>
    </FormProvider>
  );
}
