// review:unreviewed

import { onlineManager, useSuspenseQueries, useSuspenseQuery } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { FormProvider, useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { ApiKey, CreateServiceAccountResponse, ServiceAccount } from 'sdk';
import { zCreateServiceAccountBody } from 'sdk/zod.gen';
import { hierarchy } from 'shared';
import type { z } from 'zod';
import { ensureStepUp } from '~/modules/auth/step-up';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ExpandableList } from '~/modules/common/expandable-list';
import { TileListHeading } from '~/modules/common/expandable-tile';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputFormField } from '~/modules/common/form-fields/input-form-field';
import { SelectRoleRadio } from '~/modules/common/form-fields/select-role-radio';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { useCanAssignRole } from '~/modules/entities/use-can';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { ApiKeyTile, isEndedKey, KeylessAccountTile, keyEndedAt } from '~/modules/service-accounts/api-key-tile';
import { apiKeysQueryOptions, serviceAccountsQueryOptions, useCreateServiceAccountMutation } from '~/modules/service-accounts/query';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { FormField, FormItem, FormLabel } from '~/modules/ui/form';
import { formResolver } from '~/utils/form-resolver';

const defaultKeyRole = hierarchy.getLeastInviteRole('organization');

const formSchema = zCreateServiceAccountBody.pick({ name: true, role: true });

type FormValues = z.infer<typeof formSchema>;

/** A key from the create response, the only response that carries its plaintext. */
type CreatedApiKey = NonNullable<CreateServiceAccountResponse['apiKey']>;

interface CreateApiKeyFormProps {
  organization: EnrichedOrganization;
  onCreated: (apiKey: CreatedApiKey) => void;
}

function CreateApiKeyForm({ organization, onCreated }: CreateApiKeyFormProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const canGrantRole = useCanAssignRole();
  const { mutateAsync: create, isPending } = useCreateServiceAccountMutation();

  // The backend caps the role at the maker's own; the form offers no role it would refuse.
  const grantableRoles = hierarchy.getInviteRoles('organization').filter((role) => canGrantRole(role, organization));

  const form = useForm<FormValues>({ resolver: formResolver(formSchema), defaultValues: { name: '', role: defaultKeyRole } });
  const { isDirty } = useFormState({ control: form.control });

  const onSubmit = (values: FormValues) => {
    const name = values.name.trim();
    // The `mutateAsync` promise settles even when the dialog closed mid-request: the plaintext always reaches the card.
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    create({ path, body: { name, role: values.role, apiKey: { name, scopes: 'all' } } }).then(
      ({ apiKey }) => {
        if (apiKey) onCreated(apiKey);
        overlay?.close();
      },
      // The mutation reports its own failures; the form stays open for another try.
      () => {},
    );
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

        <FormField
          control={form.control}
          name="role"
          render={({ field: { value, onChange } }) => (
            <FormItem>
              <FormLabel nativeLabel={false}>{t('c:role')}</FormLabel>
              <SelectRoleRadio value={value} onChange={onChange} options={grantableRoles} />
            </FormItem>
          )}
        />

        <FormActions>
          <SubmitButton loading={isPending}>{t('c:create')}</SubmitButton>
          <CancelButton dirty={isDirty} onClick={() => form.reset()} />
        </FormActions>
      </form>
    </FormProvider>
  );
}

/** An active key with its account, or an account without an active key. */
interface ActiveItem {
  /** The key's id, or the account's when it has no active key. */
  id: string;
  account: ServiceAccount;
  apiKey?: ApiKey;
  /** True on the account's newest active key, which shows the account's last use. */
  showActivity?: boolean;
}

/** The organization's API keys and keyless service accounts, a list of the Integrations card. */
export function ApiKeysList({ organization }: { organization: EnrichedOrganization }) {
  const { t } = useTranslation();
  const path = { tenantId: organization.tenantId, organizationId: organization.id };
  // An installation's account holds no key; an LTI tool's shows in the LTI tools list.
  const accounts = useSuspenseQuery(serviceAccountsQueryOptions(path)).data.results.filter((account) => !account.oauthClientId);
  const keyLists = useSuspenseQueries({ queries: accounts.map((account) => apiKeysQueryOptions(path, account.id)) });
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // Plaintext by key id, in component state only: it never enters the query cache, which persists.
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  // Open tile: a key id or an account id.
  const [openTile, setOpenTile] = useState<string[]>([]);

  // Keys arrive newest first, per account
  const active: ActiveItem[] = [];
  const ended: { id: string; account: ServiceAccount; apiKey: ApiKey }[] = [];
  accounts.forEach((account, index) => {
    const keys = keyLists[index].data.results;
    const activeKeys = keys.filter((apiKey) => !isEndedKey(apiKey));
    if (!activeKeys.length) active.push({ id: account.id, account });
    for (const [keyIndex, apiKey] of activeKeys.entries()) active.push({ id: apiKey.id, account, apiKey, showActivity: keyIndex === 0 });
    for (const apiKey of keys.filter(isEndedKey)) ended.push({ id: apiKey.id, account, apiKey });
  });
  const endedTime = (apiKey: ApiKey) => new Date(keyEndedAt(apiKey) ?? 0).getTime();
  ended.sort((a, b) => endedTime(b.apiKey) - endedTime(a.apiKey));

  const openCreateDialog = async () => {
    if (!onlineManager.isOnline()) return toastOffline();

    // Minting a key needs a second factor proven on this session, asked before the form opens so the form submits once.
    const steppedUp = await ensureStepUp('factor').then(
      () => true,
      () => false,
    );
    if (!steppedUp) return;

    const onCreated = ({ id, secret }: CreatedApiKey) => {
      setSecrets((prev) => ({ ...prev, [id]: secret }));
      setOpenTile([id]);
    };

    dialoger.getState().create(<CreateApiKeyForm organization={organization} onCreated={onCreated} />, {
      id: 'create-api-key',
      triggerRef: addButtonRef,
      className: 'sm:max-w-xl',
      title: t('c:create_resource', { resource: t('c:api_key') }),
      description: t('c:create_api_key.text'),
    });
  };

  return (
    <Accordion value={openTile} onValueChange={setOpenTile} className="flex flex-col gap-3">
      <TileListHeading title={t('c:api_keys')} count={active.length} help={t('c:api_keys.text')}>
        <Button ref={addButtonRef} className="-mr-2" variant="ghost" size="sm" onClick={openCreateDialog}>
          <PlusIcon />
          {t('c:add_resource', { resource: t('c:api_key') })}
        </Button>
      </TileListHeading>
      {active.length === 0 && ended.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('c:no_resource_yet', { resource: t('c:api_key_other') })}</p>
      )}
      {active.length > 0 && (
        <div className="flex flex-col gap-2">
          <ExpandableList
            items={active}
            renderItem={({ account, apiKey, showActivity }) =>
              apiKey ? (
                <ApiKeyTile apiKey={apiKey} account={account} path={path} secret={secrets[apiKey.id]} showActivity={showActivity} />
              ) : (
                <KeylessAccountTile account={account} />
              )
            }
            initialDisplayCount={3}
          />
        </div>
      )}

      {ended.length > 0 && (
        <>
          <TileListHeading className="mt-3" title={t('c:ended')} count={ended.length} />
          <div className="flex flex-col gap-2">
            <ExpandableList
              items={ended}
              renderItem={({ account, apiKey }) => <ApiKeyTile apiKey={apiKey} account={account} path={path} />}
              initialDisplayCount={2}
            />
          </div>
        </>
      )}
    </Accordion>
  );
}
