// review:unreviewed

import { useId } from 'react';
import { FormProvider } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { User } from 'sdk';
import { zUpdateMeBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import type { z } from 'zod';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { AvatarFormField } from '~/modules/common/form-fields/avatar-form-field';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputFormField } from '~/modules/common/form-fields/input-form-field';
import { SelectLanguage } from '~/modules/common/form-fields/select-language';
import { SlugFormField, showTakenSlug } from '~/modules/common/form-fields/slug-form-field';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { Checkbox } from '~/modules/ui/checkbox';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { Input } from '~/modules/ui/input';
import { Label } from '~/modules/ui/label';
import { useUpdateUser } from '~/modules/user/query';
import { useCurrentUser } from '~/modules/user/user-store';
import { formResolver, formValuesOf } from '~/utils/form-resolver';

const formSchema = zUpdateMeBody.pick({ thumbnailUrl: true, givenName: true, familyName: true, slug: true, languageCode: true, newsletter: true });

type FormValues = z.infer<typeof formSchema>;

type FormUser = Pick<User, 'id'> & Partial<FormValues>;

interface UpdateUserFormProps {
  user: FormUser;
}

export const updateUserFormId = (userId: string) => `update-user-${userId}`;

export function UpdateUserForm({ user }: UpdateUserFormProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const currentUser = useCurrentUser();
  const isSelf = currentUser.id === user.id;
  const languageLabelId = useId();

  const { mutate: updateUser, isPending } = useUpdateUser(user.id);

  const formOptions = { resolver: formResolver(formSchema), defaultValues: formValuesOf(formSchema, user) };

  const form = useFormWithUnsaved<FormValues>(updateUserFormId(user.id), { formOptions });

  const onSubmit = (changes: Partial<FormValues>) => {
    const toastMessage = isSelf ? t('c:success.profile_updated') : t('c:success.update_resource', { resource: t('c:user') });
    updateUser(changes, {
      toastMessage,
      onSuccess: (updatedUser) => {
        form.reset(formValuesOf(formSchema, updatedUser));
        overlay?.close();
      },
      onError: showTakenSlug(form),
    });
  };

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleChanges(onSubmit)} className="flex w-full flex-col gap-6">
        <AvatarFormField control={form.control} name="thumbnailUrl" entity={{ ...user, entityType: 'user' }} />
        {isSelf && (
          <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
            <InputFormField control={form.control} name="givenName" label={t('c:given_name')} autoComplete="given-name" />
            <InputFormField control={form.control} name="familyName" label={t('c:family_name')} autoComplete="family-name" />
          </div>
        )}

        <SlugFormField label={t('c:resource_handle', { resource: t('c:user') })} description={t('c:user_handle.text')} />

        {isSelf && (
          <>
            {currentUser.email && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="account-email">{t('c:email')}</Label>
                <Input id="account-email" value={currentUser.email} autoComplete="off" disabled />
              </div>
            )}

            <FormField
              control={form.control}
              name="languageCode"
              render={({ field }) => (
                <FormItem name="languageCode">
                  <FormLabel id={languageLabelId} required>
                    {t('c:language_code')}
                  </FormLabel>
                  <SelectLanguage
                    options={[...appConfig.languageCodes]}
                    value={field.value ?? appConfig.defaultLanguageCode}
                    onChange={field.onChange}
                    labelId={languageLabelId}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="newsletter"
              render={({ field }) => (
                <FormItem className="flex-row items-center" name="newsletter">
                  <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                  <FormLabel>{t('c:newsletter')}</FormLabel>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        )}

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
