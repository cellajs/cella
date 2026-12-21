// review:unreviewed

declare const kind: unique symbol;

/** Brands an id by actor kind: TypeScript rejects mixing kinds across columns while accepting plain strings. */
export type UserId = string & { readonly [kind]?: 'user' };
export type ServiceAccountId = string & { readonly [kind]?: 'service' };
export type ActorId = UserId | ServiceAccountId;
