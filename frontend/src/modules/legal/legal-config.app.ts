// review:reviewed by:flipvanhaaren (2026-12-16, 3cb3adfc)

import { appConfig } from 'shared';
import type { AccessibilityReview, AppPrivacyText, RetentionRow, SharedDataType, Subprocessor } from '~/modules/legal/legal-types';

/** What people use the app for, in one or two full sentences. The privacy policy opens "Data we process" with it: each purpose in the table has to follow from it. */
export const servicePurpose = `${appConfig.name} is in essence a template for building web apps, not a ready-made product for daily use. The purpose of the Service is to present that template: you can try accounts, organizations and working together on content.`;

/** Processors of the app's own, listed after the template's. */
export const appSubprocessors: Subprocessor[] = [
  {
    slug: 'tracy',
    name: 'Tracy',
    legalName: 'Shareworks Solutions BV',
    website: 'https://tracy.eu/',
    servicesProvided: ['Error, log and usage monitoring'],
    categoriesOfPersonalData: ['Errors and log lines', 'pages visited, clicks and requests', 'user id, role and organization id'],
    country: 'Netherlands',
    retention: { what: 'Monitoring reports', days: 90 },
    monitoring: true,
  },
];

/** Personal data the app's own modules process as controller, listed after the template's. */
export const appDataTypes: SharedDataType[] = [];

/** Paragraphs and sections the app adds to the privacy text; none replaces or removes a template sentence. */
export const appPrivacyText: AppPrivacyText[] = [];

/** Retention rows for personal data the app's own `appSweepRules` remove, listed after the template's. Their words are keys of `common.app.json`. */
export const appRetentionRows: RetentionRow[] = [];

/** Accessibility review results the statement shows; nothing is claimed before a review. `pnpm cella a11y report --publish` prints them from the ledger, and the descriptions are shortened here for the statement's reader. */
export const accessibilityReview: AccessibilityReview = {
  standard: 'WCAG 2.2 Level AA',
  reviewedAt: '2026-10-03',
  provisional: true,
  results: {
    pagesAndStates: 26,
    supports: 43,
    partiallySupports: 3,
    doesNotSupport: 0,
    notApplicable: 6,
    notEvaluated: ['2.4.5 Multiple Ways', '4.1.2 Name, Role, Value', '4.1.3 Status Messages'],
  },
  limitations: [
    {
      description: 'Long names in the menu are cut off when you increase the spacing of text.',
      criteria: ['1.4.12'],
    },
    {
      description: 'Short confirmation messages close by themselves after 4 seconds.',
      criteria: ['2.2.1'],
      workaround:
        'With more contrast, turned on under Preferences or on your device, they stay until you close them. You can also hover a message or press F6 to hold it.',
    },
    {
      description: 'Setting up an authenticator app must be finished within 5 minutes.',
      criteria: ['2.2.1'],
      workaround: 'After that you can start again with a new QR code.',
    },
    {
      description: 'The width of the docs sidebar and of table columns can only be set freely by dragging.',
      criteria: ['2.5.7'],
      workaround: 'A double-click resets the sidebar or fits a column to its content, and the keyboard resizes both.',
    },
  ],
  report: { edition: 'VPAT® 2.5Rev WCAG', date: '2026-10-03', pdfUrl: '/static/common/accessibility-conformance-report.pdf' },
};
