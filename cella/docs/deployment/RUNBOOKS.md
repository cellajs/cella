<!-- review:reviewed -->
# Runbooks

Operational procedures for [Scaleway](https://www.scaleway.com/en/docs/) deployments via `pnpm cella infra`.

### TL;DR

All operations run through `pnpm cella infra` or the Scaleway console (no SSH). Database resets and restores cause hard outages (pre-production or planned maintenance only). Teardown deletes compute and networking while retaining buckets and data-protection keys; clean slate deletes those too.

## Health and status

`pnpm cella infra status` runs read-only lifecycle health checks:

```bash
pnpm cella infra status [--mode <production|staging>] [--json]
```

Without `--mode`, it reads `INFRA_MODE` or the only stack file, else asks (`--json` takes `production`). `--json` matches [lib/status/types.ts](https://github.com/cellajs/cella-cli/blob/main/src/infra/lib/status/types.ts).

Each check reports `ok`, `warn`, `missing`, `error`, or `unknown` (`unknown` means could not be evaluated, never a failure). `nextAction` gives the top pending step and exact command.

**Inventory checks** compare live resources against declared config (useful after a suspected compromise), flagging:

- Undeclared IAM applications, policies, or API keys
- User API keys without an expiration date
- Machines absent from the live record, or unattached volumes
- Main job drift (image, command, schedule, or env differing from the last apply)

Deployed machines are read from the deploy key's live record; `inventory.machines` requires the operator key (`unknown` otherwise).

Remediate findings with **rotate-keys** (replaces environment keys, deletes extras), **iam** (deletes undeclared policies/keys), or the Scaleway console (delete `<app>-operator` keys outliving 24 hours and other unauthorized resources).

Stable check `id`s:

- `config.stackState`, `iam.project`, `iam.keyAges`
- `inventory.applications`, `inventory.keys`, `inventory.policies`, `inventory.machines`, `inventory.mainJob`
- `state.bucket`, `state.lock`
- `secrets.required`, `environments.lines`, `schedule.last`, `runs.last`, `live.<service>`, `live.components`
- `db.publicEndpoint`, `dns.zone`

## Debug a failed deploy

**deploy-now**, `pnpm cella infra logs` (`--mode staging` for staging), and **Last deploy** report failure side, step, boot errors, and serving release:

- **Scaleway's side:** API error, instance out of stock, or expired signed URLs. Your code never ran; retry with **deploy-now** or raise quotas (Organization → Quotas).
- **The release's side:** Build, boot crash, or smoke test failed; check the named report.
- **Your side:** Missing runtime value ([A blocked deploy](#a-blocked-deploy)) or infra change ([Apply needed](#apply-needed)).
- **Not known:** Recorded error or failed health check (almost always a boot crash, not the LB).

Failed start-first machines are deleted while the old one serves; stop-first roles retain the failed machine. Switched roles stay on target ([Replacement strategies](../DEPLOYMENT.md#replacement-strategies)).

1. **Read boot diagnostics.** Run `pnpm cella infra logs --sha <sha>` for boot diagnostics, crashed container logs, and builder report. Missing diagnostics mean the agent never finished booting; check Scaleway console → Instances → `<machine>` → Console (gone once deleted). For silent boot failures, bump the retry counter and watch the serial console.
2. **Reproduce locally.** Build at the commit or `docker load` from `releases/<sha>/images/` in the boot-diag bucket, then `docker run` with minimal valid env vars to catch import errors like `ERR_MODULE_NOT_FOUND`.
3. **Common causes:**
   - Missing `dependencies` package (`pnpm boot:check` catches omitted packages).
   - Image older than expected schema or secret change.
   - Provider grant on `runtime_role` or `yjs_role` flagged by migrate: set to `readonly` per [Restore a backup](#restore-a-backup), then re-run target immediately (read-only until grants re-apply).
   - Missing DB login: run **apply**, then re-run target.
   - `"The migrations start from a baseline of …"`: the history was squashed before its newest folder was deployed. Restore the folders from the commit before the squash and release again.
   - Postgres below `backend/src/db/server-version.ts`: every deploy fails until upgraded.
   - `node-postgres` validating TLS hostname against dialed IP.
   - Error `"an apply makes it"`: run **apply**, then re-run target.

## A blocked deploy

A run ends `blocked` before booting any machine when a required runtime value is missing; the active release keeps serving ([The main job](../DEPLOYMENT.md#the-main-job)). **deploy-now**, **logs**, and **Last deploy** name the value:

- **Operator value:** `pnpm cella infra env` (`missing · required` listed first; setting auto-restarts).
- **Generated or DB value:** `pnpm cella infra apply`.
- **Uploads or bucket key:** `pnpm cella infra iam`.

Scheduled runs never restart blocked targets. Setting the value or running `apply` auto-restarts when descriptions match (otherwise prints why). Unbuilt targets do not auto-restart after an apply from another commit; run **deploy-now**.

## Apply needed

A run ends **apply needed** when the target's description differs from the applied engine ([What needs an apply](./MANAGING_DEPLOYMENT.md#what-needs-an-apply)); the active release serves. **logs** lists differing fields (like `services.search added`) or both hashes.

1. Check out the target commit (release tag for production) and run `pnpm cella infra apply --mode <env>`. On mismatch, `apply` lists differing fields and prints `git switch --detach <tag>`. A checkout ahead of the waiting release proceeds; any other mismatch prompts (default aborts). A matching apply publishes the engine and restarts the target.
2. `"did not start from the engine image an apply publishes"`: Job definition predates the applied engine; step 1 rewrites it.
3. `"reports no description"`: Target predates the applied engine and cannot deploy; roll forward.
4. `"The image describes … the apply as …"` during build: The description reads an untracked file; `git add` it, then re-run `apply`.

## Roll back

Rollbacks deploy an earlier release forward with no warm standby ([What a deploy deploys](../DEPLOYMENT.md#what-a-deploy-deploys)). `pnpm cella infra releases` lists the ten latest releases, outcomes, and serving status.

1. Pick an earlier release. With your operator key, the CLI checks archive cache and description match. Mismatched releases need an apply from their checkout first ([Apply needed](#apply-needed)); releases older than the applied engine cannot deploy (roll forward).
2. Confirm and follow progress like **deploy-now**.

The rollback holds until the next production release, next staging commit, or 60 days (when run records expire). Pin longer via `<mode> <tag>` in `cella/infra/environments`. Rotations preserve rollbacks by redeploying the serving release. For permanent revert, commit a git revert and release.

## A stale lease

The deploy lease serializes deploys and operator commands; a crashed run holds it for several minutes (`pnpm cella infra status` shows the lock).

1. Confirm no active run in `pnpm cella infra logs`, then run `pnpm cella infra unlock` (clears expired leases immediately; prompts on active ones).
2. Leave any crashed idle-slot machine; the next deploy drains and deletes it.
3. **unlock** lists pending operations from interrupted applies. If all are creates, it offers to drop them (snapshot in `cella/infra/.state-backups/`); check the Scaleway console first because completed creates become untracked.
4. Interrupted updates or deletes stay in state; run the printed `pulumi refresh` with your operator key and empty `PULUMI_CONFIG_PASSPHRASE`.
5. If an apply fails deleting a resource already gone in Scaleway, run `pnpm cella infra state-remove`.

## A page stuck on the apex

If a visitor on the bare domain (apex) sees a broken old release while fresh browsers redirect to `www`, an old apex service worker is serving cached responses offline until they clear site data for the bare domain.

## GeoIP data

Sign-in countries and networks use DB-IP Lite (CC BY 4.0), unbundled from images. Machine-replacing deploys refresh stale data; `pnpm cella infra deploy-now` on an already-serving target does not (bump the [retry counter](../DEPLOYMENT.md#what-a-deploy-deploys) to refresh between releases). Failures omit only the country line. Set `GEOIP_SOURCE_URL=off` to disable, or to a prefix/bucket to override. Set `GEOIP_SOURCE_URL=ip2location` to download the IP2Location LITE DB1 and ASN LITE MMDB files directly instead (CC BY-SA 4.0, no account needed). Attribution while they are in use: [Your app name] uses the IP2Location LITE database for IP geolocation (https://www.ip2location.com).

## The system room

The system room is an optional unencrypted Matrix room for operator alerts (public forms, removed tenants); failed sends email `company.email`.

1. Create a bot account and obtain an access token (admin-issued on self-hosted servers, or password login on public servers like `matrix.org` to save `access_token`; Element-copied tokens expire quickly while login tokens last until sign-out):

   ```bash
   curl -X POST https://matrix-client.matrix.org/_matrix/client/v3/login -d '{"type":"m.login.password","identifier":{"type":"m.id.user","user":"<bot>"},"password":"<password>","initial_device_display_name":"system room"}'
   ```

2. Create an unencrypted room (toggle encryption off at creation; cannot disable later) and invite the bot.
3. Set `matrix: { homeserverUrl, systemRoomId }` in mode config (room ID: settings → **Advanced**). Store the token as `MATRIX_ACCESS_TOKEN` locally or `matrix-access-token` via `pnpm cella infra env`.
4. Start or deploy. The API logs `System room connected as @bot:server` or `System room not connected` with a reason below (later tokens apply on next deploy).

Fallback emails end with `"Sent by email: the system room could not be reached (<reason>)."` and log `System room send failed` with that reason; no resend needed unless email failed.

| Reason | Meaning | Action |
| --- | --- | --- |
| `timeout` | Timed out | None; next message retries |
| `unreachable` | Unreachable | Check `homeserverUrl` and server |
| `M_UNKNOWN_TOKEN` | Token rejected | Store new token (step 3); restart/redeploy |
| `M_FORBIDDEN` | Not in room / uninvited | Re-invite bot; next message joins |
| `encrypted` | Encryption enabled | Create unencrypted room; update `systemRoomId` |
| `M_LIMIT_EXCEEDED` | Rate-limited past timeout | None once; raise limit or self-host if recurring |
| Other (`http_502`, `bad_response`, `error`) | Non-Matrix or build error | Check accompanying log line |

## Open the database

Temporarily expose the private DB to your workstation with your operator key (ACL defaults to your IPv4).

1. Open access and copy the maintenance connection string:

   ```bash
   pnpm cella infra db-open
   ```

2. Run your database task.
3. **Close access when done.** Deploys do not close it; `pnpm cella infra status` warns until closed:

   ```bash
   pnpm cella infra db-close
   ```

Running `pnpm cella infra apply` while open offers to close first (applying directly drops the ACL while leaving the endpoint open; declining aborts).

## CDC is down

While CDC is stopped, its replication slot retains WAL until the DB volume fills. Dropping it loses activities and notifications for changes during downtime ([Resilience and multi-tab](../SYNC_ENGINE.md#resilience-and-multi-tab)). If unrecoverable, [open the database](#open-the-database) and drop the slot:

```sql
SELECT pg_drop_replication_slot('cdc_slot');
```

On restart, clients perform one full refetch.

## Signing key rotation

OAuth rotates access token and LTI launch signing keys every 30 days (checked hourly) across `next` (pre-published), `current` (signing), and `previous` (verifying for 30 days, past the 1h token lifetime).

**Suspected leak.** No command rotates immediately. Delete all three keys and reboot:

1. [Open the database](#open-the-database) and delete every key:

   ```sql
   DELETE FROM signing_keys;
   ```

2. Close the database (`pnpm cella infra db-close`).
3. Reboot the machine serving `/oauth` at [Scaleway console](https://console.scaleway.com/instance/servers) → `<machine>` → **Reboot** to issue fresh signing keys.

Without rebooting, OAuth keeps signing with the deleted in-memory key until its hourly check. The API rejects deleted-key tokens within 5 minutes; LTI tools reject launches until JWKS refresh.

## Provision admin by hand

A new backend auto-provisions the admin when `users` is empty; fix a wrong email in **env** and accept the deploy.

On staging, `pnpm cella infra db-seed` opens the DB, seeds demo data with the admin, and closes it (never runs on production). Elsewhere, [open the database](#open-the-database), build backend, and run migrate:

```bash
pnpm --filter backend build
ADMIN_EMAIL=you@example.com DATABASE_ADMIN_URL='<printed connection string>' SERVICE=migrate node backend/dist/main.js
```

## Support an organization

System admins join an org from the tenants table at its highest role (or promotion), consuming a seat (failing on unserved tenants or without a free seat until quota is raised).

Once joined, the admin acts as a normal member under tenant step-up rules, sign-in methods, and quotas. Org admins see the join and changes under the system admin's name; nobody impersonates users.

**Workflow.** Inspect users before joining and members after. To preview a role, invite a non-system account at that role and remove it afterward. Make changes as yourself, inform the user, and leave; never hand anyone a session.

Remaining joined creates risks:

- A stolen admin session reaches the org without step-up.
- If a customer deletes their account while support is joined, support becomes sole admin; the last-admin rule blocks leaving until the tenant is deleted.
- In a suspended tenant, membership drops from the session and leaving requires restoring the tenant first.

Account-security issues (like lost MFA) use standard recovery flows. Admin sign-out, account deletion, or a global `cookieVersion` bump ends sessions.

## Reset the database

**db-reset** rebuilds the logical DB from migrations and provisions the admin. **Pre-production or planned service stop only (hard outage).**

Run `pnpm cella infra` → **more** → **db-reset** (operator key) to back up, recreate the logical DB, and re-apply login privileges (re-run if interrupted after deletion). Reboot backend ([Scaleway console](https://console.scaleway.com/instance/servers) → `<machine>` → **Reboot**) and confirm `curl https://<your-app>/api/health?depth=full` reports every component `healthy`.

- **No active-connection guard:** Scaleway deletes an in-use DB and its replication slot.
- **Confirmation:** Type `<database>@<instance>`.
- **Mandatory privileges:** App reports `database_unreachable` until privileges re-apply.
- **Failure output:** On post-deletion failure, CLI prints the restore/privilege commands below.

## Restore a backup

**Planned service stop only (hard outage).** Writes during restore are lost. Revoke all sessions, API keys, and OAuth authorizations afterward because backups contain revoked credentials; users sign in again and integrations need new keys.

**1. Save deleted account IDs** from the live DB before restoring:

```sql
SELECT a.id FROM actors a LEFT JOIN users u ON u.id = a.id WHERE a.kind = 'user' AND u.id IS NULL;
```

**2. Restore and set login permissions.** Use `readonly` (minimum connectable level) for `runtime_role` and `yjs_role`, because Scaleway's `all` grants full table plus schema/table creation rights:

```bash
scw rdb backup restore <backup-id> instance-id=<instance-id> database-name=<database> region=<region>
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=admin_role permission=all
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=runtime_role permission=readonly
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=yjs_role permission=readonly
```

Set app-specific logins the same way per `database.logins`.

**3. Re-apply table grants.** Run `pnpm migrate` immediately with `DATABASE_ADMIN_URL` from [open the database](#open-the-database) (app reads only until complete).

**4. Revoke sessions, keys, OAuth authorizations, and push subscriptions:**

```sql
UPDATE sessions SET revoked_at = now(), revocation_reason = 'admin_revoke' WHERE revoked_at IS NULL;
UPDATE api_keys SET revoked_at = now() WHERE revoked_at IS NULL;
DELETE FROM oidc_payloads;
UPDATE devices SET push_subscription = NULL WHERE push_subscription IS NOT NULL;
```

**5. Re-delete removed accounts** using step 1 IDs:

```sql
DELETE FROM users WHERE id = ANY($1);
UPDATE actors SET last_seen_at = NULL, last_sign_in_at = NULL WHERE id = ANY($1);
```

## Teardown

Teardown deletes compute and networking while retaining irreplaceable data and keys. Run `pnpm cella infra` → **more** → **teardown**, confirm `<slug>-<mode>`, and enter an Owner API key expiring within 24 hours.

**Pre-flight check.** Teardown aborts before changing anything if the Owner key's user is missing from bucket policies; add your user to `<app>-operators` and apply first.

**Final dump.** Before deleting the DB, teardown exports a **final dump** from a Scaleway backup to `dumps/<mode>/<time>` in the boot-diag bucket (unreadable by uploads/observer keys; both expire per `appConfig.retention`). Stop traffic first because post-dump writes are lost. On dump failure, machines are already gone and teardown halts keeping the DB.

- **Deleted:** Machines, reserved IPs, LB, public IP, DNS, private network, security groups, DB, main job, registry namespace, live record, all secrets except the two data-protection keys, deploy/uploads IAM apps/policies/keys, and `<slug>-<mode>` IAM group.
- **Retained:** Upload, app, boot-diag, and Pulumi state buckets (contents and policies), `data-encryption-key` and `pii-hash-secret` (`DATA_HASH_SECRET`) in `/runtime/`, plus shared app IAM (`<app>-operators`, `<app>-observer`, `<app>-transloadit`). Delete the Transloadit key in console once unused, because it can still write to retained upload buckets.

Keep the project ID in `cella/infra/.env.<mode>` and commit removing `cella/infra/Pulumi.<mode>.yaml`. Re-installing (`pnpm cella infra --mode <mode>`) adopts retained resources and prompts for third-party keys. Re-run **teardown** if interrupted.

## Restore the final dump

Download the `pg_dump` archive via operator key or console (Object Storage → `<slug>-boot-diag` → `dumps/`), [open the database](#open-the-database), and restore as `admin_role`:

```bash
pg_restore --no-owner --no-privileges --dbname "<maintenance connection string>" <file>
```

Encrypted fields stay readable only if the new install kept `data-encryption-key` and `pii-hash-secret`. Re-delete accounts removed after the dump per [Restore a backup](#restore-a-backup).

## Clean slate

To permanently remove retained resources in the console:

1. **Object Storage:** Empty and delete all retained buckets (names stay reserved several hours).
2. **Secret Manager:** Delete `data-encryption-key` and `pii-hash-secret` in `/runtime/` (makes encrypted fields in any final dump permanently unreadable).
3. **Config and project:** Remove `SCW_DEFAULT_PROJECT_ID` from `cella/infra/.env.<mode>` and delete the unused project.
4. **Owner API key:** Revoke the Owner key used during teardown.

The next `pnpm cella infra --mode <mode>` creates the environment from scratch.
