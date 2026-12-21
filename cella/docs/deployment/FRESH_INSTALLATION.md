<!-- review:unreviewed -->
# Fresh installation

Install a Cella app's first environment on [Scaleway](https://www.scaleway.com/en/docs/) with `pnpm cella infra`. See [Deployment](../DEPLOYMENT.md) for architecture and CLI commands.

### TL;DR

You need a domain, Pulumi CLI, Docker, an expiring Owner API key, and (for private repos) a read-only GitHub token. `pnpm cella infra` creates IAM apps and an operator key, provisions state storage and base infrastructure, commits the stack file, and hands off to your first deploy.

## How the CLI runs

Without `Pulumi.<mode>.yaml`, `pnpm cella infra` runs the install wizard (interrupted runs continue via **resume**). Installs default to `production`; staging is optional and billed separately (`pnpm cella infra --mode staging`). `--defaults` accepts defaults and reads the admin email from `INFRA_ADMIN_EMAIL` (missing it aborts).

## 1. Prerequisites

1. Register your domain at https://console.scaleway.com/domains/external and set `appConfig.domain`.
2. Install Pulumi CLI matching at least `@pulumi/pulumi` in `cella/package.json`:

   ```bash
   brew install pulumi/tap/pulumi
   ```

3. Install Docker with `buildx` for `linux/amd64` (built into Docker Desktop/OrbStack; non-x86 Linux needs QEMU `binfmt`) to build engine images on `apply`.
4. Optionally create a Scaleway project per environment (otherwise the wizard creates or selects one and writes `cella/infra/Pulumi.<mode>.yaml`).
5. Set root `package.json`'s `repository` to your repo's HTTPS URL (empty in new `create-cella` apps).
6. Sign in to GitHub CLI (`gh`) with repository-variable write access (`apply` records its description hash for release PR checks).

## 2. Owner API key

IAM creation needs an expiring Owner API key pasted once; keys without expiry or exceeding 24 hours are rejected ([API keys](./MANAGING_DEPLOYMENT.md#api-keys)).

1. As organization Owner, create a [user API key](https://console.scaleway.com/iam/users) expiring in hours (User menu → API keys → Generate).
2. Or create an Application in [IAM → Applications](https://console.scaleway.com/iam/applications) with **ProjectManager + IAMManager** on the organization and an expiring API key.

## 3. Run the install

```bash
pnpm cella infra
```

**Owner phase** (pasted Owner API key):

1. Selects or creates the Scaleway project.
2. Creates deploy and uploads IAM apps, policies, and keys, and grants operator access.
3. Mints a one-day `<app>-operator` key in memory, saves a read-only `<app>-observer` key to `~/.config/<app>/observer.env`, and offers to revoke the Owner API key.

**Operator phase** (in-memory operator key, or prompts if minting failed; see [Operator key](./MANAGING_DEPLOYMENT.md#operator-key)):

1. Prompts for the required admin email (Brevo API key is optional here; set later via `pnpm cella infra env`).
2. Provisions Pulumi state storage and initializes the stack.
3. Offers the first `apply` for database, VPC, load balancer (DNS + TLS), and registry (no app machines yet).

Additional environments repeat both phases. Reinstalling a torn-down environment reuses the project ID in `cella/infra/.env.<mode>` ([Teardown](./RUNBOOKS.md#teardown)).

## 4. First deploy

1. **Connect:** Commit `cella/infra/Pulumi.<mode>.yaml` to your default branch (via PR if protected). For staging, also commit `staging branch:<default-branch>` in `cella/infra/environments` for scheduled deploys.
2. **Private repositories:** Provide a read-only GitHub token (**Contents: read**) before any deploy ([Repository read key](./MANAGING_DEPLOYMENT.md#repository-read-key)); without it, runs cannot read `cella/infra/environments` or tags. Rotate via `pnpm cella infra repository-key`.
3. **Required secrets:** Set any missing required values reported by the wizard via `pnpm cella infra env`.
4. **First release or deploy:** New production repos need a first release ([Releases](../RELEASES.md#setup)) for the next scheduled run. Existing production releases and staging are offered `deploy-now` (or run `pnpm cella infra deploy-now` and inspect via `pnpm cella infra logs`).

Revoke the Owner API key at [IAM → API Keys](https://console.scaleway.com/iam/api-keys) if active, and delete any temporary Application. Future sessions use a one-day operator key ([Operator key](./MANAGING_DEPLOYMENT.md#operator-key)).

## 5. First system admin

Install stores your admin email in `admin-email`, and every backend boot provisions that admin while `users` is empty. Setting it in `pnpm cella infra env` also restarts a blocked deploy.

1. Open the app and request a magic link for the admin email.
2. Sign in. If magic links do not arrive, store your Brevo (or custom email provider) API key via `pnpm cella infra env`, or import multiple values via `pnpm cella infra env-import`.
