// review:unreviewed

import { CheckboxGroup } from '@base-ui/react/checkbox-group';
import { Field } from '@base-ui/react/field';
import { Fragment } from 'react';
import { FormProvider, type UseFormProps } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { Tenant, UpdateTenantData } from 'sdk';
import { zUpdateTenantBody } from 'sdk/zod.gen';
import { appConfig, isAuthMethodEnabled } from 'shared';
import type { z } from 'zod';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { SelectFormField } from '~/modules/common/form-fields/select-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';
import { useTenantUpdateMutation } from '~/modules/tenants/query';
import { TenantStatus, TenantStatusDot, tenantStatuses } from '~/modules/tenants/tenant-status';
import { Checkbox } from '~/modules/ui/checkbox';
import { FieldContent, FieldLabel, FieldLayout, FieldTitle } from '~/modules/ui/field';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { formResolver, formValuesOf } from '~/utils/form-resolver';

const formSchema = zUpdateTenantBody.pick({ status: true, authMethods: true });

type FormValues = z.infer<typeof formSchema>;

type SignInMethod = NonNullable<NonNullable<UpdateTenantData['body']>['authMethods']>[number];

export const updateTenantFormId = (tenantId: string) => `update-tenant-${tenantId}`;

function StatusHelp() {
  const { t } = useTranslation();

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pt-1">
      {tenantStatuses.map((status) => (
        <Fragment key={status}>
          <dt className="font-medium">
            <TenantStatus status={status} />
          </dt>
          <dd>{t(`c:tenant_status_description.${status}`, { days: appConfig.retention.deletedDays })}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function UpdateTenantForm({ tenant }: { tenant: Tenant }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const { mutate, isPending } = useTenantUpdateMutation();

  const signInMethods: { value: SignInMethod; label: string }[] = [
    ...(isAuthMethodEnabled('passkey') ? [{ value: 'passkey' as const, label: t('c:passkey') }] : []),
    ...(isAuthMethodEnabled('magic') ? [{ value: 'magic' as const, label: t('c:magic') }] : []),
    ...(isAuthMethodEnabled('sso')
      ? Object.entries(appConfig.federations).map(([key, { name }]) => ({ value: key as SignInMethod, label: name }))
      : []),
  ];

  const formOptions: UseFormProps<FormValues> = { resolver: formResolver(formSchema), defaultValues: formValuesOf(formSchema, tenant) };

  const form = useFormWithUnsaved<FormValues>(updateTenantFormId(tenant.id), { formOptions });

  const onSubmit = (changes: Partial<FormValues>) =>
    mutate(
      { path: { tenantId: tenant.id }, body: changes },
      {
        onSuccess: (updatedTenant) => {
          overlay?.close();
          form.reset(formValuesOf(formSchema, updatedTenant));
          toaster.success(t('c:success.update_resource', { resource: t('c:tenant') }));
        },
      },
    );

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleChanges(onSubmit)} className="flex flex-col gap-6">
        <SelectFormField
          control={form.control}
          name="status"
          label={t('c:status')}
          description={<StatusHelp />}
          options={tenantStatuses.map((status) => ({ value: status, label: t(`c:${status}`), icon: <TenantStatusDot status={status} /> }))}
        />
        <FormField
          control={form.control}
          name="authMethods"
          render={({ field }) => (
            <FormItem name="authMethods">
              <FormLabel help={t('c:allowed_sign_in_methods.text')}>{t('c:allowed_sign_in_methods')}</FormLabel>
              {/* Each checkbox sits in a `Field.Item`, so it gets its own id and label. */}
              <CheckboxGroup value={field.value ?? []} onValueChange={field.onChange} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {signInMethods.map((method) => (
                  <FieldLabel key={method.value} card>
                    <Field.Item render={<FieldLayout />}>
                      <Checkbox value={method.value} />
                      <FieldContent>
                        <FieldTitle>{method.label}</FieldTitle>
                      </FieldContent>
                    </Field.Item>
                  </FieldLabel>
                ))}
              </CheckboxGroup>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormActions>
          <SubmitButton disabled={!form.isDirty} loading={isPending}>
            {t('c:save_changes')}
          </SubmitButton>
          <CancelButton dirty={form.isDirty} onClick={() => form.reset()} />
        </FormActions>
      </form>
    </FormProvider>
  );
}
