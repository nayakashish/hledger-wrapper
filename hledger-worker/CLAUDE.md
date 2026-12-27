# hledger Worker — Developer Reference

## What This Is

A personal finance PWA that acts as a secure mobile interface to an hledger instance running on a home server. The app:

- Proxies API requests through Cloudflare to a home Linux machine running FastAPI + hledger
- Injects auth secrets server-side (secrets never reach the browser)
- Serves a React SPA as the frontend
- Receives bank alert emails via Cloudflare Email Routing and stages them as pending transactions (the Transaction Inbox — see `docs/transaction-inbox.md`)

## Architecture

```
Browser (React SPA)
       |
Cloudflare Worker (hledger-worker)
       |-- fetch: /api/*         → proxy to FastAPI on home server via CF Tunnel
       |-- fetch: everything else → Workers Assets (built React app)
       |-- email: txn-alerts@    → parse bank alert, POST /inbox/ingest to FastAPI
```

**Cloudflare secrets** (set via `wrangler secret put`, never committed):
- `API_BASE_URL` — e.g. `https://hledger-api.example.com`
- `BEARER_TOKEN` — FastAPI auth token
- `CF_ACCESS_CLIENT_ID` — Cloudflare Access service token ID
- `CF_ACCESS_CLIENT_SECRET` — Cloudflare Access service token secret
- `FORWARD_VERIFICATION_EMAIL` — the owner's own address: where the email handler forwards Gmail's forwarding-confirmation emails, and the trusted sender for manually forwarded alerts.

## Project Layout

```
hledger-worker/
├── CLAUDE.md              ← you are here
├── index.html             ← Vite root (mounts React at #root)
├── vite.config.ts         ← Vite + Cloudflare Vite plugin
├── wrangler.jsonc         ← Worker config + Assets binding (committed and generic: no emails, no domains; custom domain lives in the dashboard)
├── tsconfig.json          ← TypeScript config
├── package.json
├── public/                ← static assets copied as-is to dist/client
│   ├── manifest.json      ← PWA manifest
│   ├── sw.js              ← service worker: network-first HTML, cache-first hashed /assets/*
│   ├── _headers           ← Workers Assets headers: /assets/* immutable for a year
│   ├── OFL.txt            ← licence for the bundled Montserrat font
│   ├── *.png              ← app icons
│   └── splash/            ← iOS launch screens, one per iPhone screen size
├── scripts/
│   └── make-splash.py     ← regenerates public/splash/ and prints the index.html tags
└── src/
    ├── index.ts           ← Worker entry (API proxy + email handler)
    └── frontend/          ← React SPA
        ├── main.tsx
        ├── App.tsx
        ├── types.ts
        ├── build-info.d.ts  ← __APP_VERSION__ / __APP_COMMIT__, injected by vite.config.ts
        ├── styles/
        │   └── global.css
        ├── context/
        │   ├── PrivacyContext.tsx
        │   └── JournalSpanContext.tsx ← the viewed journal's dates (reference month, month list)
        ├── utils/
        │   ├── format.ts  ← fmtAmount, amountClass, extractAmount
        │   ├── journalSpan.ts ← /api/journal-span → month list, chart months, heatmap range
        │   ├── yearSummary.ts ← year totals, running savings, category shares (Year view)
        │   ├── api.ts     ← fetch helpers (apiGet, apiPost, apiDelete, loadRawEndpoint)
        │   └── serverHealth.ts ← watches /api/* responses to tell when the server is down
        ├── hooks/
        │   ├── useSheetSwipe.ts
        │   └── useServerHealth.ts ← server-down state for the banner; re-checks /api/health while down
        └── components/
            ├── Header.tsx        ← title + inbox icon + privacy toggle
            ├── EntryPreview.tsx  ← shared editable journal-entry textarea
            ├── Nav.tsx
            ├── SummaryCards.tsx
            ├── SyncRow.tsx
            ├── VerseCard.tsx
            ├── MaskedAmount.tsx
            ├── Toast.tsx
            ├── Banners.tsx
            ├── views/
            │   ├── DashboardView.tsx
            │   ├── DashboardCharts.tsx  (Month view: recharts charts, lazy-loaded by DashboardView)
            │   ├── chartTheme.ts        (chart colours and tooltip style shared by both views)
            │   ├── yearReview/          (Year view: YearReview.tsx, lazy-loaded, plus one file per card)
            │   ├── SwipePages.tsx       (swipeable Month / Year pages, native scroll snap)
            │   ├── DashboardPeriodHeader.tsx (month picker · dots · year picker, above the pages)
            │   ├── PeriodSelect.tsx     (native picker styled as the header's period name)
            │   ├── ReportsView.tsx  (wraps BalanceView + MonthlyView + CoAView)
            │   ├── BalanceView.tsx
            │   ├── MonthlyView.tsx
            │   ├── CoAView.tsx      (chart of accounts tree)
            │   ├── TransactionsView.tsx
            │   └── EnvelopesView.tsx
            └── sheets/
                ├── AddSheet.tsx      ← preset picker + per-preset step plan
                ├── DeclarePrompt.tsx ← new-account prompt under the preview (Declare & Save, Everyday switch)
                ├── DetailSheet.tsx   ← shared bottom sheet (txn + env detail)
                ├── AssignSheet.tsx
                ├── SettingsSheet.tsx ← drill-in sections: Config (journals), Everyday accounts (EverydayAccountsSection.tsx)
                └── InboxSheet.tsx    ← transaction inbox review (list + review)
```

## Development

```bash
npm install
npm run dev          # Vite dev server (port 5173) + Worker via CF Vite plugin
```

For wrangler dev without Vite (Worker only):
```bash
npx wrangler dev
```

## Build and Deploy

```bash
npm run build        # vite build → dist/client/
wrangler deploy      # deploy Worker + Workers Assets
```

After changing bindings in `wrangler.jsonc`:
```bash
npm run cf-typegen   # regenerates worker-configuration.d.ts
```

## Security Standards

- **No secrets in code or committed files.** All secrets go through `wrangler secret put`.
- **React JSX** provides automatic XSS protection (no manual escaping needed, unlike the old `escHtml`).
- **CORS**: The Worker adds `Access-Control-Allow-Origin: *` on API responses only. Static assets are served by Workers Assets.
- **Authentication**: The Worker injects `Authorization`, `CF-Access-Client-Id`, and `CF-Access-Client-Secret` headers server-side. The browser only ever sees `/api/*` URLs with no auth headers.
- **Inbound email**: the email handler only acts on senders it recognizes (bank domains, Google's forwarding verification, the owner's own address for manual forwards); everything else is dropped. Ingested alerts can only create pending inbox items — nothing reaches the journal without a user action in the app.

## Key API Endpoints (served by FastAPI on home server)

The backend lives in `../api/` (a package under `api/app/`, split by domain
into config/auth/hledger/git_ops/storage/models plus one router per area, with
an atomic git-write wrapper for every mutating endpoint). See `api/README.md`
for the package layout and how to run its pytest suite; the routes below are
unchanged by that structure.

| Path | Method | Description |
|------|--------|-------------|
| `/api/sync` | POST | Git pull + rebuild hledger data |
| `/api/journals` | GET | List selectable journals (folders under `JOURNAL_DIR`), each flagged `active` (viewing), `inbox` (email-ingest target), `demo` |
| `/api/journals/select` | POST | Switch the active (viewed) journal (`{name}`); seeds the journal's envelope/inbox stores if absent |
| `/api/journals/select-inbox` | POST | Set the email-ingest target journal (`{name}`), independent of the active journal; rejects the demo journal |
| `/api/balance` | GET | Account balances (JSON) |
| `/api/is` | GET | Income statement |
| `/api/monthly` | GET | Monthly breakdown |
| `/api/journal-span` | GET | First/last transaction dates, the reference date views use as "now", and `live` (see below) |
| `/api/transactions` | GET | `?month=YYYY-MM`; defaults to the reference month |
| `/api/search` | GET | `?q=<query>` full-text search |
| `/api/add` | POST | Append transaction to journal; returns the `commit` for `/api/undo`. A failed check's 422 carries `undeclared_account`; `declare: [names]` adds them to the accounts file in the same commit |
| `/api/undo` | POST | `{commit}` reverts that save if it is still the latest commit, else 409; `inbox: true` when an inbox post went back to the inbox |
| `/api/accounts` | GET | Chart of accounts — declared accounts from the CoA journal when `ACCOUNTS_FILE` is set in the server `.env`, else accounts used in the journal |
| `/api/descriptions` | GET | List of recent descriptions |
| `/api/lookup` | GET | `?description=<text>` predicted postings |
| `/api/envelopes` | GET | Envelope balances + pending txns |
| `/api/envelopes/scan` | POST | Scan for new transactions |
| `/api/envelopes/assign` | POST | Assign transaction to envelope(s) |
| `/api/envelopes/transfer` | POST | Transfer between envelopes |
| `/api/envelopes/adjust` | POST | Manual balance adjustment |
| `/api/envelopes/dismiss` | POST | Dismiss a pending transaction |
| `/api/envelopes/create` | POST | Create a new envelope |
| `/api/envelopes/<id>` | DELETE | Delete an envelope |
| `/api/envelopes/everyday` | GET | Everyday accounts with `cash` and `owing` (home tiles, envelope sync); the first call writes the list |
| `/api/envelopes/everyday` | PUT | Turn one everyday account on or off (`{account, on}`); 409 when turning off one with transactions, or on one already in envelopes |
| `/api/version` | GET | App version + code-repo commit/branch this server is running (shown in Settings) |
| `/api/presets` | GET | Add-transaction presets with accounts/titles resolved from journal history (see `docs/add-presets.md`) |
| `/api/monthly-detail` | GET | Monthly breakdown with transaction drilldown |
| `/api/daily-totals` | GET | `?from_date=&to_date=` (inclusive) per-day counts/totals (heatmap) |
| `/api/inbox` | GET | Pending inbox items + live journal match |
| `/api/inbox/count` | GET | Pending count + `active_journal` (header icon; the latter doubles as the multi-device reconcile signal) |
| `/api/inbox/ingest` | POST | Stage a bank alert (called by the email handler); targets `inbox_journal`, independent of the active journal |
| `/api/inbox/post` | POST | Post an inbox item to the journal; returns the `commit` for `/api/undo` |
| `/api/inbox/dismiss` | POST | Delete an inbox item without posting |
| `/api/inbox/rule` | POST | Save/replace a merchant rule ("Remember merchant") |

The Transaction Inbox (email pipeline, suggestion engine, dedup) is documented in depth in `docs/transaction-inbox.md`.
Add-transaction presets (how a preset resolves its accounts, and the
`presets.json` sidecar) are documented in `docs/add-presets.md`.

### Journals & the active-journal switcher

A journal is a self-contained folder under `JOURNAL_DIR`
(`2026/2026.journal` alongside `accounts.journal` / `envelopes.json` /
`inbox.json`). The app can switch which one is active (Settings → Config):

- `APP_CONFIG_FILE` (server-local, not committed to the journal repo) holds the
  selection, e.g. `{"active_journal": "2026"}`.
- `app/config.py`'s `get_settings()` resolves the journal/accounts/envelopes/
  inbox paths from the selected journal's folder. Because every endpoint reads
  config through `get_settings()`, the switch flows through all of them — reports,
  search, `/add`, envelopes, and inbox — with no per-endpoint changes. When no
  journal is selected, the `JOURNAL_FILE`/... env vars are the fallback, so a
  pre-folder setup keeps working. See `api/env.example`.
- The **email-ingest target is a separate pointer**, `inbox_journal`, set via
  Settings → Config → "Inbox / email journal" and stored alongside
  `active_journal` in the same `app_config.json`. Only `POST /inbox/ingest`
  reads it — every other inbox route still follows `active_journal`. This
  means switching what you're viewing (e.g. to the demo journal, or an old
  year) never redirects where new bank alerts land. No default: if
  `inbox_journal` is unset (or its folder no longer exists) while folder-based
  journals exist to pick from, ingest rejects the alert rather than guessing —
  it stays in Gmail until you set one and re-forward it. The demo journal can
  never be the ingest target. See `docs/transaction-inbox.md` for the full
  rationale.
- **Views follow the journal's dates, not the device's.** `/api/journal-span`
  gives a reference date: today while today falls between the first entry and
  the end of the last entry's year (the journal is *live*), otherwise the last
  entry's date. `context/JournalSpanContext.tsx` turns it into the month list,
  chart months and heatmap range (`utils/journalSpan.ts`), so a past-year or
  multi-year journal opens on its own last month. A finished journal hides the
  Spending Pace card and recaps its last month.

## Coding Standards

- TypeScript strict mode throughout.
- React functional components with hooks only.
- No `dangerouslySetInnerHTML` — use JSX.
- Keep Worker logic in `src/index.ts`. Keep UI logic in `src/frontend/`.
- CSS lives in `src/frontend/styles/global.css` using the same class names as the original design.
- Commits early and often; branches for significant changes.
- No `console.log` in production code.
- Use feat, style, chore, etc for commit prefixes.
