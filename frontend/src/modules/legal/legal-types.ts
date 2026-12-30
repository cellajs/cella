// review:reviewed by:flipvanhaaren (2026-12-16, 7595b1b5)

import type { EntityRole } from 'shared';
import type { TKey } from '~/lib/i18n-locales';

/** First section of each legal page; the page wrapper holds its spy anchor to show the page title on a jump. */
export const legalOverviewId = 'overview';

export interface LegalSectionConfig {
  id: string;
  label: string | null;
}

export interface LegalTextConfig {
  label: string;
  sections: LegalSectionConfig[];
}

export type LegalTexts = Record<string, LegalTextConfig>;

/** Text an app adds to the privacy policy: paragraphs at the end of a section, or a section after one of the template's. */
export type AppPrivacyText = { section: string; paragraphs: string[] } | { after: string; id: string; label: string; paragraphs: string[] };

export interface Subprocessor {
  slug: string;
  name: string;
  /** Equal to `appConfig.company.name` for a service the company runs itself: the table calls it our own. */
  legalName: string;
  website: string;
  servicesProvided: string[];
  categoriesOfPersonalData: string[];
  country: string;
  /** Data the processor keeps on its own schedule; the privacy page shows it in the subprocessors table. */
  retention?: { what: string; days: number };
  /** Receives the servers' and the browser's monitoring reports. The privacy page describes monitoring only while a listed service does. */
  monitoring?: boolean;
}

export interface SharedDataType {
  slug: string;
  name: string;
  purpose: string;
  legalBasis: string;
  dataCategories: string[];
}

interface RetentionNote {
  text: TKey;
  /** The `count` of `text`. */
  count?: number;
  /** The `roles` of `text`, shown as their labels. */
  roles?: readonly EntityRole[];
}

/** A row of the retention schedule. Its numbers are read from `appConfig`, never typed. */
export interface RetentionRow {
  slug: string;
  data: TKey;
  /** When the data goes, in words. */
  removed: TKey;
  /** The `count` of `removed`. */
  count?: number;
  notes?: RetentionNote[];
}

export interface AccessibilityLimitation {
  /** What does not work yet, in plain words. */
  description: string;
  /** WCAG success criteria it fails, e.g. `['2.1.4']`. */
  criteria: string[];
  /** What a user can do in the meantime, or the planned fix. */
  workaround?: string;
}

export interface AccessibilityReport {
  /** Template edition, e.g. `VPAT® 2.5Rev WCAG`. */
  edition: string;
  /** Day of the report as `YYYY-MM-DD`. */
  date: string;
  /** Downloadable PDF, under `/static`. */
  pdfUrl: string;
}

/** Success criteria per outcome; together they add up to all criteria of the standard. */
export interface AccessibilityResults {
  /** Pages and states the review covered. */
  pagesAndStates: number;
  supports: number;
  partiallySupports: number;
  doesNotSupport: number;
  notApplicable: number;
  /** Criteria nobody could evaluate yet, e.g. `['4.1.2 Name, Role, Value']`. */
  notEvaluated: string[];
}

export interface AccessibilityReview {
  standard: string;
  /** Day of the last review as `YYYY-MM-DD`. Null until the first review is done. */
  reviewedAt: string | null;
  /** True while no person has confirmed the results: the statement calls them provisional and the report a draft. */
  provisional?: boolean;
  results?: AccessibilityResults;
  limitations: AccessibilityLimitation[];
  report: AccessibilityReport | null;
  /** The app's own items for "What you can do", listed after the template's. */
  whatYouCanDo?: string[];
}
