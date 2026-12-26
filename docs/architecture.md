# Architecture

How a request travels from the phone to the journal and back.

## System Overview

The browser talks only to Cloudflare. The Worker adds the auth headers and
passes API requests through the tunnel to the home server. hledger reads the
journal there.

```mermaid
graph TD
    Browser["Phone / Browser\nReact PWA"]
    Worker["Cloudflare Worker\nhledger-worker/src/index.ts"]
    Assets["Workers Assets\nReact SPA (static)"]
    Access["Cloudflare Access\nService token validation"]
    Tunnel["Cloudflare Tunnel\noutbound only — no open ports"]
    FastAPI["FastAPI\nlocalhost:8000"]
    hledger["hledger CLI"]
    Journal["journal.hledger\ngit repository"]

    Browser -->|"HTTPS /api/*"| Worker
    Browser -->|"HTTPS /*"| Assets
    Worker -->|"inject auth headers"| Access
    Access -->|"validated request"| Tunnel
    Tunnel --> FastAPI
    FastAPI --> hledger
    hledger --> Journal
```

---

## Flow 1 — Authentication and First Load

The user logs in through Cloudflare Access. The Worker then serves the app and
proxies the first data request.

```mermaid
sequenceDiagram
    actor User as User (Browser)
    participant W as Cloudflare Worker
    participant Access as Cloudflare Access
    participant Assets as Workers Assets
    participant API as FastAPI (Home Server)

    User->>W: GET /
    W->>Access: validate CF_Authorization cookie
    Access-->>User: 302 → login (no valid session)
    User->>Access: authenticate (email OTP / OAuth)
    Access-->>User: set CF_Authorization cookie

    User->>W: GET / (with cookie)
    W->>Access: validate cookie
    Access-->>W: authenticated
    W->>Assets: fetch(request)
    Assets-->>User: index.html + hashed JS/CSS bundles

    Note over User: React app boots

    User->>W: GET /api/balance
    W->>W: inject Bearer + CF Access service token headers
    W->>Access: validate service token
    Access-->>W: pass
    W->>API: GET /balance
    API-->>W: {raw: "..."}
    W-->>User: account balances rendered
```

---

## Flow 2 — Sync and Read

Sync pulls the journal from git. Each read runs an hledger query against the
pulled journal.

```mermaid
sequenceDiagram
    actor User as User (Browser)
    participant W as Cloudflare Worker
    participant API as FastAPI (Home Server)
    participant Git as Git Remote
    participant H as hledger

    User->>W: POST /api/sync
    W->>API: POST /sync (+ auth headers)
    API->>Git: git pull
    Git-->>API: latest commits
    API-->>W: {detail: "ok"}
    W-->>User: sync timestamp shown

    User->>W: GET /api/balance
    W->>API: GET /balance (+ auth headers)
    API->>H: hledger balance --output-format json
    H-->>API: account tree JSON
    API-->>W: {raw: "..."}
    W-->>User: balance view rendered

    User->>W: GET /api/daily-totals?from_date=YYYY-01-01&to_date=YYYY-MM-DD
    W->>API: GET /daily-totals (+ auth headers)
    API->>H: hledger print --output-format json -p YYYY-01-01..to_date+1
    H-->>API: transaction list
    API-->>W: [{date, count, total}, ...]
    W-->>User: heatmap rendered for the journal's dates
```

---

## Flow 3 — Add Transaction

The form fetches its autocomplete data first. On submit, the server appends the
entry to the journal and pushes it.

```mermaid
sequenceDiagram
    actor User as User (Browser)
    participant W as Cloudflare Worker
    participant API as FastAPI (Home Server)
    participant H as hledger
    participant Git as Git Remote

    Note over User: tap + Add, open 7-step form

    User->>W: GET /api/descriptions
    W->>API: GET /descriptions (+ auth headers)
    API->>H: hledger print --output-format json
    H-->>API: recent transactions
    API-->>W: {descriptions: [...]}
    W-->>User: autocomplete list

    User->>W: GET /api/lookup?description=Coffee
    W->>API: GET /lookup (+ auth headers)
    API-->>W: {account1: "expenses:food", account2: "assets:chequing"}
    W-->>User: pre-filled accounts

    Note over User: review preview, tap Submit

    User->>W: POST /api/add {date, description, postings}
    W->>API: POST /add (+ auth headers)
    API->>API: append entry to journal.hledger
    API->>Git: git commit + git push
    Git-->>API: ok
    API-->>W: {ok: true}
    W-->>User: confirmation toast shown
```

---

## Flow 4: Bank Alert Email

Alerts reach the inbox through Email Routing, not through the browser. The
Worker parses the email and posts it to the API with the same auth headers.

```mermaid
sequenceDiagram
    participant Gmail
    participant ER as Email Routing
    participant W as Cloudflare Worker
    participant API as FastAPI (Home Server)

    Gmail->>ER: forward bank alert
    ER->>W: email handler
    W->>W: parse bank, amount, merchant
    W->>API: POST /inbox/ingest (+ auth headers)
    API->>API: dedup, suggest, save to inbox_journal
    API-->>W: ok
```

A failed ingest is logged, never raised, so Gmail does not retry. The alert
stays in Gmail for a manual re-forward. See
[transaction-inbox.md](transaction-inbox.md).

---

## Journals

A journal is a folder under `JOURNAL_DIR` with its own journal file, envelope
store, and inbox store. `app_config.json` on the server records two pointers:
`active_journal` (what the app shows) and `inbox_journal` (where alerts land).
They are independent. Every path is resolved from them on each request. Each
device tags its cache with the active journal and clears it when the server's
choice changes. Details: [configuration.md](configuration.md).

---

## Authentication Layers

Two independent checks guard the API.

| Layer | Mechanism | Protects |
|-------|-----------|----------|
| Cloudflare Access | Service token (Client ID + Secret headers) | Blocks requests that do not come from the Worker |
| FastAPI Bearer token | `Authorization: Bearer ...` | Second layer if Access is bypassed |

Neither token reaches the browser. The Worker reads both from its secret store
(`wrangler secret put`) and adds them to each proxied request.

---

## Frontend State

All state lives in `App.tsx` and is passed down as props. There is no Redux and
no Context other than `PrivacyContext`, which holds one boolean in memory. At
the present size of about 20 components, this is a deliberate choice.

### Caching Strategy

The app shows cached data first, then refreshes it.

| Data | Where cached | TTL |
|------|-------------|-----|
| Balance / Monthly / Transactions | `localStorage` (`hledger_cache`) | Until next sync |
| Envelope data | `localStorage` (`hledger_envelopes_v3`) | Until next sync |
| Last sync time | `localStorage` (`hledger_last_sync`) | Displayed in header |
| Active journal tag | `localStorage` (`hledger_active_journal`) | Cache cleared when it changes |
| Account / description lists | `localStorage` | Until next sync |
| Monthly drilldown transactions | Component state | Until page reload |
| Dashboard heatmap | Component state | Until page reload |

### Server health

Cached data hides an outage, so the app shows a banner when the server isn't
answering.

| State | How it's detected | Banner |
|-------|-------------------|--------|
| Phone offline | `navigator.onLine` is false | Red: "You are offline — showing cached data" |
| Server down | An `/api/*` request fails with a network error, or returns 502, 503, 504, 52x or 530 | Amber: "Can't reach the server — last synced …" |

`utils/serverHealth.ts` wraps `fetch` once at startup and reads every
`/api/*` response, so there's no polling while things work. A 500 or a 4xx
means the server answered, so it doesn't count as down. While the server is
down, `useServerHealth` checks `/api/health` every 60 seconds, on
reconnecting, and when the app returns to the foreground. The banner clears
on the first good response.

This depends on the Worker: when it can't reach the API it returns **502**,
or **504** after 15 seconds with no answer, never a 200 with an error body.

---

## Privacy Toggle

The eye icon in the header sets `privacyMode` in `PrivacyContext`. The setting
is never written to storage, so a page reload clears it.

`<MaskedAmount>` shows these values as `••••`:

- Net worth, assets, and liabilities in the summary cards
- Envelope balances and totals
- Income transaction amounts, where the posting account starts with `income`
- Income row amounts in the Monthly report

These stay visible:

- Expense amounts
- Account names, dates, and descriptions
- Dashboard charts, which show aggregate trends only

---

## Journal Git Flow

Git is the transport between the desktop and the server. Both sides edit the
same repository.

```mermaid
sequenceDiagram
    participant Dev as Developer (Mac)
    participant Remote as Git Remote
    participant Server as Home Server

    Dev->>Remote: git push (journal edits)
    Note over Server: user taps Sync in app
    Server->>Remote: git pull (/sync endpoint)
    Remote-->>Server: latest commits

    Note over Server: user adds transaction in app
    Server->>Remote: git commit + git push (/add endpoint)
    Remote-->>Dev: available on next pull
```

**Atomic writes.** Every write endpoint (`/add`, envelope writes, inbox writes)
goes through `git_transaction()` (`api/app/git_ops.py`): the file mutation and
its `git add` / `commit` / `push` are one all-or-nothing unit, guarded by a
process-wide lock. If the push fails (offline, non-fast-forward) or the
process crashes mid-write, the working tree is `git reset --hard`'d back to
the pre-write `HEAD`, so a failed write can never leave a half-committed file
or an unpushed local commit. This assumes single-writer — the journal repo has
no other committer than this API — so the hard reset can't discard anyone
else's work.

**Checked writes.** When a write touches a `.journal` file (`/add`,
`/inbox/post`), `git_transaction()` runs `hledger check -s` on the main
journal after the write and before `git add`, the same strict check as the
desktop pre-commit hook. A failure resets the file like any other failure and
returns 422 with hledger's message, which the add sheet shows under the
preview. Nothing that breaks the reports can be committed from the phone.
JSON-only writes (envelopes, inbox state) skip the check.

**Save once.** The add sheet sends an `Idempotency-Key` header, one per draft
text. The API keeps each key's result in memory for 10 minutes, so a retry
after a slow push showed "Failed to save" returns the first save instead of
adding a copy. A failed save stores nothing and can be retried.

**Undo.** `/add` and `/inbox/post` return the commit they pushed. `POST /undo`
reverts it with `git_revert_head()`, under the same lock and rollback, only
while it is still `HEAD` and is an API `add:` commit. A revert of `HEAD` can't
conflict, and an inbox post's revert restores both the journal and
`inbox.json`. The app offers Undo in the save toast for 8 seconds.

---

## systemd Services (Home Server)

Two services run continuously.

**FastAPI** (`/etc/systemd/system/hledger-api.service`):

```ini
[Unit]
Description=hledger FastAPI
After=network.target

[Service]
User=<user>
WorkingDirectory=/path/to/hledger-wrapper/api
EnvironmentFile=/path/to/hledger-wrapper/api/.env
ExecStart=/path/to/venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

**Cloudflare Tunnel** — install it with `cloudflared service install` after you
authenticate.

---

## Build and Deploy

```bash
cd hledger-worker
npm run deploy   # vite build → dist/client/ then wrangler deploy
```

If you change the bindings in `wrangler.jsonc`, run `npm run cf-typegen` to
regenerate `worker-configuration.d.ts`.

For the full setup procedure, see [deploy.md](deploy.md).
