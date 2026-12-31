// review:reviewed by:flipvanhaaren (2026-12-16, b0c2daa6)

import { appConfig, hierarchy, isAuthMethodEnabled, nonEmpty } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';
import { roleReach } from '~/modules/common/role-reach';
import { appDataTypes, appPrivacyText, appRetentionRows, appSubprocessors } from '~/modules/legal/legal-config.app';
import type { LegalSectionConfig, LegalTexts, RetentionRow, SharedDataType, Subprocessor } from '~/modules/legal/legal-types';

export type LegalPageId = keyof typeof legalConfig;

/** A privacy section followed by the sections `appPrivacyText` adds after it. */
const withAppSections = (section: LegalSectionConfig): LegalSectionConfig[] => [
  section,
  ...appPrivacyText.flatMap((text) => ('after' in text && text.after === section.id ? [{ id: text.id, label: text.label }] : [])),
];

/** Sections are declared statically so the legal page needs no DOM scanning. */
export const legalConfig = {
  privacy: {
    label: 'c:privacy_policy',
    sections: [
      { id: 'overview', label: null },
      { id: 'how-we-use-data', label: 'Data we process' },
      { id: 'retention', label: 'How long we keep data' },
      { id: 'data-processing', label: 'Who sees your data' },
      { id: 'subprocessors', label: 'Subprocessors' },
      { id: 'cookies', label: 'Cookies and storage' },
      { id: 'security', label: 'Security' },
      { id: 'your-rights', label: 'Your rights' },
      { id: 'changes', label: 'Policy changes' },
    ].flatMap(withAppSections),
  },
  terms: {
    label: 'c:terms_of_use',
    sections: [
      { id: 'overview', label: null },
      { id: 'agreement', label: 'Agreement' },
      { id: 'accounts', label: 'Accounts' },
      { id: 'acceptable-use', label: 'Acceptable use' },
      { id: 'intellectual-property', label: 'Intellectual property' },
      { id: 'service-changes', label: 'Service changes' },
      { id: 'termination', label: 'Termination' },
      { id: 'disclaimers', label: 'Disclaimers' },
      { id: 'liability', label: 'Liability' },
      { id: 'indemnification', label: 'Indemnification' },
      { id: 'governing-law', label: 'Governing law' },
      { id: 'general', label: 'General' },
    ],
  },
  accessibility: {
    label: 'c:accessibility',
    sections: [
      { id: 'overview', label: null },
      { id: 'what-you-can-do', label: 'What you can do' },
      { id: 'known-limitations', label: 'Known limitations' },
      { id: 'how-we-test', label: 'How we test' },
    ],
  },
} as const satisfies LegalTexts;

export const legalPageIds = nonEmpty(objectKeys(legalConfig));

export const defaultLegalPageId = legalPageIds[0];

const templateSubprocessors: Subprocessor[] = [
  {
    slug: 'scaleway',
    name: 'Scaleway',
    legalName: 'Scaleway SAS',
    website: 'https://www.scaleway.com/',
    servicesProvided: ['Server', 'database', 'object storage'],
    categoriesOfPersonalData: ['Contact data', 'identifiers', 'customer content and files'],
    country: 'France',
  },
  {
    slug: 'brevo',
    name: 'Brevo',
    legalName: 'Sendinblue SAS',
    website: 'https://www.brevo.com/',
    servicesProvided: ['Transactional email delivery'],
    categoriesOfPersonalData: ['Email addresses', 'names', 'email content'],
    country: 'France',
    retention: { what: 'Email delivery logs', days: 30 },
  },
  {
    slug: 'transloadit',
    name: 'Transloadit',
    legalName: 'Transloadit-II GmbH',
    website: 'https://transloadit.com/',
    servicesProvided: ['File processing', 'image and video encoding'],
    categoriesOfPersonalData: ['Uploaded files', 'file metadata'],
    country: 'Germany',
  },
  {
    slug: 'gleap',
    name: 'Gleap',
    legalName: 'Gleap GmbH',
    website: 'https://gleap.io/',
    servicesProvided: ['Customer support', 'bug reporting'],
    categoriesOfPersonalData: ['Email addresses', 'support messages', 'browser and page context'],
    country: 'Austria',
  },
];

/** Keyed by slug; a processor without an entry is always in use. */
const processorInUse: Partial<Record<string, boolean>> = {
  transloadit: appConfig.has.uploads,
  gleap: appConfig.has.chatSupport,
};

export const subprocessors = [...templateSubprocessors.filter(({ slug }) => processorInUse[slug] !== false), ...appSubprocessors];

/** The listed service that receives monitoring reports, if the app reports anywhere. */
export const monitoringService = subprocessors.find(({ monitoring }) => monitoring);

/** Personal data the company processes as controller; content an organization controls is left out. */
const templateDataTypes: SharedDataType[] = [
  {
    slug: 'account',
    name: 'Account',
    purpose: 'Provide your account and memberships, sign you in and send you service emails.',
    legalBasis: 'Contract',
    dataCategories: ['name', 'email address', 'profile', 'sign-in methods', 'preferences', 'organizations and roles'],
  },
  {
    slug: 'auth_sessions',
    name: 'Sessions and devices',
    purpose: 'Keep you signed in, warn you about new devices and limit abuse.',
    legalBasis: 'Contract and legitimate interest',
    dataCategories: ['device and browser', 'hashed IP address with country and network'],
  },
  {
    slug: 'submissions',
    name: 'Submissions',
    purpose: `Reply to your contact messages${appConfig.has.waitlist ? ', waitlist entries' : ''} and requests for information.`,
    legalBasis: 'Legitimate interest',
    dataCategories: ['name', 'email address', 'message'],
  },
  {
    slug: 'activity',
    name: 'Activity',
    purpose: 'Sync changes between your devices and notify you.',
    legalBasis: 'Contract',
    dataCategories: ['history of your changes', 'notifications', 'what you have seen'],
  },
  {
    slug: 'error_data',
    name: 'Monitoring',
    purpose: 'Find and fix errors, trace privacy/security anomalies, count use per organization.',
    legalBasis: 'Legitimate interest',
    dataCategories: [
      'errors and log lines',
      'pages visited, clicks and requests',
      'the last two days you were active',
      'browser, language and time zone',
      'user id, role and organization id',
      'organization names',
    ],
  },
  {
    slug: 'institution_sign_in',
    name: 'From your institution',
    purpose: 'Sign you in through your institution and give you access to the organization that connected it.',
    legalBasis: 'Contract',
    dataCategories: [
      'name',
      'email address',
      'your institution',
      'your id and role there, such as student or staff',
      'how and when you signed in there',
    ],
  },
];

/** Keyed by slug; a data type without an entry is always processed. */
const dataTypeInUse: Partial<Record<string, boolean>> = {
  error_data: !!monitoringService,
  institution_sign_in: isAuthMethodEnabled('sso'),
};

export const sharedDataTypes = [...templateDataTypes.filter(({ slug }) => dataTypeInUse[slug] !== false), ...appDataTypes];

const { retention } = appConfig;

/** One row per kind of personal data a person would recognize; a rule of `sweepRules` over other data has none. */
const templateRetentionRows: RetentionRow[] = [
  {
    slug: 'account',
    data: 'c:retention.account',
    removed: 'c:retention.account_removed',
    notes: [{ text: 'c:retention.account_note' }, { text: 'c:retention.inactive_account_note', count: retention.inactiveAccountDays }],
  },
  {
    slug: 'deleted',
    data: 'c:retention.deleted',
    removed: 'c:retention.days_after_delete',
    count: retention.deletedDays,
    notes: [
      { text: 'c:retention.tenant_hold', count: retention.deletedDays },
      { text: 'c:retention.product_hold', count: retention.deletedDays },
    ],
  },
  {
    slug: 'quiet_organization',
    data: 'c:retention.quiet_organization',
    removed: 'c:retention.days_after_last_activity',
    count: retention.quietOrganizationDays + retention.deletedDays,
    notes: [{ text: 'c:retention.quiet_organization_note', count: retention.quietOrganizationDays }],
  },
  {
    slug: 'channel',
    data: 'c:retention.channel',
    removed: 'c:retention.channel_removed',
    notes: [
      { text: 'c:retention.quiet_channel_note', count: retention.quietChannelDays },
      { text: 'c:retention.archived_channel_note', count: retention.archivedChannelDays },
    ],
  },
  {
    slug: 'unreferenced',
    data: 'c:retention.unreferenced',
    removed: 'c:retention.days_after_creation',
    count: retention.unusedDays + retention.deletedDays,
    notes: [
      { text: 'c:retention.unreferenced_hold', count: retention.unusedDays },
      // Retention keeps unreferenced files homed at an upload target.
      ...(appConfig.attachmentUploadTargets.length ? [{ text: 'c:retention.unreferenced_listed_note' as const }] : []),
    ],
  },
  {
    slug: 'exports',
    data: 'c:retention.exports',
    removed: 'c:retention.days_after_completion',
    count: retention.bundleDaysAfterReady,
    notes: [{ text: 'c:retention.unfinished_exports_note', count: retention.unfinishedDays }],
  },
  {
    slug: 'history',
    data: 'c:retention.history_and_notifications',
    removed: 'c:retention.days_after_creation',
    count: retention.activityDays,
  },
  {
    slug: 'sign_in_records',
    data: 'c:retention.sign_in_records',
    removed: 'c:retention.days_after_end',
    count: retention.signInRecordDays,
    notes: [{ text: 'c:retention.app_access_note' }, { text: 'c:retention.used_app_access_note', count: retention.signInRecordDays }],
  },
  {
    slug: 'devices',
    data: 'c:retention.devices_and_push',
    removed: 'c:retention.days_after_last_seen',
    count: retention.deviceDays,
    notes: [{ text: 'c:retention.device_cap_note', count: appConfig.maxDevicesPerUser }],
  },
  { slug: 'submissions', data: 'c:retention.submissions', removed: 'c:retention.days_after_last_change', count: retention.submissionDays },
  {
    slug: 'invitations',
    data: 'c:invitation_other',
    removed: 'c:retention.days_after_last_change',
    count: retention.invitationDays,
    notes: [{ text: 'c:retention.declined_invitations_note', count: retention.declinedInvitationHoldDays }],
  },
  { slug: 'rate_limits', data: 'c:retention.rate_limits', removed: 'c:retention.rate_limits_removed' },
  {
    slug: 'unlaunched_accounts',
    data: 'c:retention.unlaunched_accounts',
    removed: 'c:retention.days_after_creation',
    count: retention.unusedDays,
    notes: [{ text: 'c:retention.unlaunched_accounts_note' }],
  },
  {
    slug: 'platform_account',
    data: 'c:retention.platform_account',
    removed: 'c:retention.days_after_last_activity',
    count: retention.inactiveLtiAccountDays,
    notes: [
      { text: `c:retention.platform_account_name_${roleReach(appConfig.ltiNamedRoles)}`, roles: appConfig.ltiNamedRoles },
      ...(appConfig.ltiAsksEmail ? [{ text: 'c:retention.platform_account_email' as const }] : []),
      { text: 'c:retention.platform_account_note' },
      // An import adds a listed person of such a role again.
      ...(appConfig.ltiImportedRoles.length ? [{ text: 'c:retention.platform_account_listed_note' as const }] : []),
      { text: 'c:retention.platform_account_again_note' },
    ],
  },
  { slug: 'demo', data: 'c:retention.demo', removed: 'c:retention.days_after_creation', count: retention.demoTenantDays },
];

/** Keyed by slug; a row without an entry always shows. */
const retentionRowInUse: Partial<Record<string, boolean>> = {
  channel: hierarchy.channelTypesBelowOrganization.length > 0,
  unreferenced: appConfig.productEmbeddings.some(({ lifecycle }) => lifecycle === 'owned'),
  unlaunched_accounts: isAuthMethodEnabled('lti'),
  platform_account: isAuthMethodEnabled('lti'),
  demo: appConfig.has.demos,
};

export const retentionRows = [...templateRetentionRows.filter(({ slug }) => retentionRowInUse[slug] !== false), ...appRetentionRows];
