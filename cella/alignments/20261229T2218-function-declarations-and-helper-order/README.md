---
breaking: false
clientCacheBump: false
---
<!-- review:unreviewed -->

# Function declarations, with helpers below their first caller

Run `pnpm cella style --fix` on the app's own code: a top-level function with a body becomes a `function` declaration, and a private function moves below the first function that calls it. The style check of the CLI version that has `--fix` fails until then.

## What & why

Upstream rewrote every TypeScript file to one shape. A top-level function with a body is a `function` declaration, and a const arrow holds a single expression. A private function stands below its first caller, and tests and stories keep their helpers on top. A file opens with what it is for, and its parts follow in the order it calls them. Declarations are hoisted: no behavior changed.

## Blast radius

Every app. About a thousand template files arrive rewritten, and one the app edited can conflict. The app's own files keep working as they are, and the style check reports them. No schema, API or cache change.

## Run

After the merge, from the repo root. The first command needs a `@cellajs/cli` whose `pnpm cella style --help` lists `--fix`.

```sh
pnpm cella style --fix
pnpm biome check --write
```

## Manual steps

1. A conflict in a file the app edited: take upstream's side, then make the app's edits in it again. `git diff <last template commit> -- <file>` on the branch before the merge shows them.
2. A `consequence-tail` finding on a comment that moved: write its reason and its consequence as two sentences.
3. A type error on a function that always throws: give it the return type `never`.

## Verify

```sh
pnpm cella style
pnpm check
```
