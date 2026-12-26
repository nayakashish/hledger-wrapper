import json
from datetime import date, timedelta

from conftest import make_txn


def test_balance_passthrough(client, auth, fake_hledger):
    fake_hledger.output = '{"raw": "fixture"}'
    resp = client.get("/balance", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {"raw": '{"raw": "fixture"}'}
    assert fake_hledger.calls[0][0] == "balance"


def test_income_statement_passthrough(client, auth, fake_hledger):
    resp = client.get("/is", headers=auth)
    assert resp.status_code == 200
    assert fake_hledger.calls[0][0] == "is"


def test_monthly_uses_depth_2(client, auth, fake_hledger):
    client.get("/monthly", headers=auth)
    assert "--depth" in fake_hledger.calls[0]
    assert "2" in fake_hledger.calls[0]


def test_monthly_detail_no_depth_limit(client, auth, fake_hledger):
    client.get("/monthly-detail", headers=auth)
    assert "--depth" not in fake_hledger.calls[0]


def test_transactions_default_month_is_current_for_live_journal(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    resp = client.get("/transactions", headers=auth)
    assert resp.status_code == 200
    today = date.today()
    date_filter = fake_hledger.calls[-1][fake_hledger.calls[-1].index("-p") + 1]
    assert date_filter.startswith(f"{today.year}-{today.month:02d}-01..")


def test_transactions_default_month_is_last_month_of_finished_journal(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2020-02-10", "Rent", [("expenses:housing", 1000), ("assets:chequing", -1000)]),
        make_txn("2020-11-20", "Coffee", [("expenses:food", 5), ("assets:chequing", -5)]),
    ])
    client.get("/transactions", headers=auth)
    date_filter = fake_hledger.calls[-1][fake_hledger.calls[-1].index("-p") + 1]
    assert date_filter == "2020-11-01..2020-12-01"


def test_transactions_explicit_month(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-03-05", "Rent", [("expenses:housing", 1000), ("assets:chequing", -1000)])])
    resp = client.get("/transactions", params={"month": "2026-03"}, headers=auth)
    assert resp.status_code == 200
    date_filter = fake_hledger.calls[0][fake_hledger.calls[0].index("-p") + 1]
    assert date_filter == "2026-03-01..2026-04-01"


def test_transactions_december_rolls_to_next_year(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/transactions", params={"month": "2026-12"}, headers=auth)
    date_filter = fake_hledger.calls[0][fake_hledger.calls[0].index("-p") + 1]
    assert date_filter == "2026-12-01..2027-01-01"


def test_transactions_malformed_month_400(client, auth, fake_hledger):
    resp = client.get("/transactions", params={"month": "not-a-month"}, headers=auth)
    assert resp.status_code == 400


def test_transactions_malformed_hledger_output_passthrough(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/transactions", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {"raw": "not valid json"}


def test_transactions_ordered_most_recent_first(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2026-03-01", "First", [("expenses:misc", 1), ("assets:chequing", -1)]),
        make_txn("2026-03-02", "Second", [("expenses:misc", 1), ("assets:chequing", -1)]),
    ])
    resp = client.get("/transactions", params={"month": "2026-03"}, headers=auth)
    txns = json.loads(resp.json()["raw"])
    assert [t["tdescription"] for t in txns] == ["Second", "First"]


def test_search_empty_query_returns_empty(client, auth, fake_hledger):
    resp = client.get("/search", params={"q": "  "}, headers=auth)
    assert json.loads(resp.json()["raw"]) == []


def test_search_no_filters_returns_empty_without_hledger_call(client, auth, fake_hledger):
    resp = client.get("/search", headers=auth)
    assert json.loads(resp.json()["raw"]) == []
    assert fake_hledger.calls == []


def test_search_account_filter_pushed_to_hledger_as_acct_query(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-01-05", "Vacation Flight", [("expenses:vacation:a", 500), ("assets:chequing", -500)])])
    resp = client.get("/search", params={"account": ["vacation"]}, headers=auth)
    assert json.loads(resp.json()["raw"])[0]["tdescription"] == "Vacation Flight"
    assert "acct:vacation" in fake_hledger.calls[0]


def test_search_multiple_accounts_ored(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/search", params={"account": ["vacation", "food"]}, headers=auth)
    assert "acct:vacation" in fake_hledger.calls[0]
    assert "acct:food" in fake_hledger.calls[0]


def test_search_account_regex_special_chars_escaped(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/search", params={"account": ["vacation (a)"]}, headers=auth)
    assert "acct:vacation\\ \\(a\\)" in fake_hledger.calls[0]


def test_search_date_range_uses_hledger_p_flag(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/search", params={"from_date": "2026-02-01", "to_date": "2026-03-01"}, headers=auth)
    call = fake_hledger.calls[0]
    assert "-p" in call
    assert call[call.index("-p") + 1] == "2026-02-01..2026-03-01"


def test_search_period_shortcut_overrides_date_range(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/search", params={"period": "thismonth", "from_date": "2026-02-01"}, headers=auth)
    call = fake_hledger.calls[0]
    assert "-p" in call
    assert call[call.index("-p") + 1] == "thismonth"


def test_search_account_and_date_combine_with_text_query(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-02-03", "Vacation Hotel", [("expenses:vacation:a", 300), ("assets:chequing", -300)])])
    resp = client.get(
        "/search",
        params={"q": "hotel", "account": ["vacation"], "from_date": "2026-02-01", "to_date": "2026-03-01"},
        headers=auth,
    )
    matches = json.loads(resp.json()["raw"])
    assert [t["tdescription"] for t in matches] == ["Vacation Hotel"]
    call = fake_hledger.calls[0]
    assert "acct:vacation" in call
    assert "-p" in call


def test_search_matches_comment_text(client, auth, fake_hledger):
    txn = make_txn("2026-01-05", "Vacation Flight", [("expenses:vacation:a", 500), ("assets:chequing", -500)])
    txn["tcomment"] = "had a great time"
    fake_hledger.set_txns([txn])
    resp = client.get("/search", params={"q": "great time"}, headers=auth)
    matches = json.loads(resp.json()["raw"])
    assert [t["tdescription"] for t in matches] == ["Vacation Flight"]


def test_search_malformed_hledger_output_returns_empty(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/search", params={"q": "coffee"}, headers=auth)
    assert resp.status_code == 200
    assert json.loads(resp.json()["raw"]) == []


def test_search_no_matches_returns_empty(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)])])
    resp = client.get("/search", params={"q": "zzz-nomatch"}, headers=auth)
    assert json.loads(resp.json()["raw"]) == []


def test_search_matches_description_substring(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2026-01-01", "Coffee Shop", [("expenses:food:diningout", 5), ("assets:chequing", -5)]),
        make_txn("2026-01-02", "Groceries", [("expenses:food:groceries", 20), ("assets:chequing", -20)]),
    ])
    resp = client.get("/search", params={"q": "coffee"}, headers=auth)
    matches = json.loads(resp.json()["raw"])
    assert len(matches) == 1
    assert matches[0]["tdescription"] == "Coffee Shop"


def test_search_matches_account_name(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-01-01", "Something", [("expenses:food:diningout", 5), ("assets:chequing", -5)])])
    resp = client.get("/search", params={"q": "diningout"}, headers=auth)
    assert len(json.loads(resp.json()["raw"])) == 1


def test_accounts_declared_when_accounts_file_set(client, auth, fake_hledger, monkeypatch, env):
    monkeypatch.setenv("ACCOUNTS_FILE", str(env["accounts_file"]))
    fake_hledger.accounts_output = "expenses:food:groceries\n  \nexpenses:food:diningout\n"
    resp = client.get("/accounts", headers=auth)
    assert resp.json() == {"accounts": ["expenses:food:groceries", "expenses:food:diningout"]}
    assert fake_hledger.calls[0] == ("accounts", "--declared")


def test_accounts_fallback_to_journal_accounts(client, auth, fake_hledger):
    fake_hledger.accounts_output = "assets:chequing\n"
    resp = client.get("/accounts", headers=auth)
    assert resp.json() == {"accounts": ["assets:chequing"]}
    assert fake_hledger.calls[0] == ("accounts",)


def test_daily_totals_aggregates_counts_and_totals(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2026-01-05", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)]),
        make_txn("2026-01-05", "Snack", [("expenses:food:diningout", 3), ("assets:chequing", -3)]),
    ])
    resp = client.get("/daily-totals", params={"from_date": "2026-01-01"}, headers=auth)
    result = resp.json()
    assert result == [{"date": "2026-01-05", "count": 2, "total": 16.0}]


def test_daily_totals_default_range_is_jan_1_to_today_inclusive(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    resp = client.get("/daily-totals", headers=auth)
    assert resp.status_code == 200
    today = date.today()
    date_filter = fake_hledger.calls[-1][fake_hledger.calls[-1].index("-p") + 1]
    assert date_filter == f"{today.year}-01-01..{(today + timedelta(days=1)).isoformat()}"


def test_daily_totals_default_range_for_finished_journal(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2020-06-15", "Coffee", [("expenses:food", 5), ("assets:chequing", -5)])])
    client.get("/daily-totals", headers=auth)
    date_filter = fake_hledger.calls[-1][fake_hledger.calls[-1].index("-p") + 1]
    assert date_filter == "2020-01-01..2020-06-16"


def test_daily_totals_explicit_range_includes_end_date(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    client.get("/daily-totals", params={"from_date": "2024-01-01", "to_date": "2025-12-31"}, headers=auth)
    assert len(fake_hledger.calls) == 1  # no span lookup when both ends are given
    date_filter = fake_hledger.calls[0][fake_hledger.calls[0].index("-p") + 1]
    assert date_filter == "2024-01-01..2026-01-01"


def test_daily_totals_malformed_to_date_falls_back_to_default(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    resp = client.get("/daily-totals", params={"from_date": "2024-01-01", "to_date": "nope"}, headers=auth)
    assert resp.status_code == 200
    date_filter = fake_hledger.calls[-1][fake_hledger.calls[-1].index("-p") + 1]
    assert date_filter == f"2024-01-01..{(date.today() + timedelta(days=1)).isoformat()}"


def test_daily_totals_malformed_hledger_output_returns_empty_list(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/daily-totals", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == []


def test_journal_span_live_journal(client, auth, fake_hledger):
    today = date.today()
    fake_hledger.set_txns([
        make_txn(f"{today.year}-01-01", "Opening", [("assets:chequing", 100), ("equity:opening", -100)]),
        make_txn(today.isoformat(), "Coffee", [("expenses:food", 5), ("assets:chequing", -5)]),
    ])
    resp = client.get("/journal-span", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {
        "first": f"{today.year}-01-01",
        "last": today.isoformat(),
        "ref_date": today.isoformat(),
        "live": True,
    }


def test_journal_span_finished_journal_uses_last_date(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2020-12-30", "Late", [("expenses:food", 5), ("assets:chequing", -5)]),
        make_txn("2020-01-03", "Early", [("expenses:food", 5), ("assets:chequing", -5)]),
    ])
    resp = client.get("/journal-span", headers=auth)
    assert resp.json() == {"first": "2020-01-03", "last": "2020-12-30", "ref_date": "2020-12-30", "live": False}


def test_journal_span_empty_journal_falls_back_to_today(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    resp = client.get("/journal-span", headers=auth)
    assert resp.json() == {"first": None, "last": None, "ref_date": date.today().isoformat(), "live": True}


def test_journal_span_malformed_hledger_output_falls_back_to_today(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/journal-span", headers=auth)
    assert resp.status_code == 200
    assert resp.json()["first"] is None
    assert resp.json()["live"] is True


def test_journal_span_without_credentials_403(client, fake_hledger):
    resp = client.get("/journal-span")
    assert resp.status_code == 403


def test_reference_date_rule():
    from app.routers.reports import _reference_date
    first, last = date(2026, 1, 2), date(2026, 11, 28)
    # Early in a month with no entries yet: still live.
    assert _reference_date(first, last, date(2026, 12, 2)) == (date(2026, 12, 2), True)
    # The next year: finished, viewed as of its last entry.
    assert _reference_date(first, last, date(2027, 1, 5)) == (last, False)
    # Before the journal starts (a new year's journal made early): not live.
    assert _reference_date(first, last, date(2025, 12, 20)) == (last, False)
    # A journal spanning several years is live through its last year.
    assert _reference_date(date(2024, 1, 1), last, date(2026, 6, 1)) == (date(2026, 6, 1), True)
