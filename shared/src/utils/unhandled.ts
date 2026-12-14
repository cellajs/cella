// review:unreviewed

/** Ends a switch that handles every member of a union: a new member fails the type check here, and a value outside the union throws. */
export function unhandled(value: never): never {
  throw new Error(`Unhandled value: ${JSON.stringify(value)}`);
}
