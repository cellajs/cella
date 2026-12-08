import type { MiddlewareHandler } from 'hono';
import type { Env } from '#/core/context';
import type { ExtensionType, ExtensionValueMetadata, GuardContext, SecurityRequirement, XMiddlewareHandler } from '#/core/openapi-extensions';
import type { RateLimitPolicy } from '#/middlewares/rate-limiter/types';
import type { ErrorCode } from '#/schemas/error-response-schemas';

type XMiddlewareOptions = {
  /** The JS function name for the middleware (used as identifier in OpenAPI spec) */
  functionName: string;
  /** The route's list that names it (e.g., 'x-guard', 'x-rate-limiter'); none for a middleware `createXRoute` derives from a declaration. */
  type?: ExtensionType;
  /** The label the docs show (e.g. 'Tenant membership'); `description` is the text behind it, in plain sentences. */
  name?: string;
  description?: string;
  /** The error statuses this middleware refuses a request with; every route that lists it documents them. */
  errors?: readonly ErrorCode[];
  /** Guards only: which OpenAPI security schemes the route accepts (`[]` for a public route). */
  security?: SecurityRequirement[];
  /** Guards only: the context this guard sets for the guards after it. */
  provides?: GuardContext[];
  /** The context this middleware reads; `createXRoute` refuses a route where no guard before it provides it. */
  requires?: GuardContext[];
  /** Guards only: the limiters this guard runs itself; every route that lists the guard documents them with their errors. */
  limiters?: XMiddlewareHandler[];
  /** Limiters only: the budget the docs show beside `description`. */
  policy?: RateLimitPolicy;
};

/** Global store for extension value metadata: per extension type, by middleware function name. */
const extensionValueMetadata = new Map<ExtensionType, Map<string, ExtensionValueMetadata>>();

/** What every marked middleware documented, for the spec's `x-extensions`. */
export const getExtensionValueMetadata = () => extensionValueMetadata;

/** Marks `middleware` for OpenAPI introspection: `.name`, `.__extensionType`, `.__description`, `.__errors` and the guard metadata. */
export const xMiddleware = <E extends Env = Env>(options: XMiddlewareOptions, middleware: MiddlewareHandler<E>): XMiddlewareHandler<E> => {
  const { functionName, type, name, description, errors, security, provides, requires, limiters, policy } = options;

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
