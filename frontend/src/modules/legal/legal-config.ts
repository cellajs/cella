import { appConfig, isStrategyEnabled } from 'shared';
import { appDataTypes, appRetentionRecordLabels, appSubprocessors } from '~/modules/legal/legal-config.app';
import type { LegalTexts, RetentionRecordLabels, RetentionRowWording, SharedDataType, Subprocessor } from '~/modules/legal/legal-types';
import { lazyNamed } from '~/utils/lazy-named';

export type LegalSubject = keyof typeof legalConfig;

/** Sections are declared statically so the legal page needs no DOM scanning. */
export const legalConfig = {
  privacy: {
    component: lazyNamed(() => import('~/modules/legal/privacy-text'), 'PrivacyText'),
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
    ],
  },
  terms: {
    component: lazyNamed(() => import('~/modules/legal/terms-text'), 'TermsText'),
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
    component: lazyNamed(() => import('~/modules/legal/accessibility-text'), 'AccessibilityText'),
    label: 'c:accessibility',
    sections: [
      { id: 'overview', label: null },
      { id: 'what-you-can-do', label: 'What you can do' },
      { id: 'known-limitations', label: 'Known limitations' },
      { id: 'how-we-test', label: 'How we test' },
    ],
  },
} as const satisfies LegalTexts;

export const legalSubjects = Object.keys(legalConfig) as [LegalSubject, ...LegalSubject[]];

/** Default legal subject used when no or an unknown subject is requested. */
export const defaultLegalSubject = legalSubjects[0];

/** The template's subprocessors handling personal data; `processorInUse` leaves out one whose feature the app has off. */
const templateSubprocessors: Subprocessor[] = [
  {
    slug: 'scaleway',
    name: 'Scaleway',
    legalName: 'Scaleway SAS',
    website: 'https://www.scaleway.com/',
    servicesProvided: ['Server', 'database', 'object storage'],
    processingActivities: ['Hosting and storing customer data', 'Serving and transferring files'],
    categoriesOfPersonalData: ['Contact data', 'identifiers', 'customer content and files'],
    purposes: ['Service hosting and data storage', 'Backup and availability', 'Content delivery'],
    country: 'France',
    dpa: { signed: true, effectiveDate: '2022-07-01', url: 'https://www.scaleway.com/en/terms-and-conditions/data-processing-agreement/' },
  },
  {
    slug: 'brevo',
    name: 'Brevo',
    legalName: 'Brevo',
    website: 'https://www.brevo.com/',
    servicesProvided: ['Transactional email delivery'],
    processingActivities: ['Sending verification, notification and system emails'],
    categoriesOfPersonalData: ['Email addresses', 'names', 'email content'],
    purposes: ['Transactional email delivery', 'Email deliverability tracking'],
    country: 'France',
    dpa: { signed: true, effectiveDate: '2023-01-01', url: 'https://www.brevo.com/legal/termsofuse/#data-processing-agreement' },
    retention: { what: 'Email delivery logs', days: 30 },
  },
  {
    slug: 'transloadit',
    name: 'Transloadit',
    legalName: 'Transloadit Ltd.',
    website: 'https://transloadit.com/',
    servicesProvided: ['File processing', 'image and video encoding'],
    processingActivities: ['Transforming, validating and encoding uploaded files'],
    categoriesOfPersonalData: ['Uploaded files', 'file metadata'],
    purposes: ['File transformation and validation', 'Image processing'],
    country: 'Germany',
    dpa: { signed: true, effectiveDate: '2023-01-01', url: 'https://transloadit.com/legal/dpa/' },
    optional: true,
  },
  {
    slug: 'gleap',
    name: 'Gleap',
    legalName: 'Gleap GmbH',
    website: 'https://gleap.io/',
    servicesProvided: ['Customer support', 'bug reporting'],
    processingActivities: ['Collecting and storing support messages, feedback and browser context'],
    categoriesOfPersonalData: ['Email addresses', 'support messages', 'browser and page context'],
    purposes: ['Customer support', 'Bug reporting and feedback'],
    country: 'Austria',
    dpa: { signed: true, effectiveDate: '2023-01-01', url: 'https://gleap.io/privacy-policy/' },
    optional: true,
  },
  {
    slug: 'surfconext',
    name: 'SURFconext',
    legalName: 'SURF B.V.',
    website: 'https://www.surf.nl/en/services/surfconext',
    servicesProvided: ['Sign-in through your institution'],
    processingActivities: ['Passing the sign-in at your institution on to the Service'],
    categoriesOfPersonalData: ['Names', 'email addresses', 'institution and role there', 'identifiers'],
    purposes: ['Sign-in through an institution'],
    country: 'Netherlands',
    optional: true,
  },
];

/** Whether the app uses a template processor that serves one feature, by slug; any other processor is always in use. */
const processorInUse: Partial<Record<string, boolean>> = {
  transloadit: appConfig.has.uploads,
  gleap: appConfig.has.chatSupport,
  surfconext: isStrategyEnabled('sso') && 'surfconext' in appConfig.federations,
};

/** The template's processors in use, then the app's own. */
export const subprocessors = [...templateSubprocessors.filter(({ slug }) => processorInUse[slug] !== false), ...appSubprocessors];

/** Personal data we process as controller; content an organization controls is left out (we process it on its behalf). */
const templateDataTypes: SharedDataType[] = [
  {
    slug: 'account',
    name: 'Account',
    purpose: 'Provide your account and memberships, sign you in and send you service emails.',
    legalBasis: 'Contract',
    dataCategories: ['name', 'email address', 'profile', 'sign-in methods', 'preferences', 'organizations and roles'],
    dataSubjects: ['end users'],
    storageLocation: 'Primary database (EU)',
  },
  {
    slug: 'auth_sessions',
    name: 'Sessions and devices',
    purpose: 'Keep you signed in, warn you about new devices and limit abuse.',
    legalBasis: 'Contract and legitimate interest',
    dataCategories: ['device and browser', 'hashed IP address with country and network'],
    dataSubjects: ['end users'],
    storageLocation: 'Primary database (EU)',
  },
  {
    slug: 'requests',
    name: 'Requests',
    purpose: 'Answer your contact messages, waitlist entries and requests for information.',
    legalBasis: 'Legitimate interest',
    dataCategories: ['name', 'email address', 'message'],
    dataSubjects: ['visitors', 'end users'],
    storageLocation: 'Primary database (EU)',
  },
  {
    slug: 'activity',
    name: 'Activity',
    purpose: 'Sync changes between your devices and notify you.',
    legalBasis: 'Contract',
    dataCategories: ['history of your changes', 'notifications', 'what you have seen'],
    dataSubjects: ['end users'],
    storageLocation: 'Primary database (EU)',
  },
  {
    slug: 'usage_days',
    name: 'Usage days',
    purpose: 'Count use per day: each request reported to monitoring names the day you were last active before it.',
    legalBasis: 'Legitimate interest',
    dataCategories: ['the last two days you were active, in each organization and in the Service, until your account is deleted'],
    dataSubjects: ['end users'],
    storageLocation: 'Primary database (EU)',
    optional: true,
  },
  {
    slug: 'error_data',
    name: 'Monitoring',
    purpose: 'Find and fix errors and failed requests, and count use per organization.',
    legalBasis: 'Legitimate interest',
    dataCategories: [
      'errors and log lines',
      'pages visited, clicks and requests',
      'the site and campaign you came from',
      'days you were last active',
      'browser, language and time zone',
      'user, organization and workspace ids',
      'page load ids',
      'organization and workspace names',
    ],
    dataSubjects: ['end users'],
    storageLocation: 'The monitoring service this app reports to',
    optional: true,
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
    dataSubjects: ['end users'],
    storageLocation: 'Primary database (EU)',
    optional: true,
  },
];

/** The template's personal data the app's sign-in strategies keep, then the app's own. */
export const sharedDataTypes = [
  ...templateDataTypes.filter(({ slug }) => slug !== 'institution_sign_in' || isStrategyEnabled('sso')),
  ...appDataTypes,
];

/** The template's records in words, then the app's, whose entry wins for the same `what`. */
export const retentionRecordLabels: RetentionRecordLabels = {
  'Demo tenants, with everything in them': 'c:retention.demo',
  'Activity history': 'c:retention.activities',
  'Seen marks': 'c:retention.seen_by',
  Notifications: 'c:retention.notifications',
  Sessions: 'c:retention.sessions',
  'Known devices': 'c:retention.devices',
  'Push subscriptions': 'c:retention.push_subscriptions',
  'Pending invitations': 'c:retention.pending_invitations',
  'Declined invitations': 'c:retention.declined_invitations',
  'Contact messages, waitlist entries and info requests': 'c:retention.requests',
  'Single-use tokens, such as sign-in links and codes': 'c:retention.tokens',
  'API keys': 'c:retention.api_keys',
  'Accounts an LTI member import made for someone who never launched': 'c:retention.unlaunched_accounts',
  'OAuth server records, such as grants and codes': 'c:retention.oauth_grants',
  'OAuth server records once used': 'c:retention.used_oauth_grants',
  'Rate limit counters': 'c:retention.rate_limits',
  'Passkey challenges': null,
  'LTI connections a registration left pending': null,
  'Counters of a removed channel': null,
  'Counters of a removed product': null,
  ...appRetentionRecordLabels,
};

/**
 * Rows of the privacy page's retention schedule that state several records together. A row forms only while the schedule
 * holds all its `records` under one period; otherwise each record keeps a row of its own, worded by `retentionRecordLabels`.
 */
export const retentionRows: RetentionRowWording[] = [
  { label: 'c:retention.history_and_notifications', records: ['Activity history', 'Seen marks', 'Notifications'] },
  {
    label: 'c:retention.exports',
    records: ['Export archives and their zips'],
    notes: { 'Export archives that never became ready': 'c:retention.unfinished_exports_note' },
  },
  {
    label: 'c:retention.sign_in_records',
    rule: 'c:retention.days_after_end',
    records: ['Sessions', 'Single-use tokens, such as sign-in links and codes', 'API keys'],
    notes: {
      'OAuth server records, such as grants and codes': 'c:retention.app_access_note',
      'OAuth server records once used': 'c:retention.used_app_access_note',
    },
  },
  {
    label: 'c:retention.devices_and_push',
    rule: 'c:retention.days_after_last_seen',
    records: ['Known devices', 'Push subscriptions'],
    notes: {
      'Known devices beyond the cap per user': 'c:retention.device_cap_note',
      'Push subscriptions beyond the cap per user': 'c:retention.push_cap_note',
    },
  },
  {
    label: 'c:retention.invitations',
    records: ['Pending invitations'],
    notes: { 'Declined invitations': 'c:retention.declined_invitations_note' },
  },
];
