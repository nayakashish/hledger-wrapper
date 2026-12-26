"""Pure-function tests — no mocking, no HTTP, highest value per line."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.hledger import _check_message, check_journal, extract_amount
from app.routers.envelopes import _is_refund, _liquid_delta, _suggest_envelope, _txn_id, _txn_ids
from app.routers.inbox import (
    _clean_merchant,
    _find_journal_match,
    _history_match,
    _merchant_tokens,
    _suggest_inbox_posting,
)

from conftest import make_txn


# --- extract_amount --------------------------------------------------------

def test_extract_amount_decimal_form():
    posting = {"pamount": [{"aquantity": {"decimalMantissa": 1250, "decimalPlaces": 2}}]}
    assert extract_amount(posting) == 12.50


def test_extract_amount_plain_form():
    posting = {"pamount": [{"aquantity": 7}]}
    assert extract_amount(posting) == 7.0


def test_extract_amount_no_amounts():
    assert extract_amount({"pamount": []}) == 0.0


# --- _clean_merchant ---------------------------------------------------------

def test_clean_merchant_strips_known_prefix():
    assert _clean_merchant("TST-The Samosa Factory") == "The Samosa Factory"


def test_clean_merchant_strips_trailing_store_number():
    assert _clean_merchant("Walmart #1234") == "Walmart"


def test_clean_merchant_no_prefix_no_number():
    assert _clean_merchant("Corner Store") == "Corner Store"


def test_clean_merchant_falls_back_to_original_if_empty_after_strip():
    assert _clean_merchant("SQ *") == "SQ *"


# --- _merchant_tokens --------------------------------------------------------

def test_merchant_tokens_lowercases_and_splits():
    assert _merchant_tokens("The Samosa Factory!!") == {"the", "samosa", "factory"}


def test_merchant_tokens_drops_short_tokens():
    assert _merchant_tokens("A Co") == set()
    assert _merchant_tokens("A Company") == {"company"}


# --- _history_match -----------------------------------------------------------

def test_history_match_exact():
    txns = [make_txn("2026-01-01", "The Samosa Factory", [("expenses:food:diningout", 10), ("assets:chequing", -10)])]
    result = _history_match("The Samosa Factory", txns)
    assert result == ("The Samosa Factory", "expenses:food:diningout", "history:exact")


def test_history_match_token_overlap():
    txns = [make_txn("2026-01-01", "Samosa Factory Downtown", [("expenses:food:diningout", 10), ("assets:chequing", -10)])]
    result = _history_match("The Samosa Factory", txns)
    assert result[1] == "expenses:food:diningout"
    assert result[2] == "history:tokens"


def test_history_match_none():
    txns = [make_txn("2026-01-01", "Completely Unrelated", [("expenses:food:diningout", 10), ("assets:chequing", -10)])]
    assert _history_match("The Samosa Factory", txns) is None


def test_history_match_ignores_non_expense_postings():
    txns = [make_txn("2026-01-01", "The Samosa Factory", [("assets:chequing", -10), ("liabilities:cc", 10)])]
    assert _history_match("The Samosa Factory", txns) is None


# --- _suggest_inbox_posting ----------------------------------------------------

def test_suggest_inbox_posting_rule_match():
    data = {
        "merchant_rules": [{"pattern": "SAMOSA", "account": "expenses:food:diningout", "description": "Samosa Factory"}],
        "card_map": {"1234": "liabilities:creditcard:CIBC"},
    }
    result = _suggest_inbox_posting("TST-The Samosa Factory", 12.50, "1234", data, [])
    assert result["account1"] == "expenses:food:diningout"
    assert result["description"] == "Samosa Factory"
    assert result["confidence"] == "high"
    assert result["matched_on"] == "rule"


def test_suggest_inbox_posting_history_exact():
    data = {"merchant_rules": [], "card_map": {"1234": "liabilities:creditcard:CIBC"}}
    txns = [make_txn("2026-01-01", "The Samosa Factory", [("expenses:food:diningout", 10), ("assets:chequing", -10)])]
    result = _suggest_inbox_posting("The Samosa Factory", 12.50, "1234", data, txns)
    assert result["account1"] == "expenses:food:diningout"
    assert result["confidence"] == "high"
    assert result["matched_on"] == "history:exact"


def test_suggest_inbox_posting_fallback_low_confidence():
    data = {"merchant_rules": [], "card_map": {"1234": "liabilities:creditcard:CIBC"}}
    result = _suggest_inbox_posting("Some New Place", 5.00, "1234", data, [])
    assert result["account1"] == "expenses:uncategorized"
    assert result["confidence"] == "low"
    assert result["matched_on"] == "fallback"


def test_suggest_inbox_posting_unknown_card_forces_low_confidence():
    data = {
        "merchant_rules": [{"pattern": "SAMOSA", "account": "expenses:food:diningout", "description": "Samosa Factory"}],
        "card_map": {},
    }
    result = _suggest_inbox_posting("The Samosa Factory", 12.50, "9999", data, [])
    assert result["confidence"] == "low"
    assert result["account2"] == "liabilities:creditcard:CIBC"  # INBOX_UNKNOWN_CARD_ACCOUNT


def test_suggest_inbox_posting_amounts_and_signs():
    data = {"merchant_rules": [], "card_map": {}}
    result = _suggest_inbox_posting("Some Place", 5.00, "1234", data, [])
    assert result["amount1"] == 5.00
    assert result["amount2"] == -5.00


# --- _find_journal_match -------------------------------------------------------

def test_find_journal_match_within_window():
    txns = [make_txn("2026-01-05", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)])]
    match = _find_journal_match(txns, 5.00, "2026-01-06")
    assert match == {"date": "2026-01-05", "description": "Coffee"}


def test_find_journal_match_outside_window_rejected():
    txns = [make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)])]
    assert _find_journal_match(txns, 5.00, "2026-01-10") is None


def test_find_journal_match_zero_amount_never_matches():
    txns = [make_txn("2026-01-05", "Zero", [("expenses:misc", 0), ("assets:chequing", 0)])]
    assert _find_journal_match(txns, 0.0, "2026-01-05") is None


# --- envelope helpers -------------------------------------------------------

def test_txn_id_ignores_position_and_comments():
    txn = make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)], tindex=3)
    moved = {**txn, "tindex": 40, "tcomment": "added a note"}
    assert _txn_id(txn) == _txn_id(moved)
    assert _txn_id(txn).startswith("2026-01-01|Coffee|")


def test_txn_id_changes_when_the_money_changes():
    txn = make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)])
    edited = make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 6), ("assets:chequing", -6)])
    assert _txn_id(txn) != _txn_id(edited)


def test_txn_ids_number_identical_twins():
    twin = make_txn("2026-01-01", "Bus", [("expenses:transit", 3), ("assets:chequing", -3)])
    first, second = _txn_ids([twin, dict(twin)])
    assert second == first + "#2"


@pytest.mark.parametrize("postings, expected", [
    # plain expense on a card
    ([("expenses:food:diningout", 5), ("liabilities:card", -5)], -5.0),
    # two expense postings: both count, not just the first
    ([("expenses:hobby", 45), ("expenses:car:gas", 86), ("assets:chequing", -131)], -131.0),
    # paycheque with a deduction: only what reached the account counts
    ([("income:salary", -1000), ("expenses:tax", 200), ("assets:chequing", 800)], 800.0),
    # refund: money back against an expense account
    ([("expenses:shopping", -20), ("assets:chequing", 20)], 20.0),
    # card payment / savings to chequing: nothing left or arrived
    ([("liabilities:card", 200), ("assets:chequing", -200)], 0.0),
    ([("assets:savings", -100), ("assets:chequing", 100)], 0.0),
    # correction against equity still moves real money
    ([("liabilities:card", -12), ("equity:adjustments", 12)], -12.0),
])
def test_liquid_delta(postings, expected):
    assert _liquid_delta(make_txn("2026-01-01", "T", postings)) == expected


def test_is_refund_only_without_income_posting():
    refund = make_txn("2026-01-01", "Refund", [("expenses:shopping", -20), ("assets:chequing", 20)])
    pay = make_txn("2026-01-01", "Pay", [("income:salary", -1000), ("expenses:tax", 200), ("assets:chequing", 800)])
    assert _is_refund(refund) is True
    assert _is_refund(pay) is False


def test_suggest_envelope_direct_hint():
    txn = make_txn("2026-01-01", "Tithe", [("expenses:generosity:tithe", 50), ("assets:chequing", -50)])
    assert _suggest_envelope(txn, []) == "tithe"


def test_suggest_envelope_name_match():
    envelopes = [{"id": "groceries_env", "name": "Groceries", "parent": "food"}]
    txn = make_txn("2026-01-01", "Store", [("expenses:custom:groceries", 20), ("assets:chequing", -20)])
    assert _suggest_envelope(txn, envelopes) == "groceries_env"


def test_suggest_envelope_default_expense_fallback():
    txn = make_txn("2026-01-01", "Misc", [("expenses:misc:other", 20), ("assets:chequing", -20)])
    assert _suggest_envelope(txn, []) == "chequing"


def test_suggest_envelope_none_for_non_expense():
    txn = make_txn("2026-01-01", "Transfer", [("assets:savings", 100), ("assets:chequing", -100)])
    assert _suggest_envelope(txn, []) is None


# ── /version ──────────────────────────────────────────────────────────────────

def test_version_requires_auth(client):
    assert client.get("/version").status_code == 403


def test_version_reports_project_version_and_commit(client, auth, monkeypatch):
    """The version is the app version we bump in package.json, not a library
    string, and the commit is the code repo's HEAD."""
    monkeypatch.setattr("app.version.project_version", lambda: "9.9.0")
    monkeypatch.setattr(
        "app.version._git",
        lambda *args: {
            ("log", "-1", "--format=%h%n%H%n%cI"): "abc1234\nabc1234def\n2026-09-21T10:00:00-07:00",
            ("rev-parse", "--abbrev-ref", "HEAD"): "main",
            ("status", "--porcelain"): "",
        }.get(args, ""),
    )
    body = client.get("/version", headers=auth).json()
    assert body == {
        "version": "9.9.0",
        "commit": "abc1234",
        "commit_full": "abc1234def",
        "branch": "main",
        "committed_at": "2026-09-21T10:00:00-07:00",
        "dirty": False,
    }


def test_version_degrades_when_git_is_unavailable(client, auth, monkeypatch):
    """No git, no checkout, or a timeout reports unknown rather than failing."""
    monkeypatch.setattr("app.version.project_version", lambda: "1.0.0")
    monkeypatch.setattr("app.version._git", lambda *args: "")
    body = client.get("/version", headers=auth).json()
    assert body["version"] == "1.0.0"
    assert body["commit"] == ""
    assert body["branch"] == ""
    assert body["dirty"] is False


def test_version_flags_a_dirty_checkout(client, auth, monkeypatch):
    monkeypatch.setattr("app.version._git", lambda *a: " M api/app/main.py" if a[0] == "status" else "")
    assert client.get("/version", headers=auth).json()["dirty"] is True


# --- check_journal ---------------------------------------------------------

def test_check_message_strips_prefix_and_server_folder():
    stderr = 'hledger: Error: /srv/books/2026/2026.journal:12:\naccount "expenses:typo" has not been declared\n'
    assert _check_message(stderr, "/srv/books/2026/2026.journal") == (
        '2026.journal:12:\naccount "expenses:typo" has not been declared'
    )


def test_check_message_keeps_text_without_prefix():
    assert _check_message("something odd", "/srv/books/2026.journal") == "something odd"


def _fake_process(returncode, stderr=""):
    import subprocess
    return lambda journal_file, *args: subprocess.CompletedProcess(args, returncode, "", stderr)


def test_check_journal_passes_on_exit_zero(monkeypatch):
    monkeypatch.setattr("app.hledger._run_hledger_process", _fake_process(0))
    check_journal("/srv/books/2026.journal")


def test_check_journal_raises_422_with_message(monkeypatch):
    from fastapi import HTTPException
    monkeypatch.setattr("app.hledger._run_hledger_process", _fake_process(1, "hledger: Error: unbalanced transaction"))
    with pytest.raises(HTTPException) as exc:
        check_journal("/srv/books/2026.journal")
    assert exc.value.status_code == 422
    assert exc.value.detail == "unbalanced transaction"
