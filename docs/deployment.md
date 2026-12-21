# Deployment & Infrastructure

Everything about how Scorers runs in production. **Update this on any infra, secret,
or pipeline change.**

## Overview

Every push to `main` triggers `.github/workflows/deploy.yml`, which runs DB migrations
then builds and deploys to Cloud Run. When it succeeds,
`.github/workflows/mobile-release.yml` builds and uploads the iOS app — but only if
the app version is new ([Mobile release](#mobile-release)). Infra is provisioned with
Terraform in `terraform/`.

## Infrastructure (Terraform)

| Resource | Details |
|----------|---------|
| Cloud Run | `football-prediction-app`, europe-west2 |
| Cloud SQL | PostgreSQL 16, **ENTERPRISE** edition, `db-f1-micro`, `PD_HDD`, daily backups + 7-day PITR |
| Artifact Registry | Docker image repository |
| Cloud Scheduler | `football-prediction-resolve` — `POST /api/cron/resolve` every **10 min** |
| Service accounts | Separate deploy SA and Cloud Run SA (minimal IAM) |

> Cloud SQL must be `edition = "ENTERPRISE"` — the default ENTERPRISE_PLUS doesn't
> support `db-f1-micro`.

### Backups and destructive-change traps

Prod ran with **`backup_configuration { enabled = false }` and no deletion protection**
until Aug 2026 — a live database with no recovery path. It now takes a daily backup at
03:00, retains 7 backups and 7 days of transaction logs (point-in-time recovery), and
sets `deletion_protection` (blocks `terraform destroy`) plus
`deletion_protection_enabled` (blocks deletion via API/console). Cost is ~£0.50/month.

> **Never change `disk_type` on an existing instance.** Storage type is fixed at creation
> — the [instance settings docs](https://cloud.google.com/sql/docs/postgres/instance-settings)
> mark it non-modifiable and `gcloud sql instances patch` has no `--storage-type` flag.
> Editing it in Terraform forces **destroy-and-recreate**, i.e. total data loss. The same
> applies to `tier` downgrades below what the edition supports.

Artifact Registry keeps the 5 most recent image versions plus anything under 30 days
(`cleanup_policies` in `terraform/main.tf`); older images are collected automatically.

> **Terraform state is local and gitignored** (`terraform/.gitignore` excludes `*.tfstate`
> and `*.tfvars`), and no workflow runs Terraform — infra changes are applied by hand with
> `terraform apply` from `terraform/`. Only `deploy.yml` runs automatically, and it never
> touches Terraform.
>
> This means the only copy of the state, and of `terraform.tfvars` (which holds
> `cron_secret` and `db_password`), lives on one developer machine. Losing it means
> re-importing every resource by hand. Moving state to a GCS backend — as Tiki Acca
> already does — is the fix; tracked in [roadmap.md](roadmap.md).

Provision from scratch: `cd terraform && terraform init && terraform apply`.

### The scheduler / `app_url` gotcha

The scheduler resource has `count = var.app_url == "" ? 0 : 1`, so it **only exists
once `app_url` is set** in `terraform.tfvars`. For a long time `app_url` was unset, so
the cron job never existed and the automated sweep never ran — this only mattered once
fixtures/results became automatic. It's now set to the **direct Cloud Run URL**
(`https://football-prediction-app-lze2bvdarq-nw.a.run.app`), not the public domain:
a machine-to-machine cron call should bypass the Cloudflare proxy, and auth is via
`CRON_SECRET` so the Host header is irrelevant. `terraform.tfvars` is gitignored (it
holds `cron_secret` + `db_password`). `cron_secret` must equal the `CRON_SECRET`
GitHub secret.

Manual cron test run:
```bash
gcloud scheduler jobs run football-prediction-resolve --location europe-west2
# or hit it directly:
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  https://football-prediction-app-lze2bvdarq-nw.a.run.app/api/cron/resolve
```

## GitHub secrets

| Secret | Description |
|--------|-------------|
| `GCP_SA_KEY` | JSON key for the deploy service account |
| `DATABASE_URL` | Cloud SQL Unix-socket connection string (runtime) |
| `DB_MIGRATION_URL` | TCP connection string via Cloud SQL Auth Proxy (CI migrations) |
| `CLOUD_SQL_INSTANCE` | Cloud SQL instance connection name |
| `CLOUD_RUN_SA` | Cloud Run service account email |
| `AUTH_SECRET` / `NEXTAUTH_SECRET` | NextAuth secrets (both required) |
| `FOOTBALL_DATA_API_KEY` | football-data.org API key |
| `CRON_SECRET` | Shared secret for `/api/cron/*` (also the `cron_secret` Terraform var) |
| `RESEND_API_KEY` | Resend key. Optional for reminders (skipped without it); **required** for password-reset emails |
| `EMAIL_FROM` | Sender, e.g. `Scorers <predictions@scorersonline.uk>` — same requirement as `RESEND_API_KEY` |
| `SITE_ADMIN_EMAILS` | Comma-separated emails granted the host role on login (only once the email is verified) |
| `EXPO_TOKEN` | Expo robot/personal access token for `mobile-release.yml` (expo.dev → account settings → Access tokens). The Apple distribution cert and App Store Connect API key live on EAS, so no Apple secrets are needed in GitHub |

`RESEND_API_URL` also exists, but **leave it unset in production**. It overrides the
Resend base URL so the E2E suite can capture email
([development.md](development.md#end-to-end-tests)).

> **`SITE_ADMIN_EMAILS` gotcha:** its value can contain commas, which collide with
> gcloud's `--set-env-vars` delimiter. The deploy workflow sets it with a custom
> `^\|^` delimiter so commas survive:
> `--set-env-vars "^\|^SITE_ADMIN_EMAILS=..."`.

## Custom domain

Served at **https://scorersonline.uk** via a **Cloudflare Worker** (`cloudflare/worker.js`)
that proxies to the Cloud Run URL — europe-west2 has no native Cloud Run domain mapping.
The Worker is deployed through the Cloudflare dashboard with `scorersonline.uk` as its
custom domain; the copy in `cloudflare/` is the source of truth. `AUTH_URL` is pinned to
the domain via `APP_URL` in `deploy.yml`, and `next.config.ts` allowlists the domain for
Server Actions, via the exact Cloud Run host `football-prediction-app-lze2bvdarq-nw.a.run.app` (no `*.run.app` wildcard; the Worker sends `X-Forwarded-Host` and the browser Origin is the public domain). If the Cloud Run URL changes, update `next.config.ts` and `cloudflare/worker.js` together. The
domain is verified in Resend for outbound email.

### Inbound email

Outbound (Resend) and inbound are separate systems, and for a long time only the
first existed — the apex domain had **no MX records at all**, so
`privacy@scorersonline.uk`, printed on the live privacy policy, silently bounced.

Inbound is now **Cloudflare Email Routing** (enabled 2026-09-05, free, same
dashboard as the Worker). It owns the apex `MX` records (`route1/2/3.mx.cloudflare.net`)
and adds `include:_spf.mx.cloudflare.net` to the apex SPF record. `support@` and
`privacy@` forward to the owner's personal inbox.

Two things not to trip over:

- **Don't overwrite the apex SPF record.** Resend's sending records live on the
  `send.` subdomain, but the apex TXT is shared; a change there that drops the
  Cloudflare include breaks forwarding.
- **Forwarding is receive-only.** Replying *as* `support@scorersonline.uk` needs
  Gmail's "Send mail as" pointed at Resend SMTP (`smtp.resend.com:587`, user
  `resend`, password = the Resend API key), since the domain is already verified
  there.

Any address published in the app, the privacy policy or a store listing must have
a matching route here, or it is a dead address.

## Alerting

Cloud Monitoring emails **danieljamesscreen@gmail.com** (`alert_email` in
`terraform/variables.tf`) on two conditions, both defined in `terraform/monitoring.tf`:

| Policy | Fires when | Why |
|--------|-----------|-----|
| `Cloud Scheduler job failed` | `resource.type="cloud_scheduler_job" AND severity>=ERROR` | `football-prediction-resolve` runs every 10 min. If it fails silently, scores stop updating for everyone and nothing else would tell us. |
| `Cloud Run 5xx responses` | `httpRequest.status>=500` on `football-prediction-app`, except `/api/auth/error` | Catches user-facing regressions the scheduler alert would miss. |

Both are rate-limited to **one email per 30 minutes** so a 10-minutely cron can't
flood the inbox during an outage. Both carry `documentation` with the triage commands,
which is included in the alert email.

**Why `/api/auth/error` is excluded:** Auth.js always serves its "Configuration" error page
as a 500, and a GET to the POST-only `/api/auth/signin/credentials` or
`/api/auth/callback/credentials` redirects there, so vulnerability scanners set off the
alert (Dec 2026). A real auth misconfiguration, such as a missing secret, still alerts,
because `/api/auth/session` and the other auth endpoints return 500 themselves.

**Why log-match conditions, not metric conditions:** log matches return no data points,
so they avoid the per-point alerting charge, and Cloud Scheduler publishes no metrics to
Cloud Monitoring in this project — only logs. Cost is currently **£0** (alerting is not
yet billed; log volume is ~0.06 GB/month against a 50 GiB free allotment) and would be
pennies per month if per-condition charging begins.

> Added Aug 2026 after a sister incident on Tiki Acca where a 5-minutely cron returned
> 503 for ~28 hours unnoticed. Before this, neither project had a single notification
> channel or alert policy.

## Deploy pipeline

1. **Tests gate the deploy** — `npx prisma generate` then `npx vitest run`. (The
   Playwright suite gates *pull requests* in `ci.yml`, not this workflow.) A red suite
   fails the job before anything touches Cloud SQL or Cloud Run. (The generate step is
   required: several tests import types from `app/generated/prisma/client`.)
2. Cloud SQL Auth Proxy tunnels to Cloud SQL so migrations run in CI
   (`npx prisma migrate deploy` via `DB_MIGRATION_URL`).
3. Multi-stage Docker build (`deps → builder → runner`) → standalone image.
4. Image pushed to Artifact Registry and deployed to Cloud Run, with env vars set from
   the secrets above.
5. `AUTH_URL` pinned to the custom domain.

> Pushing to `main` runs migrations against **production**. For a destructive or
> hand-edited migration, verify it against a throwaway Postgres first
> ([development.md](development.md#migrations)) and flag it before pushing.

Runner Node is **22** (matching the `Dockerfile`); the actions are pinned to the commit
of their current major (`checkout` v7, `setup-node` v7, `upload-artifact` v7,
`google-github-actions/auth` v3, `setup-gcloud` v3, which run on Node 24), with the tag
in a comment, so a moved or hijacked tag can't change what runs with the deploy key.
Bump them by resolving the new tag (`git ls-remote --tags https://github.com/<action>`)
and replacing the SHA. Every workflow's `GITHUB_TOKEN` is read-only
(`permissions: contents: read`).

> **Hardening still to do (owner, in GCP).** Two things here are weaker than they
> should be and need console or Terraform access, so they are not done in code:
> `GCP_SA_KEY` is a long-lived JSON key, which Workload Identity Federation
> (`google-github-actions/auth` with `workload_identity_provider`, limited to this
> repository's `main`) would replace; and the deploy passes `DATABASE_URL`,
> `AUTH_SECRET`, `CRON_SECRET` and the API keys as plain `--set-env-vars`, which shows
> them to anyone with `run.services.get` on the project. `--set-secrets` from Secret
> Manager (with the runtime service account given `secretAccessor`) would keep them out
> of the revision's configuration.

## Mobile release

`.github/workflows/mobile-release.yml` runs via `workflow_run` after **Deploy**
succeeds on `main` — so the tests and mobile typecheck have passed and the API the
build talks to is live — and checks out the exact commit Deploy shipped.

1. Reads `expo.version` from `apps/mobile/app.json`.
2. Asks EAS whether a production iOS build of that version already exists (ignoring
   errored/cancelled ones). If one does, the job stops — most pushes end here.
3. Otherwise `eas build --platform ios --profile production --non-interactive
   --auto-submit --no-wait`: EAS builds (build number auto-incremented), then uploads
   to App Store Connect itself. The job ends once the build is queued; follow it,
   and any submit failure, on expo.dev.

**Bumping the version is how you ship** — see
[store-release.md](store-release.md#submitting). **Run workflow** (Actions tab →
Mobile release) skips the check, for another build under the same unreleased
version. Pressing **Submit for Review** in App Store Connect stays manual.

> **`npm ci` comes before any `eas` command**, the version check included: EAS
> evaluates `app.json`, which loads config plugins (`expo-router`) from
> `node_modules`. Without it `eas build:list` fails with *Failed to resolve plugin
> for module "expo-router"* — the first run on 2026-09-23 did exactly that.
