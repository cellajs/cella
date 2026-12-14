// review:unreviewed

// The generated SDK client names the DOM's `BodyInit`: in the backend it is the body Node's fetch takes, undici's `BodyInit`.
type BodyInit = NonNullable<RequestInit['body']>;
