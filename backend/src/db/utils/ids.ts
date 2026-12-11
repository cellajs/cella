// review status:unreviewed

declare const kind: unique symbol;

/** Brands an id by its kind: the type checker refuses one kind in another's column, but a plain string fits any. */
export type UserId = string & { readonly [kind]?: 'user' };
export type ServiceAccountId = string & { readonly [kind]?: 'service' };
export type ActorId = UserId | ServiceAccountId;
