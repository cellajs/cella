import type { MiddlewareHandler } from 'hono';
import type { Env } from '#/core/context';
import type { ExtensionType, ExtensionValueMetadata, GuardContext, SecurityRequirement, XMiddlewareHandler } from '#/core/openapi-extensions';
import type { RateLimitPolicy } from '#/middlewares/rate-limiter/types';
import type { ErrorCode } from '#/schemas/error-response-schemas';

type XMiddlewareOptions = {
  /** The middleware's identifier in the OpenAPI spec. */
  functionName: string;
  /** The label the docs show; `description` holds the text behind it, in plain sentences. */
  name?: string;
  description?: string;
  /** The error statuses this middleware refuses a request with; every route that lists it documents them. */
  errors?: readonly ErrorCode[];
  /** The context this middleware reads; `createXRoute` refuses a route where no earlier guard provides it. */
  requires?: GuardContext[];
} & (
  | {
      type: 'x-guard';
      /** Which OpenAPI security schemes the route accepts (`[]` for a public route). */
      security?: SecurityRequirement[];
      /** The context this guard sets for the guards after it. */
      provides?: GuardContext[];
      /** Limiters the guard runs itself; each route listing the guard documents them and their errors. */
      limiters?: XMiddlewareHandler[];
    }
  | {
      type: 'x-rate-limiter';
      /** The budget the docs show beside `description`. */
      policy?: RateLimitPolicy;
    }
  | {
      /** The route list it goes in; absent for a middleware `createXRoute` derives from a declaration. */
      type?: Exclude<ExtensionType, 'x-guard' | 'x-rate-limiter'>;
    }
);

/** Per extension type, keyed by middleware function name. */
const extensionValueMetadata = new Map<ExtensionType, Map<string, ExtensionValueMetadata>>();

/** What every marked middleware documented, for the spec's `x-extensions`. */
export const getExtensionValueMetadata = () => extensionValueMetadata;

/** Marks `middleware` for OpenAPI introspection: sets its `.name` and the `__`-prefixed metadata. */
export const xMiddleware = <E extends Env = Env>(options: XMiddlewareOptions, middleware: MiddlewareHandler<E>): XMiddlewareHandler<E> => {
  const { functionName, type, name, description, errors, requires } = options;
  const { security, provides, limiters } = options.type === 'x-guard' ? options : {};
  const policy = options.type === 'x-rate-limiter' ? options.policy : undefined;

  if (description && type) {
    const values = extensionValueMetadata.get(type) ?? new Map<string, ExtensionValueMetadata>();
    values.set(functionName, { name, description, policy });
    extensionValueMetadata.set(type, values);
  }
  const extended = Object.assign(middleware, {
    __extensionType: type,
    __description: description,
    __errors: errors,
    __security: security,
    __provides: provides,
    __requires: requires,
    __limiters: limiters,
  });
  // name requires Object.defineProperty since function.name is read-only in JS.
  Object.defineProperty(extended, 'name', { value: functionName, writable: false });
  return extended;
};
