# M5 Backend API Contract

Base path: `/v1`. All request and response bodies are UTF-8 JSON unless noted.
Authenticated endpoints require `Authorization: Bearer <session token>`.

Errors always use:

```json
{ "error": { "code": "string", "message": "string" } }
```

Expected HTTP statuses are `400`, `401`, `403`, `404`, `409`, `413`, `429`,
`500`, `501`, and `503` where explicitly specified below. The implementation
also uses `204` for successful no-body responses and `413` for oversized sync
batches. No endpoint currently returns `409`; it remains reserved for a future
conflict-specific response.

## CORS

Requests with an `Origin` header are allowed when the origin starts with
`chrome-extension://` or exactly matches one of the comma-separated values in
`ALLOWED_ORIGINS`. Preflight `OPTIONS` requests from allowed origins return
`204` with `Access-Control-Allow-Origin`, `Access-Control-Allow-Headers:
Authorization, Content-Type`, and `Access-Control-Allow-Methods:
GET, POST, DELETE, OPTIONS`.

## Health

### `GET /v1/health`

No authentication.

```json
{ "ok": true, "version": "0.1.0" }
```

## Email authentication

### `POST /v1/auth/email/start`

Request: `{ "email": "user@example.com" }`

Response `200`: `{ "ok": true, "expiresInSec": 600 }`

The server stores only `SHA-256(code + EMAIL_CODE_PEPPER)` and an expiry time.
The same response is returned whether or not the email is registered.

- One request per email per 60 seconds: `429`, `rate_limited`.
- At most five requests per email in a rolling hour: `429`, `rate_limited`.
- Missing mail configuration outside DEV_MODE: `503`,
  `mail_not_configured`.
- Missing `EMAIL_CODE_PEPPER` outside DEV_MODE: `500`,
  `server_misconfigured`.

### `POST /v1/auth/email/verify`

Request:

```json
{
  "email": "user@example.com",
  "code": "123456",
  "deviceId": "device-uuid",
  "deviceName": "Chrome on macOS"
}
```

`deviceName` is optional.

Response `200`:

```json
{
  "token": "base64url-32-byte-token",
  "expiresAt": "2026-11-20T00:00:00.000Z",
  "user": { "id": "user-id", "email": "user@example.com" }
}
```

Only `SHA-256(token)` is stored. A code is invalidated after five wrong
attempts. Errors are `400` with `invalid_code`, `code_expired`, or
`too_many_attempts`.

## Google authentication

### `POST /v1/auth/google/verify`

Request:

```json
{
  "idToken": "google-id-token",
  "deviceId": "device-uuid",
  "deviceName": "Chrome on macOS"
}
```

Response is identical to email verify. The server verifies an RS256 signature
against `GOOGLE_JWKS_URL`, requires `iss` to be `accounts.google.com` or
`https://accounts.google.com`, requires `aud == GOOGLE_CLIENT_ID`, requires an
unexpired token, and requires `email_verified == true`.

An email account and a Google account with the same email resolve to one user.
An unset or placeholder `GOOGLE_CLIENT_ID` returns `501`,
`google_not_configured`. Invalid Google tokens return `401`,
`invalid_google_token`.

## Account and sessions

### `GET /v1/me`

Response `200`:

```json
{
  "user": {
    "id": "user-id",
    "email": "user@example.com",
    "createdAt": "2026-10-21T00:00:00.000Z"
  },
  "devices": [
    {
      "deviceId": "device-uuid",
      "deviceName": "Chrome on macOS",
      "lastSeenAt": "2026-10-21T00:00:00.000Z"
    }
  ]
}
```

### `POST /v1/auth/logout`

Deletes the current session. Response `204` with no body.

### `DELETE /v1/account`

Physically deletes all words, review logs, sessions, devices, identities, and
the user. Response `204` with no body.

## Sync records

All times are UTC milliseconds. A `WordRecord` is:

```json
{
  "id": "word-id",
  "simplified": "学习",
  "traditional": "學習",
  "pinyin": "xue xi",
  "definitions": ["to study"],
  "note": "",
  "sourceUrl": "",
  "sourceTitle": "",
  "contextSentence": "",
  "hskLevel": 1,
  "createdAt": 0,
  "updatedAt": 0,
  "deletedAt": null,
  "rev": 1,
  "deviceId": "device-uuid",
  "reviewStage": 0,
  "nextReviewAt": null,
  "paused": false,
  "mastered": false,
  "lapses": 0,
  "lastReviewedAt": null
}
```

A `ReviewLogRecord` is:

```json
{
  "id": "log-id",
  "wordId": "word-id",
  "grade": "remembered",
  "fromStage": 0,
  "toStage": 1,
  "reviewedAt": 0,
  "deviceId": "device-uuid"
}
```

### `POST /v1/sync/push`

Request:

```json
{
  "deviceId": "device-uuid",
  "words": [],
  "reviewLogs": []
}
```

Limits are 500 words plus 2000 review logs. Exceeding either limit returns
`413`, `batch_too_large`.

Word merge is server-authoritative LWW by the tuple
`(updatedAt, rev, deviceId)`, compared in that order. Deleted words participate
normally as tombstones (`deletedAt` is non-null). A losing write is returned in
`rejected` with reason `stale`; malformed records use reason `invalid_record`.
Every accepted write receives a monotonically increasing `server_seq`.
Review logs are idempotent by `id`; duplicate IDs are ignored.

Response `200`:

```json
{
  "accepted": 2,
  "rejected": [{ "id": "old-word", "reason": "stale" }],
  "cursor": "42"
}
```

`accepted` counts accepted words plus newly inserted review logs. `cursor` is
an opaque string representing the latest visible `server_seq` for this user.

### `GET /v1/sync/pull?cursor=<opaque>&limit=<1..500>`

An empty cursor means the beginning. `limit` defaults to 100, must be at least
1, and cannot exceed 500. Records are returned in ascending `server_seq` order,
with at most `limit` records total across both arrays. When more records exist
after the returned cursor, `hasMore` is `true`; clients must continue from the
returned cursor.

```json
{
  "words": [],
  "reviewLogs": [],
  "cursor": "42",
  "hasMore": false
}
```

Invalid cursors return `400`, `invalid_cursor`. Invalid limits return `400`,
`invalid_limit`. An unknown route returns `404`, `not_found`; an unauthenticated
or expired session returns `401`, `unauthorized`.

`accepted` counts only newly accepted writes. A repeated review-log ID is
ignored and is not counted again. `rejected` contains only words; malformed
records and stale LWW writes are reported there.

## Development-only endpoints

Only available when `DEV_MODE === "true"`; otherwise `404`.

### `GET /dev/outbox?to=<email>`

Returns recent local mail, newest first:

```json
{
  "messages": [
    {
      "id": 1,
      "toEmail": "user@example.com",
      "subject": "Your verification code",
      "body": "Your verification code is 123456.",
      "createdAt": "2026-10-21T00:00:00.000Z"
    }
  ]
}
```

## Scheduled cleanup

The Cron Trigger runs daily. It removes tombstones whose `deletedAt` is older
than `RETENTION_DAYS`, expired email codes, and expired sessions.
`RETENTION_DAYS` defaults to 30. PENDING D-09: placeholder, not decided.
