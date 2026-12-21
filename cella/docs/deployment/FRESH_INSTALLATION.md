<!-- review:unreviewed -->
# Fresh installation

This page walks through installing a Cella app's first environment on [Scaleway](https://www.scaleway.com/en/docs/) with the [Infra CLI](../../infra/README.md).

### TL;DR

A fresh install requires a domain, the Pulumi CLI, Docker, and an expiring Owner API key (plus a read-only GitHub token for private repositories). The wizard follows a launch checklist: it creates IAM applications and a one-day operator key, provisions state storage and base infrastructure, asks you to commit the stack file, and hands off to your first deploy or release.

## How the CLI runs

Without a local `Pulumi.<mode>.yaml`, `pnpm cella infra` starts the install wizard (on an installed stack, it opens the home screen).

The wizard tracks progress through the **launch checklist**: Tools, Repository, Domain, Sign in, Create, Connect, Read key, First release, and First admin. You can quit at any step; the next `pnpm cella infra` recommends **resume** to continue.

Installs default to `production`. Staging is optional and billed separately (`pnpm cella infra --mode staging`). Pass `--defaults` to accept all optional defaults; the first system admin email then comes from `INFRA_ADMIN_EMAIL` (missing it aborts the install).

## 1. Prerequisites

The launch checklist checks these prerequisites before creating any resources:

1. External domain registered at https://console.scaleway.com/domains/external and set as `appConfig.domain`.
2. Pulumi CLI matching at least `@pulumi/pulumi` in `cella/package.json`:

   ```bash
   brew install pulumi/tap/pulumi
   ```

3. Docker with `buildx` for `linux/amd64` images (built into Docker Desktop and OrbStack; non-x86 Linux hosts need QEMU `binfmt`). Every `apply` builds the deploy engine image.
4. Optional Scaleway project per environment (otherwise the wizard selects or creates one and writes its ID to `cella/infra/Pulumi.<mode>.yaml`).
5. Root `package.json`'s `repository` set to your repo's HTTPS URL (empty in new `create-cella` apps) so deploys can fetch commits.
6. GitHub CLI (`gh`), signed in with write access to repository variables (each `apply` records its description hash for release PR checks).

## 2. Owner API key

The **Owner moment** creates IAM applications and keys using an Owner API key pasted once at the prompt. The CLI rejects keys without an expiry or with more than 24 hours left ([API keys](./KEYS.md#api-keys)).

1. As an organization Owner, generate an [API key for your user](https://console.scaleway.com/iam/users) expiring in hours (User menu → API keys → Generate).
2. Or create an Application in [IAM → Applications](https://console.scaleway.com/iam/applications) with **ProjectManager + IAMManager** on the organization and an expiring API key.

## 3. Run the install

```bash
pnpm cella infra
```

**Owner phase** (uses the pasted Owner API key):

1. Selects or creates the Scaleway project.
2. Creates deploy and uploads IAM applications, policies, and keys, and grants the app's operators access to this environment.
3. Creates a one-day `<app>-operator` key kept in memory for the next phase, and writes a read-only `<app>-observer` key to `~/.config/<app>/observer.env`.
4. Offers to revoke the pasted Owner API key immediately.

**Operator phase** (uses the in-memory operator key, or prompts for one if creation failed; see [Operator key](./KEYS.md#operator-key)):

1. Prompts for the required first system admin email (Brevo API key is optional here; set it later via `pnpm cella infra env`).
2. Provisions Pulumi state storage and initializes the stack.
3. Offers the first `apply` to create the managed database, VPC, load balancer (with DNS records and TLS certificates), and container registry. No application machines are created yet.

Additional environments repeat both phases. Reinstalling a torn-down environment reuses the project ID saved in `cella/infra/.env.<mode>` ([Teardown](./RUNBOOKS.md#teardown)).

## 4. First deploy

1. **Connect:** Commit `cella/infra/Pulumi.<mode>.yaml` to your default branch (via PR if protected). For staging, also commit the `staging branch:<default-branch>` line added to `cella/infra/environments` so scheduled runs deploy staging.
2. **Private repositories:** Provide a read-only GitHub token before any deploy ([Repository read key](./KEYS.md#repository-read-key)). Without it, runs cannot read `cella/infra/environments` or release tags. The wizard and `deploy-now` prompt for it; rotate before expiry with `pnpm cella infra repository-key`.
3. **Required secrets:** The wizard prompts for the admin email if unset and lists any other missing required runtime values that would block a deploy. Set them via `pnpm cella infra env`.
4. **First release or deploy:** New production repositories have no release tags yet. Publish your first release ([Releases](../RELEASES.md#setup)), and the next scheduled run deploys it. Production stacks with an existing release, and staging stacks, are offered `deploy-now`. If declined, run `pnpm cella infra deploy-now` later and inspect runs with `pnpm cella infra logs`.

Revoke the Owner API key at [IAM → API Keys](https://console.scaleway.com/iam/api-keys) if the Owner phase did not revoke it, and delete any temporary IAM Application. Future sessions use a one-day operator key generated in the console ([Operator key](./KEYS.md#operator-key)).

## 5. First system admin

The install stores your admin email in the required `admin-email` runtime secret. Every backend boot provisions that system admin automatically while the `users` table is empty. Setting it in `pnpm cella infra env` also restarts a blocked deploy.

1. Open the app and request a magic link for the admin email.
2. Sign in. If magic links do not arrive, store your Brevo (or custom email provider) API key via `pnpm cella infra env`, or import multiple values at once via `pnpm cella infra env-import`.
