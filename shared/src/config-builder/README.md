# shared/src/config-builder

## Entity hierarchy

Each product entity declares one `parent` channel, which becomes a non-null `<channel>Id` column (see `channelRelationColumns`). `parent` is required: without it there is no channel to derive access from. A row's home is the channel it lives in ([below](#row-to-channel-attribution)); what a grant reaches from there: [Permissions](../../../cella/docs/PERMISSIONS.md#the-policy-consulted).

`nullableAncestors` declares ancestors whose id columns are nullable: rows may attach above the declared parent (variable-depth rows, e.g. a course-stream item with `projectId = null`). The chain root stays non-null, and a row always belongs to the root channel.

Public readability is a permission concern, declared per subject with `publicRead()` in `shared/config/permissions-config.ts`, not in the hierarchy.

**App contract**: every tenant-scoped table has `tenant_id`. Tables with an organization parent also have `organization_id` with a composite FK to `organizations(tenant_id, id)`. Covered by `backend/tests/integration/schema-verification.test.ts`.

## Row-to-channel attribution

Which channel is a row's home: walk the strict ancestor chain most-specific-first and take the first
non-null ancestor id. With nullable ancestors the deepest non-null ancestor is the effective home;
without them it is the declared parent. `EntityHierarchy` holds the rule as instance methods
(`hierarchy.resolveDeepestAncestorId`, `hierarchy.computeProductPath`, ...).

Every site that answers "which channel is this row's home" shares this rule: CDC counter deltas and home-summary placement (`e:c:h:`, `e:li:h:`/`e:lu:h:`), wire-notification `channelId`, seen-by grouping, and counter recalculation. The org SEQUENCE does not key on it; seq values are org-scoped. The id-path ends in that ancestor (asserted by tests). Channel tables store it as a generated column; product rows compute it where needed. Covered by `shared/src/config-builder/tests/`.

## Brand keys

`theme.colors`, `theme.email` and `asciiArt` come from the app's `brand/` folder, never from its config. `pnpm cella brand` writes them to `shared/config/brand.gen.ts`, and the builder adds them to `appConfig` in every mode. A reader takes them from `appConfig` as from any other key. A config that still sets one fails its typecheck.
