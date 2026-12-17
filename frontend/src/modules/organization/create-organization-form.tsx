// review:unreviewed

import i18n from 'i18next';
import { FormProvider, type UseFormProps, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { Organization } from 'sdk';
import { zBatchCreateOrganizationsBody } from 'sdk/zod.gen';
import { hierarchy } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { z } from 'zod';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import type { CallbackArgs } from '~/modules/common/form/types';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputFormField } from '~/modules/common/form-fields/input-form-field';
import { SlugFormField } from '~/modules/common/form-fields/slug-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { toaster } from '~/modules/common/toaster/toaster';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { prepareRolesText } from '~/modules/entities/draft-roles';
import { useOrganizationCreateMutation } from '~/modules/organization/query';
import { useSelfCreateTenantMutation } from '~/modules/tenants/query';
import { FormField, FormItem, FormLabel } from '~/modules/ui/form';
import { Switch } from '~/modules/ui/switch';
import { formResolver } from '~/utils/form-resolver';

interface CreateOrganizationFormProps {
  callback?: (args: CallbackArgs<Organization>) => void;
}

// The body takes one item: a tenant holds one organization.
const formSchema = zBatchCreateOrganizationsBody.def.items[0].omit({ id: true });

type FormValues = z.infer<typeof formSchema>;

// The dialog's id too.
const formId = 'create-organization';

function CreateOrganizationForm({ callback }: CreateOrganizationFormProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();

  const formOptions: UseFormProps<FormValues> = { resolver: formResolver(formSchema), defaultValues: { name: '', slug: '', draft: false } };

  const form = useFormWithUnsaved<FormValues>(formId, { formOptions });

  const name = useWatch({ control: form.control, name: 'name' });

  const createMutation = useOrganizationCreateMutation();
  const selfCreateTenantMutation = useSelfCreateTenantMutation();

  const onSuccess = (createdOrganization: Organization) => {
    form.reset();
    toaster.success(t('c:success.create_resource', { resource: t('c:organization') }));
    overlay?.close();
    callback?.({ data: createdOrganization, status: 'success' });
  };

  // Each organization lives in a tenant of its own.
  const onSubmit = async (values: FormValues) => {
    let tenantId: string;
    try {
      const tenant = await selfCreateTenantMutation.mutateAsync();
      tenantId = tenant.id;
    } catch {
      // The global error handler says what went wrong
      return;
    }

    createMutation.mutate({ path: { tenantId }, body: [{ ...values, id: `temp-${generateId()}` }] }, { onSuccess });
  };

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-6">
        <InputFormField
          control={form.control}
          name="name"
          label={t('c:name')}
          placeholder={t('c:placeholder.type_input', { inputLabel: t('c:name') })}
          required
        />
        <SlugFormField
          label={t('c:resource_handle', { resource: t('c:organization') })}
          description={t('c:resource_handle.text')}
          nameValue={name}
          prefix="/~/"
        />
        {hierarchy.canDraft('organization') && (
          <FormField
            control={form.control}
            name="draft"
            render={({ field }) => (
              <FormItem name="draft" className="flex flex-row items-center gap-3">
                <Switch checked={!!field.value} onCheckedChange={field.onChange} />
                <FormLabel help={t('c:start_as_draft.text', { prepareRoles: prepareRolesText('organization') })}>{t('c:start_as_draft')}</FormLabel>
              </FormItem>
            )}
          />
        )}

        <FormActions>
          <SubmitButton disabled={!form.isDirty} loading={selfCreateTenantMutation.isPending || createMutation.isPending}>
            {t('c:create')}
          </SubmitButton>
          <CancelButton dirty={form.isDirty} onClick={() => form.reset()} />
        </FormActions>
      </form>
    </FormProvider>
  );
}

export function openCreateOrganizationDialog(triggerRef: TriggerRef, onCreated?: (organization: Organization) => void) {
  const title = i18n.t('c:create_resource', { resource: i18n.t('c:organization') });
  const callback = (args: CallbackArgs<Organization>) => {
    if (args.status === 'success') onCreated?.(args.data);
  };

  dialoger.getState().create(<CreateOrganizationForm callback={callback} />, {
    id: formId,
    triggerRef,
    className: 'sm:max-w-2xl',
    title: <UnsavedBadge title={title} formId={formId} />,
    description: i18n.t('c:create_organization.text'),
  });
}
