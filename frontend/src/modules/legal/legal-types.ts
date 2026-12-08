import type { ComponentType, LazyExoticComponent } from 'react';
import type { TKey } from '~/lib/i18n-locales';

/** Id of each subject's first section, above its first heading. The page wrapper carries its spy anchor: a jump to it shows the subject title. */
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
  /** Absent for a service that signs no processing agreement with us, as an identity federation. */
  dpa?: { signed: boolean; effectiveDate: string; url: string };
  /** Data the processor keeps on its own schedule, which the privacy page's retention table lists as kept by it. */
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

/** The privacy page's words for each record of the retention schedule, by its `what`: `null` keeps a record that names no one, or lives minutes, off the page, and a record missing here shows its `what`, in English, until an app words it. */
export type RetentionRecordLabels = Partial<Record<string, TKey | null>>;

/** A row of the privacy page's retention schedule that states several records of the schedule together, each by its `what`. */
export interface RetentionRowWording {
  label: TKey;
  /** The period in words, its days as `count`, for records counted from different moments. Absent, the first record's own rule shows. */
  rule?: TKey;
  /** Records that share the row's period. */
  records: string[];
  /** A sentence under the row for a record with a period of its own, by its `what`, with its days or its cap as `count`. */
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

/** How many success criteria of the standard ended in each outcome; together they add up to all of them. */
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
  /** True while no person confirmed the results: the statement then calls them provisional and the report a draft. */
  provisional?: boolean;
  results?: AccessibilityResults;
  limitations: AccessibilityLimitation[];
  report: AccessibilityReport | null;
  /** The app's own items for "What you can do", such as the keys of its views, after the template's. */
  whatYouCanDo?: string[];
}
