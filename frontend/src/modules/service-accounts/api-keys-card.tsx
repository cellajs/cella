import { onlineManager, useSuspenseQueries, useSuspenseQuery } from '@tanstack/react-query';
import { KeyRoundIcon, PlusIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { ApiKey, CreateServiceAccountData, CreateServiceAccountResponse, ServiceAccount } from 'sdk';
import { zCreateServiceAccountBody } from 'sdk/zod.gen';
import { hierarchy } from 'shared';
import type { z } from 'zod';
import { ensureStepUp } from '~/modules/auth/step-up';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { ExpandableList } from '~/modules/common/expandable-list';
import { TileListHeading } from '~/modules/common/expandable-tile';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputFormField } from '~/modules/common/form-fields/input';
import { SelectRoleRadio } from '~/modules/common/form-fields/select-role-radio';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { ToolCard } from '~/modules/common/tool-card';
import { useCanAssignRole } from '~/modules/entities/use-can';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { ApiKeyTile, isEndedKey, KeylessAccountTile, keyEndedAt } from '~/modules/service-accounts/api-key-tile';
import { apiKeysQueryOptions, serviceAccountsQueryOptions, useCreateServiceAccountMutation } from '~/modules/service-accounts/query';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { Form, FormField, FormItem, FormLabel } from '~/modules/ui/field';
import type { QueryOrgContext } from '~/query/types';
import { formResolver } from '~/utils/form-resolver';

const createApiKeyDialogId = 'create-api-key';

// Narrowed to the organization roles the create body accepts: the hierarchy can type a role registry-wide.
const defaultKeyRole = hierarchy.getDefaultRole('organization') as CreateServiceAccountData['body']['role'];

const formSchema = zCreateServiceAccountBody.pick({ name: true, role: true });

type FormValues = z.infer<typeof formSchema>;

/** A key as the create response carries it: the one time it comes with its plaintext. */
type CreatedApiKey = NonNullable<CreateServiceAccountResponse['apiKey']>;

interface CreateApiKeyFormProps {
  organization: EnrichedOrganization;
  path: QueryOrgContext;
  onCreated: (apiKey: CreatedApiKey) => void;
}

/** Creating a key makes a service account named after it, bound to this organization with the role its maker picks. */
function CreateApiKeyForm({ organization, path, onCreated }: CreateApiKeyFormProps) {
  const { t } = useTranslation();
  const canGrantRole = useCanAssignRole();
  const { mutateAsync: create, isPending } = useCreateServiceAccountMutation();

  // The backend caps the role at the maker's own; the form offers no role it would refuse.
  const grantableRoles = hierarchy.getRoles('organization').filter((role) => canGrantRole(role, organization));

  const form = useForm<FormValues>({ resolver: formResolver(formSchema), defaultValues: { name: '', role: defaultKeyRole } });
  const { isDirty } = useFormState({ control: form.control });

  const closeDialog = () => dialoger.getState().remove(createApiKeyDialogId);

  const onSubmit = (values: FormValues) => {
    const name = values.name.trim();
    // Awaited on the promise, which settles even when the dialog closed mid-request: the plaintext always reaches the card.
    create({ path, body: { name, role: values.role, apiKey: { name, scopes: 'all' } } }).then(
      ({ apiKey }) => {
        if (apiKey) onCreated(apiKey);
        closeDialog();
      },
      // The mutation reports its own failures; the form stays open for another try.
      () => {},
    );
  };

  return (
    <Form {...form}>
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
    </Form>
  );
}

/** A live key with its account, or an account without one. */
interface ActiveItem {
  /** The key's id, or the account's when it has no live key. */
  id: string;
  account: ServiceAccount;
  apiKey?: ApiKey;
  /** The account's newest live key, which shows the account's last use. */
  showActivity?: boolean;
}

/** The organization's API keys, live ones first; Add API key opens the create dialog. */
export function ApiKeysCard({ organization }: { organization: EnrichedOrganization }) {
  const { t } = useTranslation();
  const path = { tenantId: organization.tenantId, organizationId: organization.id };
  // An installation's account holds no key; an LTI tool's shows in the LTI tools card.
  const accounts = useSuspenseQuery(serviceAccountsQueryOptions(path)).data.results.filter((account) => !account.oauthClientId);
  const keyLists = useSuspenseQueries({ queries: accounts.map((account) => apiKeysQueryOptions(path, account.id)) });
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // Plaintext by key id, in component state only: it never enters the query cache, which persists.
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  // The open tile, a key or account id; a created key opens with its secret
  const [openTile, setOpenTile] = useState<string[]>([]);

  // Keys arrive newest first, per account
  const active: ActiveItem[] = [];
  const ended: { id: string; account: ServiceAccount; apiKey: ApiKey }[] = [];
  accounts.forEach((account, index) => {
    const keys = keyLists[index].data.results;
    const liveKeys = keys.filter((apiKey) => !isEndedKey(apiKey));
    if (!liveKeys.length) active.push({ id: account.id, account });
    for (const [keyIndex, apiKey] of liveKeys.entries()) active.push({ id: apiKey.id, account, apiKey, showActivity: keyIndex === 0 });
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

    dialoger.getState().create(<CreateApiKeyForm organization={organization} path={path} onCreated={onCreated} />, {
      id: createApiKeyDialogId,
      triggerRef: addButtonRef,
      className: 'md:max-w-xl',
      title: t('c:create_resource', { resource: t('c:api_key') }),
      description: t('c:create_api_key.text'),
    });
  };

  return (
    <ToolCard label="c:api_keys" description={t('c:api_keys.text')}>
      <Accordion value={openTile} onValueChange={setOpenTile}>
        {accounts.length === 0 ? (
          <Button ref={addButtonRef} className="max-sm:w-full" variant="secondary" onClick={openCreateDialog}>
            <KeyRoundIcon />
            {t('c:create_resource', { resource: t('c:api_key') })}
          </Button>
        ) : (
          <>
            <TileListHeading title={t('c:active')} count={active.length}>
              <Button ref={addButtonRef} className="-mr-2" variant="ghost" size="sm" onClick={openCreateDialog}>
                <PlusIcon />
                {t('c:add_resource', { resource: t('c:api_key') })}
              </Button>
            </TileListHeading>
            <div className="mt-2 flex flex-col gap-2">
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
          </>
        )}

        {ended.length > 0 && (
          <>
            <TileListHeading className="mt-6 mb-3" title={t('c:ended')} count={ended.length} />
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
    </ToolCard>
  );
}
