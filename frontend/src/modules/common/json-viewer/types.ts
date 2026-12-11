// review status:unreviewed

import type { ComponentType, ReactNode } from 'react';
import type { JsonPath } from '~/modules/common/json-viewer/utils';

export interface DataTypeProps<T = unknown> {
  value: T;
  path: JsonPath;
}

// biome-ignore lint/suspicious/noExplicitAny: Allows a DataType<string> in the context's untyped slot
export interface DataType<T = any> {
  is: (value: unknown, path: JsonPath) => boolean;
  Component: ComponentType<DataTypeProps<T>>;
}

/** 'spec' makes each `$ref` a link to its target; 'schema' hides required arrays and shows keywords as labels */
export type JsonViewerOpenapi =
  | { mode: 'spec' }
  | {
      mode: 'schema';
      /** Leaves out `description` and `refDescription` keywords (default: false) */
      hideDescriptions?: boolean;
      /** Renders a `ref` label and an `extendsRef` value from the full `$ref` (default: the schema name) */
      renderRef?: (ref: string) => ReactNode;
      /** Renders a description's text under its field (default: the text) */
      renderDescription?: (text: string) => ReactNode;
    };

export interface JsonViewerProps {
  value: unknown;
  /** Levels expanded on first render (default: 3) */
  defaultInspectDepth?: number;
  /** A copy button on each object and array row (default: false) */
  enableClipboard?: boolean;
  /** Indent width in characters (default: 2) */
  indentWidth?: number;
  openapi?: JsonViewerOpenapi;
  searchText?: string;
  /** Overrides `defaultInspectDepth`. */
  expandAll?: boolean;
  /** The current search match (one of `matchRowPaths`); nodes along it expand and its row scrolls into view */
  searchMatchPath?: JsonPath | null;
  /** Default: true */
  showKeyQuotes?: boolean;
}
