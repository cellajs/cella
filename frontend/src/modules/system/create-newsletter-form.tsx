// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import i18n from 'i18next';
import { SendIcon } from 'lucide-react';
import { useState } from 'react';
import { FormProvider, type UseFormProps, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
// biome-ignore lint/style/noRestrictedImports: colocated mutation for a single-use admin newsletter send.
import { type SendNewsletterData, type SendNewsletterResponse, sendNewsletter } from 'sdk';
import { zSendNewsletterBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { parseBlocks, titleFromDocument } from 'shared/documents/text-from-block';
import { systemUploadPrefix } from 'shared/upload-visibility';
import type { z } from 'zod';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up/step-up';
import { blocknoteHasContent } from '~/modules/common/blocknote/helpers/blocknote-has-content';
import { splitTitleBlocks, titleDocument, titleError } from '~/modules/common/blocknote/helpers/title-document';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { LazyBlockNoteContentFormField } from '~/modules/common/form-fields/lazy-blocknote-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';
import { SelectRoles } from '~/modules/system/select-roles';
import { Button } from '~/modules/ui/button';
import { FormField, FormItem, FormMessage } from '~/modules/ui/form';
import type { MutationData } from '~/query/types';
import { formResolver } from '~/utils/form-resolver';

// Imported on submit, so @blocknote/core stays off the boot path.
const loadBlocknoteHelpers = () => import('~/modules/common/blocknote/helpers/blocknote-helpers');

/** Id of both the form's unsaved values and the sheet it renders in. */
export const newsletterFormId = 'newsletter';

/** `content` is a title document: its title is the subject, the blocks below it the message. A message without a subject is rejected, never split. */
const formSchema = zSendNewsletterBody.omit({ subject: true }).extend({
  content: zSendNewsletterBody.shape.content.superRefine((document, ctx) => {
    const message = titleFromDocument(document) ? titleError(document) : i18n.t('c:resource_required', { resource: i18n.t('c:subject') });
    if (message) ctx.addIssue({ code: 'custom', message });
  }),
});

/** The subject and the blocks of the message, as the mail and its preview show them. */
export const splitNewsletter = (content: string) => splitTitleBlocks(parseBlocks(content) ?? []);

type FormValues = z.infer<typeof formSchema>;
export function CreateNewsletterForm({ organizationIds, onSent }: { organizationIds: string[]; onSent: () => void }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();

  const formOptions: UseFormProps<FormValues> = {
    resolver: formResolver(formSchema),
    defaultValues: { organizationIds, roles: [], content: titleDocument(1) },
  };

  const form = useFormWithUnsaved<FormValues>(newsletterFormId, { formOptions });

  // The editor reads its content once, at creation: a reset remounts it.
  const [editorKey, setEditorKey] = useState(0);
  const discard = () => {
    form.reset();
    setEditorKey((key) => key + 1);
  };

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
      onSent();
      overlay?.close();
    },
  });

  const submit = (toSelf: boolean) =>
    form.handleSubmit(async (values) => {
      const { blocksToHTML } = await loadBlocknoteHelpers();
      const { name, body } = splitNewsletter(values.content);
      // The selected organizations override those of restored unsaved values.
      send({ body: { ...values, organizationIds, subject: name, content: blocksToHTML(JSON.stringify(body)) }, query: { toSelf } });
    });

  const [content, roles] = useWatch({ control: form.control, name: ['content', 'roles'] });
  const canSend = blocknoteHasContent(JSON.stringify(splitNewsletter(content).body)) && roles.length > 0;
  const sendingTest = isPending && variables.query?.toSelf === true;

  if (form.loading) return null;

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit(false)} className="flex flex-col gap-6 pt-6 pb-8">
        <LazyBlockNoteContentFormField
          key={editorKey}
          control={form.control}
          name="content"
          framed={false}
          autoFocus
          baseBlockNoteProps={{
            id: `${appConfig.name}-blocknote-newsletter`,
            ariaLabel: t('c:newsletter'),
            titlePlaceholder: t('c:subject'),
            // The message starts in the empty line below the subject
            trailingBlock: true,
            className: '[--bn-field-inset:2.5rem] [&>.bn-editor]:min-h-40',
            // Newsletter images go to the public bucket under the system prefix, where email clients load them.
            files: { organizationId: systemUploadPrefix },
            upload: { mediaMode: 'public-no-attachment', templateId: 'newsletter' },
            excludeBlockTypes: ['video', 'audio', 'file'],
            // The fill status line states a description, which a newsletter is not.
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

        <div className="flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
          <SubmitButton disabled={!canSend} loading={isPending && !sendingTest} icon={<SendIcon />}>
            {t('c:send')}
          </SubmitButton>
          <Button variant="secondary" disabled={!canSend} loading={sendingTest} onClick={submit(true)}>
            <SendIcon />
            {t('c:send_test_to_me')}
          </Button>
          <CancelButton dirty={form.isDirty} onClick={discard} />
        </div>
      </form>
    </FormProvider>
  );
}
