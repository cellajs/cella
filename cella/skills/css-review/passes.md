<!-- review:reviewed by:flipvanhaaren (2026-12-12, a420e16a) -->
# The passes

Each pass is one agent over the scope, in this order. It starts from the tool output, reads only flagged files and the components around them, and proves every lead before reporting it. Report, for each finding: `file:line`, the fix, the proof, confidence, whether it breaks an app. Keep rejected leads with their reason, since they become this file's lists of what looks wrong and is fine.

[AGENTS.md](../../AGENTS.md) holds the conventions; the [consistency sweep's Tailwind rules](../consistency-sweep/brief.md#conventions) say how `cn` is written. A primitive in `modules/ui/` carries ports and reasons: read its comments and allow that an app may use a declared group before calling one dead. The vendored `common/data-grid/` keeps its own API.

## 1. State and `cn`

From `state-check.mjs`, then a census of class expressions by argument shape.

**A variant nothing can satisfy.** Check who writes the attribute, since the forms differ: Base UI writes `data-x=""`, a React boolean writes `"true"` or `"false"`, a date picker may write `"true"`. So `data-[x=true]` misses a Base UI presence attribute, and a bare `data-x:` always matches a boolean JSX attribute. A named `group/x` is not read by an unnamed `group-*`, or the reverse. `peer-disabled:` never matches a Base UI root that renders a span.

**One mechanism per state.** A state exposed as an attribute is styled through its variant. Moving a class from `cn(cond && 'x')` to a variant is more than a respelling, so check both of these before converting:

- It leaves `cn`'s merge. `cn('data-vertical:w-2.5', 'w-3')` keeps both, and the caller's `w-3` loses while the attribute is present.
- It moves in the cascade. A plain class picked by JS loses to `hover:` and `group-hover:`; a `data-[x]:` class beats them; a `:where` custom variant such as `data-vertical:` still loses to them.

**A parent and its only child**, or all its children alike, state the condition once on the parent with `*:`, as `help-toggle.tsx` does. One of several children keeps its own condition. The child's classes then stop merging with it in `cn`: a plain class on the child loses to the parent's `*:` class, and one under a variant beats it.

**A root attribute** pays from three sites in one component that test one flag for classes alone: the root writes `data-x` beside a named group, and each site reads `group-data-x/name:`, as the notifications sheet's `data-read` does. A flag that also drives a render, a prop or an inline style stays JS (`pull-to-refresh.tsx`), and so does a flag tested at one or two sites.

**A breakpoint hook becomes a responsive variant** only when every use in the component converts and the hidden branch is cheap to keep mounted, with no lazy chunk, canvas, floating layer, query or store write in it. `useBreakpointBelow(k, false)` is a deliberate freeze and stays.

**A class that looks unneeded.** Run the real `cn` from `frontend/src/utils/cn.ts` on the actual caller classes before removing one, including `sm:` siblings: `cn` may be resolving a conflict. Merge cost is no reason to remove a `cn`.

**A utility as a selector** (`group-[.text-lg]/x:`) couples a look to a class a caller happens to pass. Use a named attribute.

**When `cn.ts`, the theme or a plugin changes**, compare what `cn` merges with what the compiled CSS sets: a base it does not group, such as `max-h-none`, keeps both classes and renders right only by sort order.

Looks wrong, is fine:

- `isSelected` in a select item when a comment says the library's indicator can go stale.
- A `className` placed first because those classes must beat the caller.
- `transition-spacing` when the theme defines the name.
- A conflict report for `x && a, !x && b`: the branches exclude each other.
- `data-x:` beside a prop that is never `false`.

## 2. Classes and drift

From `canon-check.mjs`. Apply the proven rewrites where they read better. Read each held one:

- `text-x/y` sets no `--tw-leading`, so a later size at another variant falls back to its own default.
- `[&>*]:x` to `*:x` keeps specificity and moves the sort order: `*:x` emits after plain utilities and before every variant, `[&>*]:x` after all of them. A child's plain class loses to both, and its `sm:` or `data-*:` class starts to win. `[.x_&]` to `in-[.x]` drops specificity. Both are cascade changes.
- A collapse into a declared utility can be a coincidence of values: `group-label` heads content, a tab trigger with the same tokens does not. Each new `@utility` becomes such a target.
- `border-(--color-border)` to `border-border` is wrong on an element that sets that variable inline, as chart indicators do.
- Motion drift: a `motion` component with a number in its `transition`, a `cubic-bezier(` outside `styling/tailwind.css`, a `setTimeout` whose delay restates a `duration-*`, an enter written as a keyframe (`animate-[`) where a transition on the state attribute does, a start or end transform without `motion-safe:`.

Never pass `rem` to the canonicalizer: the root font size differs on phones, so `w-[200px]` is not `w-50`.

**Drift** is found by role, not by frequency: project class strings onto families (popup surface, focus ring, link underline, hover reveal) and read the near-copies. Whole-string clustering and raw frequency find only layout. A comment at the site often states why a copy differs.

**A new class** needs all of these, or it stays a literal, a component or a variant:

1. No shorthand, existing class, component or primitive variant covers it.
2. Coupled: most tokens are not layout, and removing one causes a visual bug.
3. More than one file uses it with the same variant stack. A site that needs another selector or group name does not count, because a class takes no parameter.
4. No base or caller class on the element sets a property it sets. A custom utility with several declarations sorts before every single-property utility and every variant, and tailwind-merge does not know its properties: a primitive's base class it would override wins, where `cn` drops that class for a `tw` constant. A utility that `utils/cn.ts` registers passes anyway: a class group of its own whose `conflictingClassGroups` entry names the groups it sets lets `cn` drop that base class, as for `glass`.

`popup-motion` passes (six popup primitives, a README rule, nothing on the popups sets its properties). A utility doing what plain tokens cannot (a media query inside a state, a pseudo-element) is judged on that capability, with at least 2 sites or a documented app contract. A family member of a passing class passes with it.

| Situation | Use |
| --- | --- |
| A shorthand exists | The shorthand |
| Layout, 3 tokens or fewer, or two or three repeats in one file | A literal |
| One file, copies that must change together | A local `tw` constant |
| Varies by prop on one component | `cva` |
| Callers override a primitive the same way | A variant, size or default of the primitive |
| Always the same element and behavior | A small component |
| The risk is one token missing its partner | A pair rule in `pnpm cella style` |
| Passes the bar, or needs a capability | An `@utility` |
| A primitive's own classes that a sibling primitive or a consumer contract shares | An exported constant (`buttonVariants`) |

Repeated overrides of one primitive are a lead for this pass: count the classes callers pass to each `ui/` component by variant and size, and read the ones that recur.

## 3. Performance

Run `flip-scan.mjs` over pages with the most elements, then follow [measuring.md](./measuring.md). Look at state changes high in the tree before any row class.

What costs:

- **An inherited custom property written per frame on a high ancestor** restyles its whole subtree. Grep `setProperty('--` in pointer and animation paths. It belongs on the element that reads it.
- **Flipping a class or attribute named in a `group-[.x]`, `group-data-*` or `group-not-*` rule** restyles the flipped element's whole subtree, on any element, also on pages that never render the consumer. An `in-[...]` form scoped by class fixes it only when every rule sharing that key changes. `group-hover` is targeted already.
- **A custom variant of the form `:is(.a *, .b *)`** has the same cost. Write `:is(.a, .b) &`. Never `:where(.a, .b) &`, which drops specificity.
- **`space-*` and `divide-*`** compile to `:where(.x > :not(:last-child))`, which Chrome tries on every element. Each value used anywhere, stories included, ships such a rule.
- **More than about 100 rows in the DOM** of a list that is not virtualized, a threshold from a fixture and not from a real page.

Rules to keep: do not add a transition to a row or cell whose property changes on hover or scroll, and do not put `content-visibility` on subgrid rows, which breaks the column positions.

Measured with no gain in the template, so no finding without new evidence: `transition-all` where only colors change, `*:` and `[&_svg]:` on rows, `:has()`, `dark:`, `@property`, typography rules on pages without prose, `tabular-nums`, stylesheet size, `overflow-clip`, hover shadows on the main thread.

Do not swap `group-*` for `in-*` by rule. `in-hover:` matches any hovered ancestor, body included, and `in-data-[expanded=true]:` also matches a farther ancestor with that attribute.

An action's frequency is a judgment too: a theme switch is costly and rare.

## 4. Sibling comparison

A different lens from the census. Go through families of siblings (tiles, sheets, form fields, empty states, list rows, headers, triggers) and compare how they do the same thing: open, invalid, hover, press, current, busy, focus. Each finding is an absence or a difference, such as a field with no invalid edge among fields that have one, or a dropdown trigger that restates by hand what `aria-expanded` would give it.

Check perceivable state on the way: a state shown only in a class, with no ARIA attribute, and a control `touch-probe.mjs` lists. These go to the [a11y-review](../a11y-review/SKILL.md) ledger, since an agent's call on a WCAG criterion stays provisional until a person confirms it.

Skip a family the last iteration covered and found nothing in. A regex-shaped find here is a rule waiting to be written, so count it as such and move on.

## 5. Refutation

Try to break each claim against the source, compiled CSS, real `cn` runs or a browser. Report each as confirmed, partial with the correct version, or refuted with the proof. Run every stated example. For a general rule, look for one case in the repo where it is wrong or has no effect, and rewrite it in terms of what triggers it. A rule that survives only with exceptions keeps them in its text.
