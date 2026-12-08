/** Operation ids, each with the reason its gate lets the route through. */
type ExceptedRoutes = Readonly<Record<string, string>>;

/**
 * The app's routes that a template gate lets through (pinned; apps list theirs). The template's own exceptions stay
 * beside each gate, and the gate's test refuses an entry that names no route it would refuse. A leaf: it imports nothing.
 */
export const appGateExceptions: Readonly<Record<'routesWithoutLimiter' | 'routesWithoutPreconditions' | 'routesWithForeignIds', ExceptedRoutes>> = {
  /** Routes that take a request without a limiter, each with what bounds the work one request causes. */
  routesWithoutLimiter: {},
  /** Routes whose path ends in a channel or product id that answer no entity: they take no `ETag` or `If-Match`. */
  routesWithoutPreconditions: {},
  /** Routes the read sweep lets answer an id its caller may not read, each with why that answer reads no row. */
  routesWithForeignIds: {},
};
