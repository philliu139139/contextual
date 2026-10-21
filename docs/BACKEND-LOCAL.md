# Backend Local Development

The M5 API is an independent Cloudflare Worker in `server/`. It uses D1 for
storage and runs entirely locally through Wrangler/Miniflare. No Cloudflare
account, remote D1 database, email provider, or OAuth app is needed.

## Prerequisites

- Node.js 20 or newer
- npm

## First Run

```bash
cd server
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

The local Worker listens on `http://localhost:8787`. `.dev.vars` is ignored by
git and should not contain production secrets.

In another terminal:

```bash
curl http://localhost:8787/v1/health
```

The health response is:

```json
{"ok":true,"version":"0.1.0"}
```

## Local Email Code Flow

`DEV_MODE=true` enables `LocalMailStub`, which writes messages to the D1
`dev_outbox` table instead of sending email.

```bash
curl -X POST http://localhost:8787/v1/auth/email/start \
  -H 'Content-Type: application/json' \
  -d '{"email":"dev@example.com"}'

curl 'http://localhost:8787/dev/outbox?to=dev%40example.com'
```

Read the six-digit code from the returned `body`, then call
`POST /v1/auth/email/verify` with `email`, `code`, and `deviceId`.

`GET /dev/outbox` returns `404` whenever `DEV_MODE` is not exactly `"true"`.

## Environment Variables

| Name | Local default | Purpose |
| --- | --- | --- |
| `DEV_MODE` | `"true"` in `.dev.vars` | Enables the local mail stub and `/dev/outbox`. |
| `EMAIL_CODE_PEPPER` | `dev-only-pepper` in `.dev.vars` | Secret pepper for verification-code hashes. Production must set a strong secret. |
| `RETENTION_DAYS` | `"30"` | Tombstone retention. PENDING D-09: placeholder, not decided. |
| `SESSION_TTL_DAYS` | `"30"` | Session lifetime in days. |
| `GOOGLE_CLIENT_ID` | `"PLACEHOLDER_GOOGLE_CLIENT_ID"` | Google ID-token audience. Placeholder returns `google_not_configured`. |
| `GOOGLE_JWKS_URL` | `"https://www.googleapis.com/oauth2/v3/certs"` | Google signing-key endpoint, cached in memory. |
| `ALLOWED_ORIGINS` | `""` | Comma-separated non-extension CORS origins. |

The D1 binding is named `DB`. `server/wrangler.toml` uses the required
placeholder database ID:

```toml
database_id = "00000000-0000-0000-0000-000000000000"
# PLACEHOLDER: create with wrangler d1 create at go-live
```

## Tests and Checks

```bash
cd server
npm run typecheck
npm test
```

Tests use `@cloudflare/vitest-pool-workers` with a real local D1 instance.
`test/setup.ts` applies `server/migrations/0001_init.sql` before each test
file's isolated storage is exercised.

If Wrangler cannot write its normal user config directory in a restricted
environment, point it at a writable temporary directory for migrations, dev,
and tests:

```bash
export XDG_CONFIG_HOME=/tmp/zh-ext-xdg
export WRANGLER_LOG_PATH=/tmp/zh-ext-wrangler.log
npm run db:migrate:local
npm run dev
npm test
```

## Scheduled Cleanup

The Cron Trigger is `17 3 * * *`. The scheduled handler removes:

- tombstones with `deletedAt` older than `RETENTION_DAYS`
- expired email codes
- expired sessions

Miniflare does not fire Cron Triggers automatically during `wrangler dev`.
Cleanup behavior is covered directly in the integration tests.

## Go-Live Resource Checklist

Production API host TODO: set `BACKEND_URL` in `src/config/flags.ts` and add the
final API origin to `optional_host_permissions` in `src/manifest.json`; drop the
`localhost:8787` dev entries from the store build. (The broad `https://*/*` /
`http://*/*` optional patterns are used by the PDF reader and are requested per
origin at runtime; they are not for sync.)

1. Cloudflare account with Workers enabled.
2. Production D1 database created with `wrangler d1 create`; replace the
   placeholder `database_id` and run migrations against the production binding.
3. Worker route or custom API domain, plus DNS/TLS configuration.
4. Production mail sender and sending domain, including SPF and DKIM. The
   current code only defines `MailSender`, `LocalMailStub`, and
   `NotConfiguredMailSender`; a real provider integration is PENDING.
5. Google Cloud OAuth client. Confirm the Chrome extension / Web client type
   against the extension's `launchWebAuthFlow` implementation, and configure
   authorized redirect URIs for the extension.
6. `EMAIL_CODE_PEPPER` stored as a Worker secret. Never commit it.
7. Final D-09 retention-period decision, replacing the current 30-day
   placeholder.
8. Review `ALLOWED_ORIGINS` and set only the production web origins that need
   CORS. Chrome extension origins are allowed by the `chrome-extension://`
   scheme rule.

9. Published Chrome Web Store extension ID (fixed via the manifest `key`): needed
   for the Google OAuth redirect URI `https://<extension-id>.chromiumapp.org/`
   and to pin CORS to that one `chrome-extension://<id>` origin instead of the
   current dev-time `chrome-extension://*` rule.
10. Privacy policy URL (Chrome Web Store listing; see `CHROMEWEBSTORE.md`) covering
    account email, synced wordbook/review data, retention (D-09) and deletion.

Do not run remote Wrangler commands as part of local development.
