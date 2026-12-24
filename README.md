# hledger Mobile

A self-hosted personal finance app for your phone, built on top of
[hledger](https://hledger.org/). Check balances, add transactions and keep an
envelope budget from anywhere, while the journal stays a plain-text file on your server.

---

## Overview

hledger is a fast, reliable plain-text accounting tool, but it lives in the
terminal. Checking a balance from your phone means SSH-ing into a server or
keeping copies of the journal on every device.

This project wraps hledger in a small API on a home server and serves a
mobile-first app through Cloudflare. There is one journal, in one git repo, and
you can still edit it on your desktop exactly as before.

```mermaid
sequenceDiagram
    participant App as PWA (Cloudflare)
    participant Server as Home Server (FastAPI + hledger)
    participant Journal as Journal (git)
    participant Dev as Developer

    Dev->>Journal: git push (edit journal on desktop)

    Note over App: user taps Sync
    App->>Server: POST /api/sync
    Server->>Journal: git pull
    Journal-->>Server: latest commits
    Server-->>App: synced

    Note over App: user reads data
    App->>Server: GET /api/balance, /api/transactions, etc.
    Server->>Journal: hledger query
    Journal-->>Server: results
    Server-->>App: rendered in app

    Note over App: user adds a transaction
    App->>Server: POST /api/add
    Server->>Journal: append + git commit + git push
    Journal-->>Dev: available on next pull
```

The home server has no open inbound ports, instead everything arrives through a
Cloudflare Tunnel. The Cloudflare Worker adds the API credentials on its side,
so the browser never sees them.

For the full request flow, see [`docs/architecture.md`](docs/architecture.md).

---

## Features

**Dashboard** — year-to-date activity heatmap, profit/loss bars, spending
against the prior period, and a net worth trend.

**Transactions** — month picker, full-text search with date and category
filters, and a tap-to-expand view with the raw journal entry.

**Reports** — balance tree, monthly breakdown, and the chart of accounts. Tap an
account row to see its transactions.

**Envelopes** — envelope budgeting on top of hledger. The journal format does
not change. See [`docs/envelopes.md`](docs/envelopes.md).

**Transaction inbox** — bank alert emails arrive as pending items with a
suggested entry. You review each one before it reaches the journal. See
[`docs/transaction-inbox.md`](docs/transaction-inbox.md).

**Add transaction** — pick a preset (an expense, a card payment, an e-transfer)
and answer a few short steps. Accounts are suggested from your history, and you
can edit the final journal entry before it is saved. See
[`docs/add-presets.md`](docs/add-presets.md).

**Undo** — the toast after a save offers Undo for 8 seconds. It reverts that
commit, and refuses if anything has been written since.

**Multiple journals** — keep several journals, each in its own folder, and
switch between them in Settings. Bank alerts go to one journal you choose
separately, so switching what you view never moves them.

**Privacy toggle** — an eye icon masks income, net worth and envelope
balances, for using the app in public. It resets when the app reloads.

**Works offline, tells you when it can't** — installable on iOS and Android. The
app opens instantly from cache and shows your last synced numbers. A banner
says when the server can't be reached.

---

## Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 19, Vite 6, TypeScript, Recharts |
| Edge runtime | Cloudflare Workers + Workers Assets |
| API server | FastAPI + uvicorn (Python) |
| Accounting engine | hledger (plain-text double-entry) |
| Journal storage | `.journal` files in a git repository |
| Tunnel | Cloudflare Tunnel (cloudflared) |
| Auth | Cloudflare Access (your login on the app, a service token to the API) plus a bearer token |

---

## Security and privacy

**Who can get in.** Cloudflare Access asks for your login before the app loads.
The API sits behind a second Access check (a service token) and a bearer token.
Those credentials are Cloudflare Worker secrets. The Worker adds them to each
API request, and they never reach the browser.

---

### Project Note

This app is built around my own accounts, my bank's alert emails, my journal
layout, and budgeting style. It's public so you can review the project and borrow ideas. There is a deploy guide to install it, however so much of the app was designed around my patterns and habits that you will likely need to modify features for your own use. 

If you want to get started with something like this, start with plain [hledger](https://hledger.org/) in a terminal.

If you want a budgeting app instead, look at
[YNAB](https://www.ynab.com/) or [Actual Budget](https://actualbudget.org/).

---

## Docs

Full documentation is in [`docs/`](docs/README.md):

- [`docs/architecture.md`](docs/architecture.md) — request flow, auth layers, caching, sequence diagrams
- [`docs/deploy.md`](docs/deploy.md) — setup for the home server, Cloudflare Tunnel, Access, Worker, email routing, local dev
- [`docs/configuration.md`](docs/configuration.md) — every variable, secret, and config file
- [`docs/api-reference.md`](docs/api-reference.md) — every endpoint
- [`docs/envelopes.md`](docs/envelopes.md) — envelope budgeting: model, reconciliation, scan and assign, API
- [`docs/transaction-inbox.md`](docs/transaction-inbox.md) — capture from bank-alert emails
- [`docs/add-presets.md`](docs/add-presets.md) — the add-transaction presets
- [`docs/api-testing.md`](docs/api-testing.md) — the API test suite
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md) — what changed in each version
