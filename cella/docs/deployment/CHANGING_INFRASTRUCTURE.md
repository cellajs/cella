<!-- review:unreviewed -->
# Changing infrastructure

How privileged [Pulumi](https://www.pulumi.com/docs/iac/concepts/) infrastructure changes are reviewed, applied, and checked on pull requests.

### TL;DR

Privileged infrastructure changes only via `pnpm cella infra apply` on your operator key after plan review. Each apply also publishes the deploy engine image; deploys only create and delete machines. Pull requests report whether merging requires an IAM update or an apply.

## Privileged changes

Pulumi manages all **privileged** resources on your operator key: database, VPC, private network, reserved IPs, security groups, load balancer and pools, buckets and policies, secret containers, DNS, main job, schedule, and deploy engine image.

Run `pnpm cella infra apply`:

1. Builds the engine image from tracked git files and pushes it with your operator key (unused until `pulumi up` updates the main job).
2. Displays the plan (drift and new engine image) and confirms once; declining applies nothing.
3. Applies without touching running machines (re-prompting if another apply ran concurrently).
4. Writes `applied.json`, verifies declared DB privileges (failing on error or mismatch), and restarts matching `blocked` or `apply needed` targets.

Use `pnpm cella infra preview` for a non-interactive plan and `pnpm cella infra --debug-provider` to log engine/provider output to `cella/infra/.debug/`. On IAM drift, `apply` aborts and directs you to run `iam`.

**Database protection.** The database instance and logical database are protected against replacement or deletion to avoid destroying data before a successor exists. Any plan attempting either fails and names the resource; run `pulumi state unprotect <urn>` first to replace intentionally. Teardown lifts protection automatically.

## What needs an apply

Each deploy compares the target release against the applied description from the last apply:

- Merged [description.yml](../../infra/description.yml) and `description.app.yml`
- Engine `appConfig` fields (slugs, domain, origins, storage, buckets, CDN URLs, service `enabled` and public URLs, `singleVM`, backup retention)
- Proxy headers (CSP builder or any config field it reads)
- Derived secret functions and their dependencies
- Boot plan contract version, plus Node/pnpm versions and repository URL in root `package.json`

Three rules decide whether a release needs an apply:

- **Same description:** Deploys without an apply.
- **Changed description:** Ends **apply needed** (listing changed fields like `services.search added`) until you apply from a matching checkout.
- **Engine code only:** Engine-only `@cellajs/cli` bumps need no apply; the release deploys on the existing engine and uses the new engine from the next apply onward.

Before building, `apply` compares your checkout against any waiting release and lists differing fields. A checkout ahead of the waiting release proceeds to serve the next release; any other mismatch prompts first ([Apply needed](./RUNBOOKS.md#apply-needed)).

A deploy stops with `"an apply makes it"` if a required resource is missing; non-deploy changes (such as bucket policies) wait for the next apply, and engine changes requiring an apply note this in their alignment. `db-open` and `db-seed` run a Pulumi update preserving the main job image, aborting if no apply has published an image yet to avoid deleting the main job.

## Pull request check

Every PR's `lint` check includes a keyless step reporting whether merging needs an IAM update (declared IAM application or policy changes) or an apply (Pulumi resource or description changes); render failures block merging.

Once ready for review, a release PR runs `release-applied`, failing while its description differs from the last apply of any environment tracking `releases`. Because GitHub holds no key to read `applied.json`, each apply sets `INFRA_APPLIED_DESCRIPTION_<MODE>` via local `gh` (or prints the manual command).

## IAM applications

Each environment declares IAM applications for its deploy key, uploads key (`s3Access`), and each app bucket access entry (`buckets`) ([API keys](./KEYS.md#api-keys), [The description](../../infra/README.md#the-description)). Machines and builders use signed URLs instead. Toggling `enabled` or `singleVM`, or changing secret consumers, needs no IAM change.

Only an Owner API key writes IAM; deploys never read it. Run `pnpm cella infra iam` after policy upgrades (including the deploy key policy). It diffs via the observer key and prompts for an Owner key only when changes are needed:

- Creates declared uploads and bucket apps and API keys
- Deletes undeclared policies and keys on declared apps
- Creates the app-wide Transloadit app when a Transloadit auth key is stored; upload buckets admit it on the next apply ([Transloadit key](./KEYS.md#transloadit-key))

Run `iam` for any new bucket access before the `apply` that creates its bucket; `apply` aborts while live IAM differs from declared state.
