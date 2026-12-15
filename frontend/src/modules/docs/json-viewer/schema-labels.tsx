// review:unreviewed

import type { ComponentProps } from 'react';
import { useJsonViewerContext } from '~/modules/docs/json-viewer/context';
import { cn } from '~/utils/cn';

/** A schema type word, as `code-theme.ts` colors a type. */
export function SchemaType({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('text-code-type italic', className)} {...props} />;
}

export function SchemaBadge({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('rounded px-1 py-0.5 text-xs', className)} {...props} />;
}

export interface SchemaConstraints {
  maxLength?: number;
  minLength?: number;
  maximum?: number;
  minimum?: number;
}

export interface SchemaLabelsProps {
  typeValue: string | string[] | null;
  /** The full `$ref`, such as '#/components/schemas/User'. */
  refValue: string | null;
  contentTypeValue?: string | null;
  hasAnyOf?: boolean;
  hasOneOf?: boolean;
  constraints?: SchemaConstraints | null;
}

export function SchemaLabels({ typeValue, refValue, contentTypeValue, hasAnyOf, hasOneOf, constraints }: SchemaLabelsProps) {
  const { renderRef } = useJsonViewerContext();
  if (!typeValue && !refValue && !contentTypeValue && !hasAnyOf && !hasOneOf && !constraints) return null;

  const typeValues = typeValue ? (Array.isArray(typeValue) ? typeValue : [typeValue]) : [];

  const compositionLabel = hasAnyOf ? 'anyOf' : hasOneOf ? 'oneOf' : null;

  return (
    <>
      {typeValues.length > 0 && (
        // One unit: a union wraps whole.
        <span>
          {typeValues.map((type, index) => (
            <span key={type}>
              <SchemaType className="ml-0.5 px-1 py-0.5 text-xs">{type}</SchemaType>
              {index < typeValues.length - 1 && <span className="text-muted-foreground mx-1">|</span>}
            </span>
          ))}
        </span>
      )}
      {compositionLabel && <SchemaBadge className="bg-muted text-code-type ml-0.5">{compositionLabel}</SchemaBadge>}
      {refValue && (
        <SchemaBadge className="bg-primary/10 text-primary ml-0.5">{renderRef ? renderRef(refValue) : refValue.split('/').pop()}</SchemaBadge>
      )}
      {contentTypeValue && <span className="text-muted-foreground ml-1 text-xs italic">{contentTypeValue}</span>}
      {constraints && (
        <span className="text-muted-foreground ml-1.5 text-xs">
          {[
            constraints.minLength != null && `min:${constraints.minLength}`,
            constraints.maxLength != null && `max:${constraints.maxLength}`,
            constraints.minimum != null && `≥${constraints.minimum}`,
            constraints.maximum != null && `≤${constraints.maximum}`,
          ]
            .filter(Boolean)
            .join(' ')}
        </span>
      )}
    </>
  );
}
