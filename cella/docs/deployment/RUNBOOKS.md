<!-- review:unreviewed -->
# Runbooks

Operational procedures for running [Scaleway](https://www.scaleway.com/en/docs/) deployments with the [Infra CLI](../../infra/README.md), from debugging failed deploys to tearing down a stack.

### TL;DR

All stack operations run through the Infra CLI or Scaleway console because machines accept no SSH logins. Database resets and restores cause hard outages and belong in pre-production or planned maintenance windows. Teardown deletes all running and billable compute resources while keeping buckets and data-encryption keys for re-installation. Clean slate deletes those too.

## Debug a failed deploy

**deploy-now**, `pnpm cella infra logs` (add `--mode staging` for staging), and the home screen's **Last deploy** line report which side caused a failure and which release still serves users. `logs` also shows the failed step and machine boot errors. Four failure categories:

- **Scaleway's side:** Scaleway API error, instance type out of stock, or a machine booted after its signed URLs expired. Your code never ran. **deploy-now** offers a retry, which usually succeeds. Raise exhausted quotas under Organization → Quotas.
- **The release's side:** Build failed, a new machine crashed at boot, or smoke tests failed. The summary specifies which report to inspect.
- **Your side:** Missing runtime value ([A blocked deploy](#a-blocked-deploy)) or infrastructure change ([Apply needed](#apply-needed)).
- **Not known:** Recorded error, or a new machine that never passed its health check (almost always a boot crash, not the load balancer).

If the old machine kept serving, the deploy deletes the failed replacement. A stop-first role (which stops its old machine first) retains its failed machine. Roles that switched before the failure continue serving the target; the next run switches only the remaining roles.

1. **Read boot diagnostics first.** Run `pnpm cella infra logs --sha <sha>` to print each machine's boot diagnostics, crashed container output, and the builder report. Missing diagnostics mean the agent never finished booting. Inspect the serial console at Scaleway console → Instances → `<machine>` → Console (unavailable once deleted). For a silent boot failure, increment the target's retry counter and watch the console while the deploy waits.
2. **Reproduce locally.** Build the image at the release's commit, or `docker load` its archive from `releases/<sha>/images/` in the boot-diag bucket, then `docker run` it with minimal valid env vars. Import failures such as `ERR_MODULE_NOT_FOUND` appear immediately.
3. **Check common causes:**
   - Missing package in `dependencies`: `pnpm boot:check` catches packages omitted from the image.
   - Multi-line secret values ([Runtime secret delivery](../DEPLOYMENT.md#runtime-secret-delivery)).
   - Image older than a database schema or secret change it expects.
   - Provider permission grant on `runtime_role` or `yjs_role` reported by the migrate companion: set that login's permission to `readonly` using the command in [Restore a backup](#restore-a-backup), then run the same target immediately. Until that deploy re-applies grants, the app reads but cannot write.
   - Missing database login: run **apply** (which creates the three logins), then re-run the target.
   - PostgreSQL instance below the version specified in `backend/src/db/server-version.ts`: every deploy fails until the instance is upgraded.
   - `node-postgres` validating the TLS hostname against the dialed IP address.
   - Error `"an apply makes it"`: run **apply**, then re-run the target.

## A blocked deploy

A run ends `blocked` before booting any machine when a required runtime value is missing. The active release stays up. **deploy-now**, **logs**, and **Last deploy** identify the missing value. Populate it based on its kind:

- **Operator value:** Run `pnpm cella infra env`. Missing values required by a waiting deploy appear first as `missing · required`. Setting the value restarts the target automatically.
- **Generated or database value:** Run `pnpm cella infra apply`.
- **Uploads key or bucket key:** Run `pnpm cella infra iam`.

Scheduled runs never restart a blocked target. Storing the value or running `apply` restarts it automatically when the target's description matches the last apply; otherwise it stays blocked and prints why. A target that was never built does not auto-restart after an apply from another commit; start it with **deploy-now**.

## Apply needed

A run ends **apply needed** when the target's app description differs from the deploy engine published by the last apply ([What needs an apply](./CHANGING_INFRASTRUCTURE.md#what-needs-an-apply)). The active release keeps serving. **logs** lists the differing fields (such as `services.search added`) or the two hashes for releases built without an embedded description.

1. Check out the target's commit (for production, its release tag) and run `pnpm cella infra apply --mode <env>`. Before building, `apply` compares your checkout against the waiting release. On mismatch, it lists the differing fields and prints `git switch --detach <tag>`. A checkout ahead of the waiting release proceeds (serving the next release while this one waits); any other mismatch prompts before continuing (default aborts). From the matching checkout, `apply` publishes the updated engine and restarts the waiting target.
2. `"did not start from the engine image an apply publishes"`: The run used a job definition older than the applied engine. Step 1 rewrites it.
3. `"reports no description"`: The target is older than the applied engine and cannot be deployed. Deploy a newer release or roll forward.
4. `"The image describes … the apply as …"` during build: Either your shell overrides a config value such as `APP_ORIGIN`, or the description depends on an untracked file. Unset the override or `git add` the file, then re-run `apply`.

## Roll back

A rollback deploys an earlier release on the standard forward path; no previous machine is kept running. `pnpm cella infra releases` lists the ten most recent releases with merge time, deploy outcome, and whether each currently serves.

1. Select an earlier release. With your operator key, the CLI reports whether its build archive is still cached and whether its description matches the applied engine. A mismatched release requires an apply from that release's checkout first ([Apply needed](#apply-needed)). A release older than the applied engine cannot be deployed; roll forward instead.
2. Confirm to deploy the release and follow progress as with **deploy-now**.

The environment stays on that release until:

- **Production:** The next release.
- **Staging:** A commit on its tracked branch.
- **Either, after 60 days:** Target run records expire and the next scheduled run deploys the target again.

To pin a release longer, add `<mode> <tag>` to `cella/infra/environments`.

Key or secret rotations preserve the rollback by redeploying the serving release (starting the target only when it has no prior run). To permanently revert a release, commit a git revert and publish a new release.

## A stale lease

The deploy lease limits an environment to one deploy or operator command at a time. A crashed run holds the lease until it expires after several minutes. Subsequent runs wait, and `pnpm cella infra status` reports the active lock.

1. Run `pnpm cella infra unlock`. It clears an expired lease immediately and prompts before clearing an active one. Check `pnpm cella infra logs` first to ensure no run is still active.
2. If a crashed deploy left a machine on the idle slot, do not delete it manually; the next deploy drains and deletes it before booting there.
3. **unlock** lists pending operations from an interrupted apply in Pulumi state. When all pending operations are creates, it offers to drop them (saving a rollback snapshot in `cella/infra/.state-backups/`). Check the Scaleway console for each resource first, because any completed create becomes untracked once dropped from state.
4. Interrupted updates or deletes stay in state. Run the `pulumi refresh` command printed by **unlock** using your operator key with `PULUMI_CONFIG_PASSPHRASE` set to an empty string.
5. If an apply fails while deleting a resource already deleted in Scaleway, remove its URN from state with `pnpm cella infra state-remove`.

## A page stuck on the apex

If a visitor opening the bare domain (apex) sees a broken old release while fresh browsers redirect to `www`, their browser holds a service worker from an earlier apex deployment serving cached responses offline. The server redirect cannot reach that browser until the visitor clears site data for the bare domain.

## GeoIP data

The sessions list and new sign-in emails show each sign-in's country and network, resolved via DB-IP Lite data under CC BY 4.0. Container images bundle no GeoIP data, and refreshing it requires no new release.

Every deploy that replaces machines refreshes stale GeoIP data. Running `pnpm cella infra deploy-now` on an already-serving target replaces no machines and does not refresh data. To refresh between releases, increment the target's [retry counter](../DEPLOYMENT.md#what-a-deploy-deploys).

Download or bucket failures omit only the country line and never block sign-ins. Set `GEOIP_SOURCE_URL=off` to disable refreshes, or set it to a prefix or bucket to override the source.

## The system room

The system room is an optional unencrypted Matrix room where a bot posts operator alerts (public form submissions, removed tenants). Any message the room fails to accept is sent by email to `company.email`.

1. Create a bot account on a homeserver and obtain an access token. On a self-hosted homeserver, issue one as admin. On public homeservers supporting password login (such as `matrix.org`), log in once via the login API and save `access_token` from the response:

   ```bash
   curl -X POST https://matrix-client.matrix.org/_matrix/client/v3/login -d '{"type":"m.login.password","identifier":{"type":"m.id.user","user":"<bot>"},"password":"<password>","initial_device_display_name":"system room"}'
   ```

   Tokens copied from Element settings can expire within minutes on public servers. This login token remains valid until the bot signs out.

2. Create a room with encryption disabled and invite the bot. Element Web and Desktop show the encryption toggle during room creation; it cannot be turned off later.
3. Set `matrix: { homeserverUrl, systemRoomId }` in the mode's config (copy the room ID from room settings under **Advanced**). Store the token as `MATRIX_ACCESS_TOKEN` in `.env` locally, or as the runtime secret `matrix-access-token` with `pnpm cella infra env`.
4. Start the app or deploy the updated config. The API joins the room and logs `System room connected as @bot:server`, or `System room not connected` with a reason code below. A token stored later reaches machines on the next deploy.

Fallback emails end with `"Sent by email: the system room could not be reached (<reason>)."` and the API logs `System room send failed` with the same reason. No resend is needed unless email also failed.

| Reason | Meaning | Action |
| --- | --- | --- |
| `timeout` | Homeserver did not respond in time. | None; the next message retries automatically. |
| `unreachable` | Homeserver did not respond. | Check `homeserverUrl` and homeserver status. |
| `M_UNKNOWN_TOKEN` | Homeserver rejected the token. | Store a new token (step 3) and restart or redeploy (step 4). |
| `M_FORBIDDEN` | Bot is not in the room and has no invite. | Re-invite the bot; the next message triggers a join. |
| `encrypted` | Room encryption is enabled. | Create an unencrypted room and update `systemRoomId`. Encryption cannot be disabled. |
| `M_LIMIT_EXCEEDED` | Homeserver rate-limited the bot past the send timeout. | None for a single event. If recurring, raise the bot's rate limit or self-host. |
| Other (`http_502`, `bad_response`, `error`) | Non-Matrix response or message build failure. | Inspect the accompanying log line. |

## Open the database

Expose the private database temporarily to your workstation using your operator key. The CLI applies an ACL defaulting to your current IPv4 address.

1. Open access and copy the printed maintenance connection string:

   ```bash
   pnpm cella infra db-open
   ```

2. Run your database task with that connection string.
3. **Close access when done.** Deploys do not close it. The menu offers close while open, and `pnpm cella infra status` warns until closed:

   ```bash
   pnpm cella infra db-close
   ```

If you run `pnpm cella infra apply` while the endpoint is open, it offers to close the database first (applying directly would drop the ACL while keeping the endpoint open). Declining aborts the apply.

## CDC is down

While CDC is stopped, its replication slot retains PostgreSQL WAL until the database volume fills. Dropping the slot loses activities and notifications for rows modified while CDC was down ([Resilience and multi-tab](../SYNC_ENGINE.md#resilience-and-multi-tab)). If CDC cannot be recovered, [open the database](#open-the-database) and drop the slot:

```sql
SELECT pg_drop_replication_slot('cdc_slot');
```

When CDC restarts, every client performs a full refetch once.

## Signing key rotation

The OAuth authorization server rotates access token and LTI launch signing keys automatically with no operator step or deploy. Three keys exist simultaneously: `next` (published before signing), `current` (actively signing), and `previous` (published to verify existing tokens).

Every 30 days, `next` becomes `current`, `current` retires to `previous`, and the older retired key is deleted. Retired keys stay published for 30 days, well beyond the one-hour access token lifetime. The OAuth service checks hourly whether rotation is due.

**Suspected leak.** No route or command rotates keys immediately. Because all three keys are stored together, delete all rows and reboot:

1. [Open the database](#open-the-database) and delete every signing key:

   ```sql
   DELETE FROM signing_keys;
   ```

2. Close the database (`pnpm cella infra db-close`).
3. Reboot the backend machine at [Scaleway console](https://console.scaleway.com/instance/servers) → `<machine>` → **Reboot**. Boot mints fresh `current` and `next` keys.

Without rebooting, the OAuth service keeps signing with the in-memory deleted key until its next hourly check. The API rejects tokens signed by a deleted key within five minutes (causing clients to request a new one). LTI tools caching published keys reject launches until they refresh JWKS.

## Provision admin by hand

A new backend machine provisions the admin automatically when the `users` table is empty. To fix an incorrect admin email, update it in **env** and accept the offered deploy.

On staging, `pnpm cella infra db-seed` opens the database, seeds demo data with the admin user, and closes it automatically. It never runs on production. Elsewhere, [open the database](#open-the-database), build the backend, and run the migrate companion with the printed connection string:

```bash
pnpm --filter backend build
ADMIN_EMAIL=you@example.com DATABASE_ADMIN_URL='<printed connection string>' SERVICE=migrate node backend/dist/main.js
```

## Support an organization

To work inside an organization, a system admin joins it from the tenants table. This system write assigns the organization's highest role (or promotes a lower existing role). Joining consumes a seat: tenants without a free seat (until quota is raised) or unserved tenants reject the join.

Once joined, the system admin operates as a normal member. Step-up rules, tenant sign-in methods, and quotas apply identically. Organization admins see the join in the member list and activity history, and all subsequent changes appear under the system admin's name. Nobody impersonates another user.

**Support workflow.** Read before writing: inspect the users table before joining, then the organization's members page after joining. To view a page as a specific role, invite an account with no system role at that role and remove it afterward. Make changes as yourself, tell the user what changed, then leave the organization. Never hand anyone a session.

Remaining joined after a case creates ongoing risks:

- A stolen system admin session can access the organization without step-up.
- If a customer deletes their account while support remains joined, their organization stays alive with support as its sole admin. The last-admin rule then blocks support from leaving; deleting the tenant is required to remove it.
- In a suspended tenant, the membership drops from the session and the admin can leave only after the tenant is restored.

Users recover from account-security issues (such as a lost MFA factor) through standard step-up and recovery flows. A system admin sign-out ends a user's sessions, as do account deletion or a global `cookieVersion` bump.

## Reset the database

**db-reset** rebuilds the logical database from migrations and provisions the admin user. **Pre-production only, or during a planned service stop (hard outage).**

Run `pnpm cella infra` → **more** → **db-reset** with your operator key. It creates a backup, deletes and recreates the logical database, and re-applies login privileges. If interrupted after deletion, re-run it to finish. Next, reboot the backend machine ([Scaleway console](https://console.scaleway.com/instance/servers) → `<machine>` → **Reboot**) to run migrations and provision the admin. Verify `curl https://<your-app>/api/health?depth=full` reports every component `healthy`.

- **No active-connection guard:** Scaleway deletes a database even while in use, including its replication slot.
- **Confirmation:** You must type `<database>@<instance>` to proceed.
- **Mandatory privileges:** After a delete or restore, the app reports `database_unreachable` until privileges are re-applied.
- **Failure output:** If a reset fails after deletion, the CLI prints the restore and privilege commands below.

## Restore a backup

**Run during a planned service stop (hard outage).** Writes made during a restore are lost.

After a restore, all sessions, API keys, and OAuth authorizations must be revoked because backups contain credentials revoked after the snapshot was taken. Users sign in again and integrations require new API keys.

**1. Save deleted account IDs.** Backups also include accounts deleted after the snapshot. Preserve user deletions by querying the live database's `actors` table before restoring:

```sql
SELECT a.id FROM actors a LEFT JOIN users u ON u.id = a.id WHERE a.kind = 'user' AND u.id IS NULL;
```

**2. Restore and set login permissions.** Restore the backup, then reset database login levels. Assign `readonly` (the minimum connectable level) to `runtime_role` and `yjs_role`, because Scaleway's `all` grants full table privileges plus schema and table creation rights:

```bash
scw rdb backup restore <backup-id> instance-id=<instance-id> database-name=<database> region=<region>
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=admin_role permission=all
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=runtime_role permission=readonly
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=yjs_role permission=readonly
```

Set any app-specific logins the same way according to `database.logins`.

**3. Re-apply table grants.** Run `pnpm migrate` immediately with `DATABASE_ADMIN_URL` set to the connection string from [open the database](#open-the-database). This restores table privileges for `runtime_role`, `yjs_role`, and app logins. Until `pnpm migrate` completes, the app can read but cannot write.

**4. Revoke sessions, keys, OAuth authorizations, and push subscriptions:**

```sql
UPDATE sessions SET revoked_at = now(), revocation_reason = 'admin_revoke' WHERE revoked_at IS NULL;
UPDATE api_keys SET revoked_at = now() WHERE revoked_at IS NULL;
DELETE FROM oidc_payloads;
UPDATE devices SET push_subscription = NULL WHERE push_subscription IS NOT NULL;
```

**5. Re-delete removed accounts** using the IDs saved in step 1:

```sql
DELETE FROM users WHERE id = ANY($1);
UPDATE actors SET last_seen_at = NULL, last_sign_in_at = NULL WHERE id = ANY($1);
```

## Teardown

Teardown deletes an environment's compute and networking resources while preserving data and keys that cannot be recreated. Run `pnpm cella infra` → **more** → **teardown**, confirm by typing `<slug>-<mode>`, and provide an Owner API key expiring within 24 hours.

**Pre-flight check.** Before modifying anything, teardown rejects any Owner API key whose user is not listed in the bucket policies. Add your user to `<app>-operators` and run an apply first.

**Final dump.** Before deleting the database, teardown exports a **final dump** from a Scaleway backup into `dumps/<mode>/<time>` in the boot-diag bucket. Both expire after `appConfig.retention`'s backup period; restore before then. Neither the uploads key nor the observer key can read `dumps/`. If the dump fails, machines are already deleted and teardown halts without destroying the database. Stop traffic first because writes after the dump are lost.

Deleted resources:

- All deploy and builder machines and their reserved IP addresses
- Load balancer, public IP, and DNS records
- Private network and security groups
- Database, main job, and container registry namespace
- All secret containers except the two data-protection keys
- Deploy and uploads IAM applications, policies, and API keys
- The `<slug>-<mode>` IAM group

Shared app resources (`<app>-operators`, `<app>-observer`, and `<app>-transloadit`) remain intact for other environments. Delete the Transloadit key in the console once no environment uses it, because it can still write to retained upload buckets.

Retained resources (with contents and bucket policies):

- Both upload buckets, app buckets, boot-diag bucket (including run records and rotations), and Pulumi state bucket
- `data-encryption-key` and `pii-hash-secret` (`DATA_HASH_SECRET`) in `/runtime/` (required to read encrypted and hashed fields in the final dump)

The live record is deleted with its machines, and a future install prompts for third-party keys. Keep the project ID in `cella/infra/.env.<mode>` and commit the deletion of `cella/infra/Pulumi.<mode>.yaml`. Re-installing (`pnpm cella infra --mode <mode>`) uses the same project and adopts retained resources before its first apply. If teardown stops midway, re-run **teardown** to finish.

## Restore the final dump

The final dump is a `pg_dump` archive exported from a Scaleway backup. Download it using an operator key or the console (Object Storage → `<slug>-boot-diag` → `dumps/`), then [open the database](#open-the-database) and restore as `admin_role`:

```bash
pg_restore --no-owner --no-privileges --dbname "<maintenance connection string>" <file>
```

Encrypted fields remain readable only if the new install kept `data-encryption-key` and `pii-hash-secret`. Re-delete accounts removed after the dump as shown in [Restore a backup](#restore-a-backup).

## Clean slate

To permanently remove everything retained after teardown, delete these in the console:

1. **Object Storage:** Empty and delete both upload buckets, app buckets, boot-diag bucket, and `<slug>-pulumi-state`. Bucket names remain reserved for several hours.
2. **Secret Manager:** Delete `data-encryption-key` and `pii-hash-secret` in `/runtime/` (permanently makes encrypted fields in any final dump unreadable).
3. **Config and project:** Remove `SCW_DEFAULT_PROJECT_ID` from `cella/infra/.env.<mode>` and delete the Scaleway project if unused.
4. **Owner API key:** Revoke the Owner API key pasted during teardown.

The next `pnpm cella infra --mode <mode>` creates the environment from scratch.
