// review:unreviewed

import { ChevronRightIcon, CopyIcon } from 'lucide-react';
import { type MouseEvent, type Ref, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRecord } from 'shared/utils/as-record';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { useJsonViewerContext } from '~/modules/docs/json-viewer/context';
import { SchemaBadge, SchemaLabels, SchemaType } from '~/modules/docs/json-viewer/schema-labels';
import { useNodeExpansion } from '~/modules/docs/json-viewer/use-node-expansion';
import { describeNode, isDescriptionKeyword, type JsonPath, matchRowPaths } from '~/modules/docs/json-viewer/utils';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const colon = <span className="text-muted-foreground mr-1">:</span>;

const jsonSchemaTypes = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null', 'any']);

/** Each color matches its part in `code-theme.ts`: a schema reads alike as JSON and as code. */
const partClass = {
  string: tw('text-foreground'),
  number: tw('text-code-number'),
  boolean: tw('text-code-boolean'),
  null: tw('text-muted-foreground'),
  key: tw('text-code-key'),
  bracket: tw('text-muted-foreground group-data-[openapi-mode=schema]/json-viewer:hidden'),
  index: tw('text-muted-foreground text-xs'),
  matchBadge: tw('bg-(--match-bg) text-(--match-fg)'),
};

const quote = <span className="group-data-[openapi-mode=schema]/json-viewer:hidden">"</span>;

/** A longer string shows this many characters until clicked. */
const collapseStringsAfter = 200;

// Adjacent spans leave no place to break: each label of the row wraps as one flex item.
const labelRowClass = tw('flex flex-wrap items-baseline');

interface JsonNodeProps {
  value: unknown;
  path: JsonPath;
  keyName: string | number | false;
  depth: number;
  /** Does not increment for flattened nodes. */
  visualDepth?: number;
}

export function JsonNode({ value, path, keyName, depth, visualDepth }: JsonNodeProps) {
  const { t } = useTranslation();
  const effectiveVisualDepth = visualDepth ?? depth;

  const context = useJsonViewerContext();
  const { defaultInspectDepth, enableClipboard, openapiMode, renderRef, renderDescription } = context;

  // Flattened nodes render always expanded and without a key.
  const isPropertiesNode = openapiMode === 'schema' && keyName === 'properties';
  const isCompositionNode = openapiMode === 'schema' && (keyName === 'anyOf' || keyName === 'oneOf');
  const isFlattenedNode = isPropertiesNode || isCompositionNode;
  const isRootInSchemaMode = openapiMode === 'schema' && depth === 0;
  // `items` nodes keep their header: the array's item structure stays visible.
  const hideExpandHeader = isFlattenedNode || isRootInSchemaMode;

  const { isExpanded, setIsExpanded, isCurrentMatch, rowRef, keyRef } = useNodeExpansion(path, hideExpandHeader || depth < defaultInspectDepth);

  const paddingLeft = effectiveVisualDepth * context.indentWidth * 8;
  const rowProps = { ref: rowRef, 'data-match-current': isCurrentMatch || undefined, style: { paddingLeft } };

  const keyProps = {
    keyName,
    showKeyQuotes: context.showKeyQuotes,
    isObjectValue: isRecord(value),
    hasSelfRequired: openapiMode === 'schema' && isRecord(value) && value.required === true,
    openapiMode,
    ref: keyRef,
  };

  // `renderRef` is set in schema mode only
  const isRefLink = openapiMode === 'spec' && keyName === '$ref' && typeof value === 'string' && value.startsWith('#/');
  const isExtendsRef = !!renderRef && keyName === 'extendsRef' && typeof value === 'string';
  if (isRefLink || isExtendsRef) {
    return (
      <div {...rowProps} className={labelRowClass}>
        <NodeKey {...keyProps} />
        {isRefLink ? <RefButton refPath={value} /> : renderRef?.(value)}
      </div>
    );
  }

  if (openapiMode === 'schema' && keyName !== false && isDescriptionKeyword(keyName, value)) {
    return (
      <div {...rowProps} className="max-w-measure text-foreground-soft py-0.5 font-sans">
        {renderDescription ? renderDescription(value) : value}
      </div>
    );
  }

  if (!isRecord(value) && !Array.isArray(value)) {
    return (
      <div {...rowProps} className="max-w-measure">
        <NodeKey {...keyProps} />
        <PrimitiveValue value={value} openapiMode={openapiMode} />
      </div>
    );
  }

  const { labels, entries, schemaPropertiesCount, isExpandable, isPrimitiveArray } = describeNode(
    value,
    openapiMode,
    isPropertiesNode,
    context.hideDescriptions,
  );
  const isArray = Array.isArray(value);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  if (entries.length === 0) {
    return (
      <div {...rowProps} className={labelRowClass}>
        <NodeKey {...keyProps} />
        <span className={partClass.bracket}>{openBracket}</span>
        <SchemaLabels {...labels} />
        <span className={partClass.bracket}>{closeBracket}</span>
      </div>
    );
  }

  if (isArray && isPrimitiveArray) {
    return (
      <div {...rowProps}>
        <NodeKey {...keyProps} />
        <span className={partClass.bracket}>[</span>
        {value.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rendering an inline primitive array; items have no stable id.
          <span key={index}>
            <PrimitiveText value={item} />
            {index < value.length - 1 && <span className="text-muted-foreground">, </span>}
          </span>
        ))}
        <span className={partClass.bracket}>]</span>
      </div>
    );
  }

  const hiddenMatchCount = isExpanded ? 0 : matchRowPaths(value, context.searchText).length;

  return (
    <div>
      {!hideExpandHeader && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the whole row toggles for the mouse; the chevron button inside is the keyboard path.
        <div
          {...rowProps}
          className={
            isExpandable
              ? cn(
                  labelRowClass,
                  // 24px lines, the least a row of toggles may measure
                  'group/node hover:bg-hover relative -mx-1 -my-px w-fit cursor-pointer gap-x-0.5 rounded py-px leading-6',
                  enableClipboard ? 'pe-6' : 'pr-1',
                )
              : labelRowClass
          }
          onClick={isExpandable ? () => setIsExpanded((prev) => !prev) : undefined}
        >
          {/* One unit: a long path key wraps beside its chevron, and the bracket stays after the key. */}
          <span className="flex min-w-0 items-baseline">
            {isExpandable && (
              // No handler: its click bubbles to the row, and Enter and Space toggle the node like a mouse click.
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={t(isExpanded ? 'c:collapse' : 'c:expand')}
                className="focus-effect -ms-1.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center self-start rounded opacity-60 focus-visible:opacity-100"
              >
                <ChevronRightIcon className={cn('size-3.5 transition-transform', isExpanded && 'rotate-90')} />
              </button>
            )}
            <span className="min-w-0">
              <NodeKey {...keyProps} />
              <span className={partClass.bracket}>{openBracket}</span>
            </span>
          </span>
          <SchemaLabels {...labels} />
          {!isExpanded && isExpandable && (
            <CollapsedPreview itemCount={schemaPropertiesCount} closeBracket={closeBracket} hiddenMatchCount={hiddenMatchCount} />
          )}
          {enableClipboard && isExpandable && <CopyNodeButton value={value} />}
        </div>
      )}
      {(isExpanded || hideExpandHeader || !isExpandable) && (
        <div>
          {entries.map(([key, child]) => (
            <JsonNode
              key={String(key)}
              value={child}
              path={[...path, key]}
              keyName={key}
              depth={depth + 1}
              visualDepth={hideExpandHeader ? effectiveVisualDepth : effectiveVisualDepth + 1}
            />
          ))}
          {!hideExpandHeader && (
            <div style={{ paddingLeft }}>
              <span className={partClass.bracket}>{closeBracket}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface NodeKeyProps {
  keyName: string | number | false;
  showKeyQuotes: boolean;
  isObjectValue: boolean;
  hasSelfRequired: boolean;
  openapiMode?: 'spec' | 'schema';
  ref?: Ref<HTMLSpanElement>;
}

function NodeKey({ keyName, showKeyQuotes, isObjectValue, hasSelfRequired, openapiMode, ref }: NodeKeyProps) {
  if (keyName === false) return null;

  if (typeof keyName === 'number') {
    return (
      <span>
        <span ref={ref} className={partClass.index}>
          {keyName}
        </span>
        {colon}
      </span>
    );
  }

  // Dictionary key from additionalProperties, written as [key].
  const isDictionaryKey = openapiMode === 'schema' && keyName.startsWith('[') && keyName.endsWith(']');
  const isMuted = isDictionaryKey || (openapiMode === 'schema' && !isObjectValue);

  return (
    // One unit: the colon never wraps away from its key.
    <span className="wrap-anywhere">
      <span ref={ref} className={cn(isMuted ? 'text-muted-foreground' : partClass.key, isDictionaryKey && 'italic')}>
        <HighlightText text={showKeyQuotes && !isDictionaryKey ? `"${keyName}"` : keyName} />
      </span>
      {hasSelfRequired && <SchemaBadge className="text-muted-foreground ml-1.5">required</SchemaBadge>}
      {colon}
    </span>
  );
}

/** Follows a local `$ref`, such as '#/components/schemas/User', to its node. */
function RefButton({ refPath }: { refPath: string }) {
  const { setTargetPath } = useJsonViewerContext();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setTargetPath(refPath.slice(2).split('/'));
      }}
      className="link-reveal text-primary cursor-pointer text-left text-sm wrap-anywhere"
    >
      "{refPath}"
    </button>
  );
}

function PrimitiveValue({ value, openapiMode }: { value: unknown; openapiMode?: 'spec' | 'schema' }) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);

  if (typeof value !== 'string') return <PrimitiveText value={value} />;
  if (openapiMode === 'schema' && jsonSchemaTypes.has(value)) return <SchemaType>{value}</SchemaType>;
  if (value.length <= collapseStringsAfter) return <PrimitiveText value={value} />;

  const toggle = () => setIsExpanded((prev) => !prev);
  return (
    // biome-ignore lint/a11y/useSemanticElements: text inside a real button cannot be selected to copy.
    <span
      className="focus-effect cursor-pointer rounded"
      role="button"
      tabIndex={0}
      aria-expanded={isExpanded}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggle();
      }}
      title={t(isExpanded ? 'c:collapse' : 'c:expand')}
    >
      <PrimitiveText value={value} maxLength={isExpanded ? undefined : collapseStringsAfter} />
    </span>
  );
}

interface PrimitiveTextProps {
  value: unknown;
  /** Cuts a longer string to this many characters and an ellipsis. */
  maxLength?: number;
}

function PrimitiveText({ value, maxLength }: PrimitiveTextProps) {
  if (typeof value === 'string') {
    const isCut = maxLength !== undefined && value.length > maxLength;
    return (
      <span className={partClass.string}>
        {quote}
        <HighlightText text={isCut ? value.slice(0, maxLength) : value} />
        {isCut && <span className="text-muted-foreground">…</span>}
        {quote}
      </span>
    );
  }
  if (value === null || value === undefined) return <span className={partClass.null}>{String(value)}</span>;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return (
      <span className={typeof value === 'number' ? partClass.number : partClass.boolean}>
        <HighlightText text={String(value)} />
      </span>
    );
  }
  return <span>{String(value)}</span>;
}

interface CollapsedPreviewProps {
  itemCount: number;
  closeBracket: string;
  hiddenMatchCount: number;
}

function CollapsedPreview({ itemCount, closeBracket, hiddenMatchCount }: CollapsedPreviewProps) {
  const { t } = useTranslation();
  return (
    <>
      <span className="text-muted-foreground mx-1.5 text-xs whitespace-nowrap italic">
        {t('c:resource_count', { count: itemCount, resource: t('c:item', { count: itemCount }) })}
      </span>
      <span className={partClass.bracket}>{closeBracket}</span>
      {hiddenMatchCount > 0 && (
        <span className={cn(partClass.matchBadge, 'ml-1.5 rounded px-1.5 py-0.5 text-sm font-medium')} title={t('c:matches_collapsed.text')}>
          {t('c:resource_count', { count: hiddenMatchCount, resource: t('c:match', { count: hiddenMatchCount }) })}
        </span>
      )}
    </>
  );
}

function CopyNodeButton({ value }: { value: unknown }) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard(2000);

  const handleCopy = (event: MouseEvent) => {
    event.stopPropagation();
    void copyToClipboard(JSON.stringify(value, null, 2), event.currentTarget);
  };

  return (
    // Absolute in the padding its row reserves: as a flex item it would wrap onto an empty line
    <button
      type="button"
      className="focus-effect hover:bg-hover absolute end-0.5 top-px inline-flex h-lh cursor-pointer items-center justify-center rounded px-0.5 opacity-0 transition-opacity group-hover/node:opacity-60 hover:opacity-100 focus-visible:opacity-100"
      onClick={handleCopy}
      aria-label={t('c:copy')}
      title={t('c:copy')}
    >
      <CopiedIcon copied={copied} icon={CopyIcon} />
    </button>
  );
}
