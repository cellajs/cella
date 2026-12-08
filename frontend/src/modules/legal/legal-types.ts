import type { ComponentType, LazyExoticComponent } from 'react';
import type { TKey } from '~/lib/i18n-locales';

/** First section of each subject; the page wrapper holds its spy anchor to show the subject title on a jump. */
export const legalOverviewId = 'overview';

export interface LegalSectionConfig {
  id: string;
  label: string | null;
}

export interface LegalTextConfig {
  component: LazyExoticComponent<ComponentType>;
  label: string;
  sections: LegalSectionConfig[];
}

export type LegalTexts = Record<string, LegalTextConfig>;

export interface Subprocessor {
  slug: string;
  name: string;
  legalName: string;
  website: string;
  servicesProvided: string[];
  processingActivities: string[];
  categoriesOfPersonalData: string[];
  purposes: string[];
  country: string;
  /** Absent for a service without a processing agreement, e.g. an identity federation. */
  dpa?: { signed: boolean; effectiveDate: string; url: string };
  /** Data the processor keeps on its own schedule; the privacy page shows it in the subprocessors table. */
  retention?: { what: string; days: number };
  optional?: boolean;
}

export interface SharedDataType {
  slug: string;
  name: string;
  purpose: string;
  legalBasis: string;
  dataCategories: string[];
  dataSubjects: string[];
  storageLocation: string;
  optional?: boolean;
}

/** By `what`: `null` hides a record that names no one or lives minutes; a missing key shows `what` in English. */
export type RetentionRecordLabels = Partial<Record<string, TKey | null>>;

/** A retention schedule row that states several records together, each named by its `what`. */
export interface RetentionRowWording {
  label: TKey;
  /** The period in words, with its days as `count`; absent, the first record's own rule shows. */
  rule?: TKey;
  /** Records that share the row's period. */
  records: string[];
  /** Keyed by `what`: a sentence under the row for a record with its own period, its days or cap as `count`. */
  notes?: Record<string, TKey>;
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
