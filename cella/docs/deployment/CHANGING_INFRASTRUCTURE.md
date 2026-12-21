<!-- review:unreviewed -->
# Changing infrastructure

This page explains how privileged [Pulumi](https://www.pulumi.com/docs/iac/concepts/) infrastructure changes are reviewed and applied, and how pull requests detect pending applies.

### TL;DR

Privileged infrastructure changes only when you run a Pulumi apply with your operator key after reviewing the plan. An apply also publishes the deploy engine image; deploys only create and delete machines. Pull requests report whether merging requires an IAM update or an apply.

## Privileged changes

**Privileged** resources change only through an apply on your operator key. Pulumi manages all of them:

- PostgreSQL database, VPC, and private network
- Two reserved IPs per machine role and their security groups
- Load balancer, backend pools, pool addresses, and health checks
- Object storage buckets and bucket policies
- Secret containers and versions
- DNS records
- Main job definition, schedule, and deploy engine image

Run `pnpm cella infra apply`:

1. Builds the deploy engine image from tracked git files and pushes it to the environment's registry with your operator key. No deploy uses it until `pulumi up` updates the main job.
2. Shows the plan, including external drift and the new engine image, then prompts once to confirm. Declining applies nothing.
3. Applies the plan on confirmation. Running machines stay untouched because Pulumi does not manage machines. If another apply ran concurrently, Pulumi displays the updated plan and prompts again.
4. Writes the published engine hash and app description to `applied.json` (failing if the write fails) and verifies declared database privileges (failing on mismatch). Finally, it restarts any target whose last run ended `blocked` or `apply needed` if its description matches this apply.

Use `pnpm cella infra --debug-provider` to save engine and provider logs in `cella/infra/.debug/`. Use `pnpm cella infra preview` to view the plan non-interactively without applying changes.

If live IAM applications differ from declared ones, `apply` aborts before making changes and instructs you to run `iam`.

**Database protection.** The database instance and logical database are protected against replacement or deletion because replacement destroys data before a successor exists. Any plan attempting either fails and identifies the resource. To replace one intentionally, run `pulumi state unprotect <urn>` before applying. Teardown lifts protection automatically.

## What needs an apply

Every deploy compares the target release against the app description published by the last apply:

- Merged [description.yml](../../infra/description.yml) and `description.app.yml`
- Engine fields of `appConfig`: slugs, domain, origins, storage region, host, buckets, CDN URLs, each service's `enabled` flag and public URL, `singleVM`, and backup retention days
- Proxy headers: changes to the CSP builder or any config field it reads
- Derived secret outputs for a fixed input: changes to a derived secret function or its dependencies
- Boot plan contract version
- Node version, pnpm version, and repository URL in root `package.json`

Three rules decide whether a release needs an apply:

- **Same description:** Deploys without an apply.
- **Changed description:** Ends **apply needed** until you apply from a checkout with the change. The run lists changed fields (such as `services.search added`).
- **Engine code only:** Updating `@cellajs/cli` with engine-only changes needs no apply. The release deploys on the existing applied engine; the updated engine runs from the next apply onward.

An apply publishing a changed description restarts its waiting release ([Apply needed](./RUNBOOKS.md#apply-needed)). Before building, `apply` compares your checkout's description with the waiting release's description and lists any differing fields. A checkout ahead of the waiting release proceeds to serve the next release; any other mismatch prompts first.

A deploy reads resources from the last apply and stops with `"an apply makes it"` if something required is missing. Changes a deploy does not need (such as a bucket policy) wait for the next apply. Engine changes requiring an apply document this in their alignment.

Database access commands and `db-seed` run a Pulumi update that keeps the main job image. They abort if no apply has published an image yet, preventing that update from deleting the main job.

## Pull request check

Every pull request's `lint` check includes a keyless step summarizing what merging requires:

- New, removed, or modified IAM applications or policies require an IAM update.
- Pulumi resource or app description changes require an apply.
- A branch that fails to render the description fails the check and blocks merging.

Once ready for review, a release PR runs `release-applied`. It fails while the release's description differs from the last apply of any environment tracking `releases`, preventing a merge that would end **apply needed**.

Each apply sets `INFRA_APPLIED_DESCRIPTION_<MODE>` to the applied description hash via your local `gh` CLI, because GitHub holds no key to read `applied.json`. Without `gh`, `apply` prints the command to set the variable manually.

## IAM applications

Each environment declares the IAM applications owning its API keys:

- The deploy key application
- The uploads application (when a service sets `s3Access` in [description.yml](../../infra/description.yml)), granting object access on the upload buckets
- One application per access entry of an app bucket (`buckets`), holding that access level's object permissions

Machines and builders have no IAM applications; they read and write through signed URLs generated by the deploy key. Toggling `enabled` or `singleVM`, or changing which services read a runtime secret, requires no IAM changes.

Only an Owner API key writes IAM applications, and deploys never read them. Initial install creates them. Run `pnpm cella infra iam` after upgrades that change declared policies (including the deploy key policy). It diffs IAM state using the observer key and prompts for an Owner API key only when changes are needed. With that key, it:

- Creates the uploads application, each bucket access application, and their API keys
- Deletes undeclared policies and undeclared API keys on declared applications (listed in the plan)
- Creates the app-wide Transloadit application for environments storing a Transloadit auth key and adds the environment's project to its policy; upload buckets admit it on the next apply ([Transloadit key](./KEYS.md#transloadit-key))

Run `iam` for any new bucket access before the `apply` that creates its bucket. An `apply` aborts while live IAM applications differ from declared ones.
