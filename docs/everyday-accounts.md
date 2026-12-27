# Everyday Accounts

Everyday accounts are the accounts you spend from and the cards you pay off.
The home tiles and the envelopes count only these. Every other account, such as
savings you don't touch, investments or a loan, shows only in Reports.

This document explains the idea, the rules, what happens in each kind of
situation, and where each part lives in the code. Every amount and account name
below is an example.

## 1. The idea

Think of two piles of money:

| Pile | Holds | Shown in |
|---|---|---|
| **Everyday** | Chequing, credit cards, savings that your envelopes cover | Home tiles, Envelopes, Reports |
| **Everything else** | Investment accounts (TFSA, FHSA, RESP), long-term savings, loans, a mortgage | Reports only |

**Envelopes divide the everyday pile. The other pile is left alone.**

Three things follow from that:

1. **Money sitting in an account that is off never reaches envelopes.** Its
   opening balance, interest and growth are ignored.
2. **Money moving between the two piles does reach envelopes.** Moving money
   out to an account that is off works like spending: you assign it from an
   envelope. Money coming back from one is split across envelopes, like a
   paycheque.
3. **Money moving inside the everyday pile is ignored**, as it always was. A
   card payment from chequing or a move from savings to chequing changes
   nothing in envelopes.

Before this feature, every `assets` and `liabilities` account counted. Opening
a TFSA added its balance to the home screen and put envelopes out of sync by
the same amount.

## 2. What uses the list

| Place | What it shows | Before | After |
|---|---|---|---|
| Home tiles | Everyday cash, Cards owing, Everyday net | Assets, Liabilities, Net Worth, from every account | Everyday accounts only |
| Envelopes header | Envelope total and "in sync" or "±$X vs everyday accounts" | Compared with every assets and liabilities account | Compared with everyday accounts |
| Envelope scan | Which transactions become pending, and for how much | Net change to every assets and liabilities account | Net change to everyday accounts |
| Reconcile sheet | The transactions behind a gap | Same as the scan | Same as the scan |
| Reports, Balance | Every account | Unchanged | Unchanged |
| Dashboard, Year in review | Income and expenses | Unchanged | Unchanged. Transfers between your own accounts were never income or spending |

The third home tile, Everyday net, is cash minus owing. It holds the place
until a better third metric is chosen.

## 3. The list

### 3.1 Where it lives

`everyday_accounts` in the journal folder's `envelopes.json`, next to the
envelopes it protects:

```json
{
  "envelopes": [ ... ],
  "balances": { ... },
  "pending": [ ... ],
  "matched_hledger_txns": [ ... ],
  "history": [ ... ],
  "txn_id_version": 2,
  "everyday_accounts": [
    "assets:chequing",
    "assets:savings",
    "liabilities:card",
    "liabilities:holding"
  ]
}
```

It is stored there, rather than in `app_config.json` or as a tag in the
accounts journal, for three reasons:

- The scan and reconcile already read this file, and every change to it is
  already one git commit.
- Each journal (each year) has its own list, like its own envelopes.
- Changing it from the phone never writes to a journal file.

### 3.2 The matching rule

**An entry covers itself and its sub-accounts. Nothing else.**

| Entry | Account | Counted? | Why |
|---|---|---|---|
| `assets:chequing` | `assets:chequing` | Yes | Same name |
| `assets:chequing` | `assets:chequing:joint` | Yes | Sub-account, after a colon |
| `assets:chequing` | `assets:chequing2` | **No** | Only starts with the same text |
| `liabilities:holding` | `liabilities:holding:sam` | Yes | Sub-account |

In code this is `covers(entry, account)`: `account == entry` or
`account.startsWith(entry + ":")`. A plain "starts with" check would wrongly
count `assets:chequing2`.

### 3.3 Missing, empty and filled

| State of the key | Meaning | What counts |
|---|---|---|
| **Missing** | Not set up yet (an older `envelopes.json`) | Every `assets` and `liabilities` account, exactly as before the feature |
| `[]` | You turned everything off | Nothing. The home tiles show $0 |
| A list | Normal | Only the listed accounts and their sub-accounts |

**The first `GET /envelopes/everyday` fills a missing list.** It writes every
`assets:` and `liabilities:` account that has a transaction, then commits
(`envelopes: set everyday accounts`). The app calls this endpoint whenever it
syncs, so the list is written the first time the app opens after an upgrade.

That first write keeps today's numbers, and it is what makes new accounts start
off. If the list were worked out fresh on every request, an account opened
tomorrow would be included automatically. Once it is written, an account that
isn't on it is off.

Two exceptions keep the fill safe:

- **An empty journal is left unfilled.** If no account has a transaction yet
  (a new year before its opening entry), writing `[]` would turn everything off
  for good. The key stays missing until there is something to fill it with.
- **A bare `assets` or `liabilities` account is never filled in**, even if a
  posting uses it. As an entry it would cover every future account.

The fill is read and written under the git lock, so a write from another device
at the same moment isn't lost.

The scan and reconcile never write the list themselves. If they run before the
first `GET`, a missing list counts the same accounts the fill would write, so
the answer is the same.

### 3.4 What the list may contain

`PUT /envelopes/everyday` checks the account name (`validate` in
`api/app/everyday.py`):

- It must start with `assets:` or `liabilities:`. Anything else is a 422.
- `assets` or `liabilities` on its own is refused (422). It would cover every
  future account and undo the point of the list.
- The name is trimmed. A blank name is a 422. The stored list stays sorted.

## 4. Changing the list

### 4.1 The rule

| Change | Allowed? | Why |
|---|---|---|
| Turn on an account with no transactions | Yes | Nothing has been counted yet, so nothing moves |
| Turn off an account with no transactions | Yes | Same |
| Turn on an account whose transactions were never assigned | Yes, with a note | Transactions not yet scanned will appear in Envelopes on the next scan. See 4.3 |
| **Turn on an account whose transactions are already in envelopes** | **No, 409** | See 4.4 |
| **Turn off an account that has transactions** | **No, 409** | See 4.2 |
| Turn on an account that is already on | Yes, nothing written | No change, so no commit |

"Has transactions" means at least one posting in the active journal.

### 4.2 Why turning off is blocked

Say `assets:savings` holds $3,000 and is covered by envelopes. If it were
turned off mid-year:

- The everyday total would drop by $3,000 while the envelopes still hold it.
  The header would read "+$3,000 vs everyday accounts".
- Old transfers between savings and chequing, which the scan skipped because
  they moved nothing, would now count as money in and out. They were never
  recorded as seen, so they would all come back as pending on the next scan.

Fixing both automatically means rewriting envelope history in one commit. That
is possible, but it is the largest and riskiest part of the feature, and it
would rarely be used. So the API refuses, and the Settings page shows the
account as locked: "Has transactions. Can be turned off at the new year".

At the new year, a fresh `envelopes.json` starts from the carried balances with
no old transactions, so you can change the list cleanly there (section 8).

The check is `turned_off_with_history(old, new, txns)`: every account with a
posting that was counted under the old list and wouldn't be under the new one.
A missing old list counts everything, so leaving out an account that has
transactions is caught the same way.

### 4.3 Turning on an account that already has transactions

This is allowed because the usual reason is a mistake in order: you opened a
second chequing account and used it before turning it on. The fix is in
[case C7](#c7-a-second-chequing-account).

For an old account with a long history, turning it on brings every unscanned
transaction into Envelopes and moves the everyday total by its balance. The
Settings page warns: "Has transactions. Any not scanned yet will show in
Envelopes".

### 4.4 Why turning on is blocked once transfers are assigned

Say the TFSA is off and "Transfer to TFSA", $1,000 out of savings, was scanned
and assigned from the Savings envelope. The envelopes recorded -$1,000 for it.

If the TFSA were turned on, that transfer would move money between two counted
accounts, so its liquid delta would become 0. The envelopes would still hold
the -$1,000, a $1,000 gap. And the TFSA, now on with transactions, couldn't be
turned off again (4.2).

So the API refuses: "Transfers with `assets:invest:tfsa` are already in your
envelopes, so it can't be turned on until the new year."

The check, `_newly_counted_with_assignments`, looks at every transaction that
touches an account the new list would start counting. If envelope history
recorded a non-zero amount for any of them, the change is refused.

**Dismissed transactions don't block.** A dismissed item recorded $0, which
stays right after the switch. That's what makes the recovery in
[case C7](#c7-a-second-chequing-account) work.

### 4.5 Pending items are measured again

Every change re-measures the pending items under the new list
(`_repriced_pending`):

- An item that no longer moves everyday money is removed. For example, a
  pending transfer to a second chequing account disappears when that account is
  turned on.
- An item whose amount changed gets the new amount, type and suggestion.
- An item whose transaction is no longer in the journal is kept as it is.

Without this, assigning a pending item measured under the old list would open
a gap.

### 4.6 One change at a time

`PUT` takes one account and on or off, not the whole list. The server applies
the change to the list it has (`with_account`). A phone that last synced
before another change can't undo it by sending an old copy of the list.

## 5. How each piece works

### 5.1 One number drives everything: the liquid delta

Every transaction has a **liquid delta**: the sum of its postings to everyday
accounts.

```python
def _liquid_delta(txn, everyday=None):
    total = 0.0
    for posting in txn["tpostings"]:
        if is_everyday(posting["paccount"], everyday):
            total += amount_of(posting)
    return round(total, 2)
```

- **Positive:** money arrived in the everyday pile.
- **Negative:** money left it.
- **Zero:** nothing arrived or left. Either the money moved inside the pile
  (a card payment) or it never touched it (an investment account's growth).

The scan, the reconcile sheet and the envelopes header all derive from this
same number, with the same list. That is why a fully assigned scan can never
drift out of sync: envelopes are moved by exactly the liquid delta of each
transaction, and the header compares them with the sum of all liquid deltas.

The home tile totals come from the same postings, split by root: everyday
`assets:` postings add up to **cash**, and everyday `liabilities:` postings,
negated, to **owing**. Cash minus owing equals the sum of all liquid deltas,
which is what the header compares the envelope total with.

### 5.2 The scan

```mermaid
flowchart TD
    A[Transaction from hledger print] --> B{Already matched or pending?}
    B -- yes --> Z[Skip]
    B -- no --> C[Liquid delta with the everyday list]
    C --> D{Zero?}
    D -- yes --> Z2[Skip. Not recorded as seen]
    D -- no --> E{Positive?}
    E -- yes --> F[Pending inflow]
    E -- no --> G[Pending outflow, with a suggested envelope if it has an expense account]
```

A skipped zero-delta transaction is not recorded as seen. That costs nothing
while the list stays the same, and is the reason turning an account off is
blocked (4.2).

### 5.3 Pending kinds and the assign sheet

A pending inflow is one of three kinds, worked out in the browser by
`pendingKind` in `utils/everyday.ts`:

| Kind | How it's recognised | Sheet title | Prefilled split |
|---|---|---|---|
| Income | Has an `income:` posting | Allocate income | Your income defaults (tithe, savings, rest) |
| Refund | Has a suggested envelope (an expense account went negative) | Assign refund | All of it to that envelope |
| **Money in** | Neither. Money came back from an account that is off | **Money in** | Nothing. You choose |

Money in gets no income defaults on purpose: a TFSA withdrawal isn't income, so
taking a tithe or a savings share from it would be wrong. The pending list shows
the kind as a badge (`income`, `refund`, `money in`).

Outflows are unchanged: they show as `expense` or `suggested`, and are assigned
from an envelope.

### 5.4 The Settings page

Settings, Everyday accounts lists one row per account, built by `everydayRows`
in `utils/everyday.ts` from three sources:

- the declared accounts (`/api/accounts`), so a new account appears as soon as
  it is declared, before it has any transactions;
- `used_accounts` from the API, the accounts with transactions;
- the list itself.

Only `assets:` and `liabilities:` names are shown. Each row has a switch and,
when it applies, one note:

| Row state | Switch | Note |
|---|---|---|
| Off, no transactions | Works | none |
| On, no transactions | Works | none |
| Off, has transactions | Works | Has transactions. Any not scanned yet will show in Envelopes |
| On, has transactions | **Disabled** | Has transactions. Can be turned off at the new year |
| On through a parent entry | **Disabled** | On through `liabilities:holding` |

A row that is on through a parent can't be switched on its own, because a
toggle only adds or removes that account's own entry (`withAccount`).

Each switch saves straight away with `PUT /envelopes/everyday`, sending only
that account and on or off. If the API refuses, a toast shows its message and
the switch stays as it was. After a change the app saves the new list in the
browser cache and reloads the envelopes, because pending items may have changed
(4.5).

## 6. Cases

All cases start from the same everyday accounts:

| Account | Balance | Everyday |
|---|---|---|
| `assets:chequing` | $2,400 | On |
| `assets:savings` | $3,000 | On |
| `liabilities:card` | -$600 | On |
| Envelope total | $4,800 | In sync |

Home: Everyday cash $5,400, Cards owing $600, Everyday net $4,800.

Suggested naming: keep investment accounts under one parent, such as
`assets:invest:tfsa`. Reports then groups them, and because the parent is never
on the list, each new one starts off.

### C1. Opening an investment account with money already in it

```
2027-01-02 Opening balance TFSA
    assets:invest:tfsa        $5,000.00
    equity:opening
```

- Liquid delta: **0**. Neither posting is to an everyday account.
- Home, Envelopes: unchanged, still in sync.
- Reports: a new `assets:invest:tfsa` row with $5,000.

Without this feature the home screen would jump by $5,000 and Envelopes would
read "-$5,000 vs hledger".

**Why not an envelope for the TFSA?** Envelopes divide money you can spend. A
TFSA envelope would hold $5,000 that the everyday accounts don't, so the header
could never be in sync, unless the TFSA were turned on, which puts it back on
the home screen.

### C2. Moving money into it

```
2027-01-15 Transfer to TFSA
    assets:invest:tfsa        $1,000.00
    assets:savings
```

- Liquid delta: **-1,000** (savings went down, the TFSA isn't counted).
- Home: Everyday cash $5,400 → $4,400.
- Envelopes, after a scan: pending outflow "Transfer to TFSA", $1,000, badge
  `expense`, no suggestion. Assign it from Savings, and the total drops to
  $3,800, in sync.
- Transactions page: a muted transfer row with no sign.
- Dashboard and Year in review: unchanged. The money was counted as saved when
  it was earned.

### C3. Taking money out of it

```
2027-03-01 TFSA withdrawal
    assets:chequing           $500.00
    assets:invest:tfsa
```

- Liquid delta: **+500**.
- Envelopes, after a scan: pending inflow, badge `money in`. The sheet is titled
  Money in, with nothing prefilled. Put it where it belongs, often back into
  Savings.
- Dashboard: unchanged. A withdrawal isn't income.

### C4. Interest or growth inside it

```
2027-03-31 TFSA interest
    assets:invest:tfsa        $20.00
    income:interest
```

- Liquid delta: **0**. Envelopes see nothing until the money is moved out.
- Dashboard and Year in review: income +$20, which is correct.

**Record investments at cost.** If market growth were posted to an income
account every month, it would inflate income on the Dashboard and in Year in
review, and a bad month would show as negative income. hledger's own way to
track market value is units with price directives (`10 XEQT @ $30`, `P` lines,
`hledger bal -V`). The app doesn't show market value yet.

### C5. FHSA, RESP and other registered accounts

These work exactly like C1 to C4. Two notes:

- **A government grant into an RESP** you own (`assets:invest:resp` /
  `income:resp:grant`) shows as income on the Dashboard. It is real money in,
  so that is the default.
- **An RESP someone else holds for you** isn't your account. When a payment
  reaches your chequing, it is ordinary income (`income:resp`) and is scanned
  and allocated like any other.

Contribution room isn't tracked.

### C6. A big purchase partly from an account that is off

```
2030-06-01 House purchase
    assets:house              $400,000.00
    assets:invest:fhsa        $-40,000.00
    liabilities:mortgage      $-320,000.00
    assets:savings            $-40,000.00
```

- Liquid delta: **-40,000**. Only the savings part is everyday money.
- Envelopes: one pending outflow of $40,000, assigned from the envelope you
  saved it in.
- The FHSA, the house and the mortgage are all off and never reach envelopes.

### C7. A second chequing account

You want this one **on**, but new accounts start off.

**Right order:**

1. Declare it, for example `account assets:chequing2`.
2. Turn it on in Settings, Everyday accounts. It is listed as soon as it is
   declared.
3. Move money into it.

From the phone, steps 1 and 2 happen in one go: save the first entry that uses
the new account, and the add sheet offers **Declare & Save** with an **Everyday
account** switch. Turn the switch on, and the account counts from that first
entry.

The transfer from the old chequing then has a liquid delta of **0**, so
Envelopes see nothing and the home tiles don't change. Spending from the new
account is scanned like spending from the old one.

**If you forget step 2 and scan:** the transfer shows as a pending outflow,
because the money left an everyday account for one that is off. Turn the
account on: the pending transfer no longer moves everyday money, so it is
removed (4.5). Its other transactions, such as purchases, weren't recorded as
seen, so the next scan picks them up correctly.

If you dismissed the transfer first, that works too: a dismissed item recorded
$0, so turning the account on is still allowed (4.4). If you **assigned** it,
turning the account on is refused, because the envelopes already moved $500
for it.

`assets:chequing2` is its own row. It is not covered by `assets:chequing`
(section 3.2).

### C8. A new credit card

Turn it on **before the first purchase.**

| Card is | A $50 grocery purchase | Paying the card from chequing |
|---|---|---|
| On | Pending outflow, suggested Groceries. As before | Liquid delta 0. Nothing to do |
| Off | Liquid delta 0. **Never reaches envelopes** | Pending outflow for the whole payment, with no category |

If a card was used while off, its purchases were skipped without being recorded,
so turning it on brings them into the next scan. If a payment to it was already
assigned, turning it on is refused (4.4).

### C9. A loan, line of credit or mortgage

Usually **off**.

```
2027-02-01 Student loan payment
    liabilities:loan:student  $300.00
    assets:chequing
```

- Payment: liquid delta **-300**. Assign it from a loan envelope.
- Interest charged to the loan (`expenses:interest` / the loan): liquid delta
  **0**. The Dashboard shows the interest as an expense.
- Cards owing doesn't include the loan.

A line of credit you spend from day to day is the exception. Treat it like a
card and turn it on.

### C10. Money held for someone else

You receive $3,000 to hold for someone and keep it in savings:

```
2027-04-01 Holding for Sam
    assets:savings             $3,000.00
    liabilities:holding:sam
```

- With both accounts on: liquid delta **0**. Correct: the money isn't yours to
  divide.
- With savings on and the holding account off: liquid delta **+3,000**, and it
  would look like $3,000 of new money.

**A debt follows the money.** If the account holding it is on, the holding
account must be on too. Name these accounts `liabilities:holding:<name>` and put
`liabilities:holding` on the list once, so every future holding account is
covered.

### C11. Turning off an account that has transactions

Refused with 409. See section 4.2. Change it when the new year's
`envelopes.json` is created.

### Summary

| Account | Usually | Money in from everyday | Money back to everyday | Its own interest or growth |
|---|---|---|---|---|
| Investment (C1–C5) | Off | Outflow, assign from an envelope | Money in, split it | Ignored by envelopes |
| Second chequing (C7) | On | Nothing to do | Nothing to do | Interest is income, scanned |
| Credit card (C8) | On | Purchases scanned as before | Payment: nothing | Interest is an expense, scanned |
| Loan, mortgage (C9) | Off | Payment: assign from an envelope | Rare | Ignored by envelopes |
| Holding (C10) | On | Nothing to assign | Nothing to assign | none |

## 7. API

Both endpoints use bearer authentication and are reached through the Worker as
`/api/envelopes/everyday`.

### GET /envelopes/everyday

Returns the list and its totals. Writes the list first if it is missing
(section 3.3).

```json
{
  "accounts": ["assets:chequing", "assets:savings", "liabilities:card"],
  "cash": 5400.0,
  "owing": 600.0,
  "used_accounts": ["assets:chequing", "assets:invest:tfsa", "assets:savings", "liabilities:card"]
}
```

| Field | Meaning |
|---|---|
| `accounts` | The list as stored |
| `cash` | Sum of postings to everyday `assets:` accounts |
| `owing` | Sum of postings to everyday `liabilities:` accounts, as a positive amount owed |
| `used_accounts` | Every `assets:` and `liabilities:` account with a posting in this journal, on or off |

### PUT /envelopes/everyday

```json
{ "account": "assets:chequing2", "on": true }
```

Turns one account on or off in the stored list (filling it first if it is
missing), re-measures pending items, commits
(`envelopes: everyday assets:chequing2 on`) and returns the same shape as GET.
If the list wouldn't change, it returns 200 without writing.

| Status | When |
|---|---|
| 200 | Saved, or already that way |
| 409 | Turning off an account with transactions (4.2), or turning on one whose transactions are already in envelopes (4.4). The message names the account |
| 422 | A blank name, a name outside `assets:` or `liabilities:`, a top-level name alone, or a missing field |
| 503 | The journal has no envelope data file |

## 8. The new year

Each year's `envelopes.json` carries its own list. When you create the next
year's file from the old one, **copy `everyday_accounts` across** with the
envelope tree and balances.

If it is left out, the key is missing in the new file, so every `assets` and
`liabilities` account counts again. The first sync then writes a list that
includes every account with an opening balance, investment accounts too, and
the home tiles and envelope sync include them.

### Changing the list at the new year

The new year is the time to change an account that has history. The copied
envelope balances still match the old list, so each change needs one envelope
adjustment to stay in sync:

| Change | In `everyday_accounts` | Then in the app |
|---|---|---|
| Turn an account off | Remove it before the app first opens the new year | Adjust the envelope that held that money **down** by the account's opening balance |
| Turn an account on | Add it before the app first opens the new year | Adjust an envelope **up** by the account's opening balance, or split it across envelopes |

For example, a loan to a friend of $800 that was everyday in 2026 and is off
in 2027: remove `assets:loan:<name>` from the copied list, then take $800 out
of the envelope it sat in. Envelopes then reads "in sync".

The opening entry itself is already marked as seen, so a scan doesn't bring
it back.

## 9. Code map

| File | Responsibility |
|---|---|
| `api/app/everyday.py` | The rules: `covers`, `is_everyday`, `used_accounts`, `validate`, `with_account`, `turned_off_with_history`. No I/O |
| `api/app/routers/envelopes.py` | `_liquid_delta` takes the list. The scan and `_reconcile` pass it. `_pending_entry` (shared by the scan and PUT), `_newly_counted_with_assignments`, `_repriced_pending`, `_everyday_summary`, `GET` and `PUT /envelopes/everyday` |
| `api/app/models.py` | `EverydayChange`, the PUT body |
| `hledger-worker/src/frontend/utils/everyday.ts` | The browser side: `covers` (same rule as the API, for display), `everydayRows`, `pendingKind` |
| `hledger-worker/src/frontend/App.tsx` | `loadEveryday` on every sync, kept in the app cache as `everyday`. `handleEverydayChange` saves the cache and reloads envelopes after a change |
| `hledger-worker/src/frontend/components/SummaryCards.tsx` | The three home tiles, from `cash` and `owing` |
| `hledger-worker/src/frontend/components/views/EnvelopesView.tsx` | Header sync state from `cash - owing`, pending badges |
| `hledger-worker/src/frontend/components/sheets/SettingsSheet.tsx` | The Everyday accounts row on the Settings menu |
| `hledger-worker/src/frontend/components/sheets/EverydayAccountsSection.tsx` | The page of switches |
| `hledger-worker/src/frontend/components/sheets/AssignSheet.tsx` | Title, prefill and wording per pending kind |

The totals are added up once, on the server. The browser only shows them, so the
home tiles, the header and the scan can't disagree. The browser's `covers` copy
is used only to draw the Settings rows.

## 10. Tests

| File | Covers |
|---|---|
| `api/tests/test_everyday.py` | The matching rule, including `chequing2`; missing and empty lists; validation; the turn-off guard; liquid delta for C1 and C2; the first GET writing once, a later account starting off, an empty journal left unfilled, a bare `assets` left out; totals; PUT one change, keeping another device's change, no commit when unchanged, the turn-on guard and the dismissed-transfer exception, pending dropped and re-amounted; 409, 422; auth and 503; scan and reconcile using the list |
| `api/tests/test_helpers.py` | `_liquid_delta` with no list, the behaviour before the feature |
| `hledger-worker/tests/everyday.test.ts` | Settings rows (on, locked, through a parent) and `pendingKind` telling income from money in |

```bash
cd api && python -m pytest tests/test_everyday.py
cd hledger-worker && npm test
```

## 11. Limitations

- **Turning off an account with history waits for the new year** (4.2), and so
  does turning on one whose transactions are already in envelopes (4.4).
- **Market value of investments isn't shown.** Record them at cost (C4).
- **A new card or chequing account must be turned on before use** (C7, C8).
  Declaring it from the add sheet asks "Everyday account?" at that moment.
  An account declared on the desktop has to be turned on in Settings.
- **The list is per journal.** Switching to another journal shows that
  journal's list, and a journal with no envelope data file has none.
