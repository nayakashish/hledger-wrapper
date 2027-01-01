# Changelog

Notable changes to the project are documented here. I track versions to have a good return point if I dislike a feature I've added or want to revert to another state. So versioning is not very strict. Follows major.minor, incrementing minor for new features/changes. 

## [Unreleased]

- style: **Shorter home tiles.** The tiles are now Cash, Owing and Net, so
  each label fits on one line. They still count everyday accounts only.
- fix: **The heatmap fills the row all year.** It draws the whole current
  year, with the days still to come as faint cells, and opens scrolled to
  today. Early in January it no longer shows as a single column, and the
  first month label is no longer clipped.

## [1.13] - 2026-12-26

Saves are checked before they're committed, everyday accounts, new accounts from the phone, and Year in review.

- feat: **Add a new account from the phone.** When a save is refused because
  an account isn't declared, the add sheet names it in full and offers
  **Declare & Save**: the `account` line goes into the accounts file in the same
  commit as the entry, and the journal check still runs. For an assets or
  liabilities account there's an **Everyday account** switch, so a new chequing
  account or card counts from its first transaction. Edit the entry instead to
  use an existing account.
- feat: **Everyday accounts.** Choose which accounts count as everyday money in
  Settings, Everyday accounts. The home tiles are now Everyday cash, Cards owing and
  Everyday net, and the envelope sync checks against everyday accounts only.
  New accounts start off, so a savings or investment account never shows on
  the home screen or puts envelopes out of sync. Money moving to or from an
  account that is off shows in Envelopes: going out, you assign it from an
  envelope; coming back, it's "Money in" with no income defaults. An account
  with transactions can't be turned off until the new year.
- feat: **Saves are checked before they are committed.** The server runs
  `hledger check -s` on the journal before every save from the phone and the
  inbox. An entry that would break the reports (an undeclared account, an
  unbalanced transaction) is refused with hledger's reason shown under the
  preview, and nothing is committed. Fix the entry and save again.
- feat: **Save only once.** Retrying a save that showed "Failed to save" but
  actually went through no longer adds a second copy.
- feat: **Year in review.** Swipe the Dashboard charts sideways to move
  between the month and the year. Above them, the month and year are named
  either side of the dots; tap either to switch. The month name is a picker,
  so the month charts can show any past month. The year page shows the year at a glance (income, spent, net saved, savings rate,
  transactions), income and spending by month against their average, what
  was saved each month with a running total, and where the money went by
  category. A finished journal opens on Year; a journal spanning several
  years gets a year picker.
- feat: **Clearer amounts on the Transactions page.** Money in is green with a
  `+`, spending has a `−`, and transfers are muted with no sign.
- fix: **Split transactions show the full amount.** Transactions with several
  expense lines (e.g. fuel + car wash + registration) now show their sum on the
  Transactions page and in the search total, not just the first line.
- fix: **Toasts swipe down only.** The toast no longer moves sideways or
  diagonally; it stays centred and only a pull or flick down dismisses it.
- fix: **Past-year and multi-year journals work.** The Dashboard, Transactions
  and Balance drill-down follow the viewed journal's dates instead of today's.
  A finished journal opens on its last month, its charts and heatmap show that
  year, and the month picker lists every month the journal has, across years.
  The Spending Pace card is hidden for a finished journal. New
  `GET /journal-span` endpoint.
- fix: **Heatmap includes today.** The daily totals range ended the day
  before the requested end date.
- fix: **Switching journals no longer shows the old journal's months** in
  Transactions or the Balance drill-down.

## [1.12] - 2026-11-11

Undo the last save, a banner when the server is down, a launch screen, and small fixes.

- feat: **Swipe the Undo toast away.** A toast with a button, such as Undo,
  can be swiped down or sideways to dismiss it when it covers something.
  A tap on its button still works as before. Plain toasts let taps pass
  through, so they need no gesture.
- feat: **Undo the last save.** After saving a transaction or posting an
  inbox item, the toast shows Undo for 8 seconds. Undo reverts that commit
  on the server and pushes, and an inbox post goes back to the inbox. The
  server refuses once anything else has been written, so Undo can never
  remove later work. A merchant rule saved with an inbox post is now saved
  before the post, so the post stays undoable.
- feat: **iOS launch screen.** The home-screen app opens on the `h.` icon with a splash screen rather than blank white loading screen.  
- feat: **"Can't reach the server" banner.** When the phone is online but
  the API isn't answering, an amber banner says so, with the last sync time,
  instead of the app quietly showing old numbers. The red "You are offline"
  banner still wins when the phone has no network. Any `/api/*` response
  updates the state, and while the server is down the app checks
  `/api/health` every minute and on returning to the app, so the banner
  clears by itself. A failed Sync now says "can't reach the server" instead
  of a JSON parse error.
- fix: **The Worker returns a real error when the API is unreachable.** It
  answered 200 with an error body, so the app couldn't tell a dead server
  from a reply. It now returns 502, or 504 after 15 seconds with no answer
  from a hung tunnel.
- fix: **Montserrat works offline.** The font now ships with the app instead
  of loading from Google, so the service worker caches it with the other
  assets and Google no longer gets a request on each load. Weight 700 is now
  a real bold rather than one the browser fakes.
- fix: **Phone commits name the transaction.** Entries saved from the add
  sheet were all committed as `add: transaction unknown`. The commit now
  takes the date and description from the entry's first line, as in
  `add: Coffee 2026-01-05`.
- fix: **The bearer token is compared in constant time** (`hmac.compare_digest`).
- fix: **Transactions footer says "Tap a row for details"**, which is what a
  tap does, and a month-loop branch that never changed anything is gone.

## [1.11] - 2026-10-28

Faster startup, fixes to the add form, and query strings kept out of the logs.

- perf: **Faster startup.** The JS needed for first paint drops from 672 kB
  to 296 kB (201 kB to 91 kB gzipped). The dashboard charts load in their own
  chunk after the heatmap and summary, React sits in a vendor chunk that
  survives app-code deploys, and the service worker serves the content-hashed
  files from its cache without a network round trip. The HTML stays
  network-first, so a deploy is still picked up on the next open. The font
  origins are preconnected.
- fix: **"Today" in the add sheet is today's local date.** The date was built
  with `toISOString()`, which is UTC, so in the evening "Today" saved
  tomorrow's date and "Yesterday" saved today. The heatmap's day keys use the
  same local-date helper.
- feat: **Heatmap day transactions open in the detail sheet**, and the day list
  masks income amounts in privacy mode.
- fix: **Logs no longer record query strings.** `/lookup?description=…` and
  `/search?q=…` carry payees and search terms. The Worker's observability
  logs now redact the query string, and the API's access log keeps the
  method, path and status but drops everything after the `?`.
- fix: **The add form's account list no longer covers Continue.** A pre-filled
  account step opened its list of choices on top of the Continue button, so
  a single tap couldn't advance. A filled-in step
  now shows its answer with Continue free; tapping the field opens the
  choices, picking one moves to the next step, and the list closes when the
  field loses focus. The description step's list closes on blur too.
- fix: **The add form's suggestion lists scroll again.** Items picked on the
  first touch, so starting to scroll an account list picked the account
  under your finger and moved on to the next step. Items now pick on a tap
  only, and scrolling the list no longer drags the sheet behind it.
- feat: **`api/update-server.sh` updates the API on the server in one command.**
  Run it on the server after a merge: it fast-forwards `main`, installs
  requirements only if they changed, restarts the service only if something
  under `api/` changed, and polls
  `/health`. On failure it prints recent service logs and the command to go
  back to the previous commit. It refuses to run off `main` or with local
  changes.

## [1.10] - 2026-10-01

Envelope reconciliation: the envelope total stops drifting away from hledger,
and when it does differ, the app shows which transactions make up the gap.

- **Envelope scan measures what actually left or arrived.** A pending item's
  amount is now the transaction's net change to assets plus liabilities, the
  same figure the "vs hledger" indicator compares against. Transactions with
  more than one expense posting are no longer under-counted, a refund is
  offered as money back into its expense's envelope instead of a second
  expense, and moves between your own accounts are skipped instead of waiting
  to be dismissed.
- **Envelope transaction ids no longer depend on where an entry sits in the
  journal.** The id was `date|description|position`, so inserting a
  back-dated entry shifted every later id and brought already-assigned
  transactions back as new, which is how they got assigned twice. Ids are now
  a fingerprint of the entry's date, description, and postings. Existing
  stores migrate on the first scan.
- **Explain the gap.** Tapping the "vs hledger" indicator lists the
  transactions behind the difference, each typed as a duplicate, amount
  mismatch, dismissed, removed from journal, not scanned, or pending. Fix
  records an adjustment linked to the transaction so the item clears, and
  Mark reviewed hides an item until its gap changes. A How to use page in the
  sheet explains each type. Adjustments accept an optional `txn_id`.
- **Swipe to close is more reliable on bottom sheets.** A downward drag now
  counts whenever it starts on the header, or in the body while it is
  scrolled to the top.

## [1.9] - 2026-09-21

Add-transaction presets — the add button opens on a list of common
transaction types that arrive with their accounts, signs, and titles already
decided, so the usual entry is a date and an amount (#20). Also the monthly
income/expenses chart and the inbox preview fix found alongside it.

- **Preset picker on the add sheet.** Regular expense, pay credit card,
  transfer between accounts, receive e-transfer, send e-transfer, plus
  "Something else…" for the original seven-step flow, which is unchanged.
  Every preset takes one positive amount — the account receiving it is always
  the first posting, so the second is its inverse and there is no second
  amount to enter — and every preset still ends at the same editable preview
- **A preset names a transaction shape, never an account.** "Pay credit card"
  is a positive `liabilities:` posting against a negative `assets:` one, and
  the accounts come back from the journal, which already records them. No
  personal account name enters the app repo and every preset works on any
  journal. Titles come from the matched transaction, which is the only way to
  recover wording that no account name contains
- Added `GET /presets`, resolving every preset in one journal scan and
  reporting whether each answer came from history or the stored fallback. A
  description hint separates shapes that collide — a received e-transfer and a
  paycheque are both "asset up, income down", and only the wording tells them
  apart
- Added a `presets.json` sidecar in the journal folder, the fallback for a
  journal too new to infer from. Seeded on journal switch from the journal
  being left, and committed so other devices get the same answer: January
  works because December already answered. Best-effort — a failed seed costs
  a preset its preselected account and never blocks the switch
- Presets with no title template (regular expense, account transfer) ask for
  a description; the e-transfer presets take an optional note alongside the
  name, appended to the title as an hledger inline comment. Where a
  description lookup matches, it preselects the sides the form would otherwise
  ask about, but never overrides a side the preset already resolved
- **Refactor:** one journal-history lookup module (`app/prediction.py`) now
  backs `/lookup`, `/descriptions`, and the preset resolution, which asked the
  same question of the same scan with three different predicates. The inbox
  suggester is the remaining caller and moves onto it next — that is what will
  let its hardcoded account names go
- **Refactor:** one `EntryPreview` component now backs the entry textarea in
  both the add sheet and the inbox review, which had drifted into two
  behaviours
- Fixed the inbox entry preview swallowing the first tap: it sat behind
  `readOnly` and flipped the flag without focusing anything, so the tap
  produced no cursor and no keyboard and read as dead. Unlocking and focusing
  now happen together
- Added a monthly income/expenses chart to the dashboard, above the category
  comparison — one bar per month, switchable between expenses (the default)
  and income, with the YTD total and monthly average beneath it
- Pinned the Worker to its custom domain in `wrangler.jsonc`, and bumped the
  API's pinned dependency versions to what the server runs

## [1.8] - 2026-08-08

Journal switching — pick which journal is active from inside the app, for users
who split their journals by year (or keep a demo journal) — plus the follow-up
fixes for bank alert emails silently landing in the demo journal and the
multi-device desync that caused it to go unnoticed (#4, #15).

- A journal is now a self-contained folder under `JOURNAL_DIR`
  (`2026/2026.journal` + `accounts.journal` / `envelopes.json` / `inbox.json`),
  so multiple journals stay cleanly separated instead of scattering sibling
  files in one directory
- Added `GET /journals` (list selectable journals, flagging the active one) and
  `POST /journals/select` (whitelist-validated switch that seeds a fresh
  journal's envelope/inbox stores before persisting the choice)
- Added a `Settings` section (new gear icon in the header) with a `Config`
  screen; its first field is the active-journal selector. Switching repoints
  every report, transaction search, and the envelopes/inbox to the selected
  journal, clearing and reloading the cached data
- Added `APP_CONFIG_FILE` server env var — a small server-local JSON holding the
  active journal; the existing `JOURNAL_FILE`/... vars remain the fallback used
  before any journal is selected, so existing setups keep working unchanged
- **Email ingest now targets a dedicated `inbox_journal`**, independent of
  whichever journal is active for viewing. Previously ingest reused the same
  pointer as the journal switcher, so browsing the demo journal (or any
  journal) on any device silently redirected all future bank alerts there.
  No default: an unset or invalid `inbox_journal` rejects the alert (it stays
  in Gmail for re-forwarding) instead of guessing, and the demo journal can
  never be picked as the target — enforced both in the picker and at ingest
  time.
- Fixed the merchant-history suggestion and duplicate-detection inside
  `/inbox/ingest`, which still read the *active* journal's transactions
  instead of the ingest journal's — would have silently mined the wrong
  journal's history once ingest and viewing diverged.
- Added a second "Inbox / email journal" selector to Settings → Config.
- Replaced unicode arrow/close/checkmark glyphs with proper SVG icons
  throughout, and dropped the checkmark on Settings radio buttons (the filled
  dot + bold label already show the active selection).
- **Multi-device cache reconcile**: each device now tags its cached
  reports/envelopes/inbox with the journal they belong to, and re-checks the
  server's active journal on boot, on returning to the app (focus/visibility),
  and on every sync. A journal switched on another device now clears the
  stale cache and reloads automatically, with a toast, instead of silently
  rendering another journal's data.

## [1.7] - 2026-08-03

Search results sum + date/category filters — transaction search now summarizes
and narrows what it finds.

- Search results show a running **sum and count** of the matched transactions
- Added **date-range and category (account) filters** to search, pushed down
  into `hledger` itself (via `-p` / `acct:`) so the query only parses the
  already-narrowed subset instead of filtering in the app
- Tucked the filter controls behind a filter button to keep the search bar clean

## [1.6] - 2026-07-12

Bottom-sheet scroll and dismiss fixes — the pop-up sheets now behave correctly
on mobile.

- Fixed sheet content not scrolling: the detail sheet body is now a proper flex
  scroll container (`flex: 1; min-height: 0`), so content taller than the sheet
  scrolls instead of being clipped and unreachable
- Fixed the background scrolling behind an open sheet on iOS: replaced the
  unreliable `body { overflow: hidden }` lock with a shared `useBodyScrollLock`
  hook that pins the body (`position: fixed` with scroll-position restore) and
  is ref-counted across sheets; applied to the add, detail, assign, and inbox
  sheets
- Added scroll-momentum and `overscroll-behavior: contain` to the sheet scroll
  areas so touch scrolling stays inside the sheet
- Swipe-down-to-dismiss on the detail sheet now works reliably as a result of
  the scroll container fix

## [1.5] - 2026-07-06

Chart-of-accounts integration — the app now knows the CoA, not just the
accounts already used in the journal.

- Added `ACCOUNTS_FILE` server env var: when set to the dedicated
  chart-of-accounts journal, `/accounts` serves the declared accounts
  (`hledger accounts --declared`) instead of accounts used in the journal
- Added Accounts tab to Reports: collapsible CoA tree grouped by top-level
  account, same expand/collapse behavior as the Balance view, plus an
  expand-all/collapse-all toggle and account count
- Added editable Category field to the inbox review screen for low/medium
  confidence items: CoA autocomplete with per-token substring matching
  (`food din` → `expenses:food:diningout`), expenses accounts listed first,
  prefilled with the suggestion; the chosen category flows into the posted
  entry, the remember-merchant rule, and the raw edit view
- Fixed README changelog section that referred to a v2 (versioning stays on
  major 1); it now points to this file

## [1.4] - 2026-07-02

Transaction Inbox — semi-automated transaction capture from bank alert
emails. Full write-up in `docs/transaction-inbox.md`.

- Added email handler to the Worker: Cloudflare Email Routing delivers bank
  alerts (Gmail filter auto-forward), postal-mime parses them, and the alert
  is staged via the new FastAPI ingest endpoint using the existing injected
  auth (no bypass rules, no new secrets)
- Added FastAPI inbox endpoints: ingest, list, count, post, dismiss, backed
  by inbox.json in the journal repo (committed like envelopes)
- Added suggestion engine: merchant rules, history matching (exact and token
  overlap) against the journal, card_map for the funding account, with
  high/medium/low confidence
- Added three-layer dedup (message id, pending items, journal) and a live
  "already in journal" check for transactions entered manually elsewhere
- Added InboxSheet UI (list + review with editable entry preview,
  Post/Edit/Dismiss) and a header inbox icon that turns teal when items are
  pending
- Manual forwards from the owner's address are unwrapped and ingested with
  the original alert date — used for testing and backfilling old alerts
- Review screen posting form: Title field (auto-focused and pre-selected for
  non-rule suggestions so your own naming replaces the bank's), optional
  Note field, and the raw bank descriptor auto-preserved as an inline
  comment
- Added "Remember merchant" checkbox + /inbox/rule endpoint — posting can
  save the title and category as a merchant rule so future alerts from that
  merchant arrive at high confidence
- Refreshed CLAUDE.md (removed stale demo-mode references, corrected layout)

## [1.3] - 2026-07-01

Dashboard/report polish pass following the React rewrite.

- Rewrote docs with proper Mermaid diagrams, added system diagram to README, renamed "problem" section to "overview"
- Reworked heatmap labels, GitHub-style layout, and theme color; masked income in balance view
- Changed heatmap color and connected heatmap to sync
- Fixed balance report to be depth-2 and redid heatmap colors
- Fixed balance report to show the sum of sub-accounts
- Updated dashboard graphs and other minor fixes
- Added verse card

## [1.2] - 2026-06-28

Migration of the frontend from vanilla JS to React + Vite, plus the new
dashboard/heatmap feature set.

- Set up React + Vite infrastructure for the migration
- Added React app foundation: types, utils, hooks, views, and shared components
- Added all sheet and modal components; fixed build
- Removed old vanilla JS `index.html`
- Removed demo mode, added privacy toggle
- Masked income in monthly view, restructured to 4-tab layout
- Added monthly drilldown — tap a row to expand transactions
- Added dashboard with heatmap and 3 charts
- Added `/daily-totals` endpoint for the dashboard heatmap
- Heatmap scroll + click, monthly depth-2, unmasked reports, rewrote docs
- Cleaned up repo — removed temp/, stale artefacts, demo scripts
- Heatmap YTD range + teal colors, balance drilldown, removed section label

## [1.1] - 2026-05-06

- Added search feature, demo mode, and updated transactions list
- Updated envelopes feature

## [1.0] - 2026-03-08

Initial tagged release.

- Added local API
- Added initial documentation
- Updated API and added frontend worker
- Added transactions and sync to repo
- Fixed UI/UX of the add-transaction process
- Added PWA features
- Fixed banner and text styling
