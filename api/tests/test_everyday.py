import json

import pytest
from conftest import make_txn
from fastapi import HTTPException

from app.everyday import covers, is_everyday, turned_off_with_history, used_accounts, validate
from app.routers.envelopes import _liquid_delta
from test_envelopes import base_env_data

OPENING = make_txn("2026-01-01", "Opening", [
    ("assets:chequing", 2400), ("assets:savings", 3000),
    ("liabilities:creditcard", -600), ("equity:opening", -4800),
], tindex=1)
TFSA_OPENING = make_txn("2026-01-02", "Opening TFSA", [("assets:invest:tfsa", 5000), ("equity:opening", -5000)], tindex=2)
TO_TFSA = make_txn("2026-01-15", "Transfer to TFSA", [("assets:invest:tfsa", 1000), ("assets:savings", -1000)], tindex=3)
EVERYDAY = ["assets:chequing", "assets:savings", "liabilities:creditcard"]


# --- Matching ---------------------------------------------------------------

@pytest.mark.parametrize("entry,account,expected", [
    ("assets:chequing", "assets:chequing", True),
    ("assets:chequing", "assets:chequing:joint", True),
    ("assets:chequing", "assets:chequing2", False),
    ("assets:chequing", "assets", False),
])
def test_covers_itself_and_sub_accounts_only(entry, account, expected):
    assert covers(entry, account) is expected


def test_missing_list_counts_every_assets_and_liabilities_account():
    assert is_everyday("assets:invest:tfsa", None)
    assert is_everyday("liabilities:loan", None)
    assert not is_everyday("assetsx:thing", None)
    assert not is_everyday("expenses:food", None)


def test_empty_list_counts_nothing():
    assert not is_everyday("assets:chequing", [])


def test_used_accounts_lists_assets_and_liabilities_with_postings():
    assert used_accounts([OPENING, TFSA_OPENING]) == [
        "assets:chequing", "assets:invest:tfsa", "assets:savings", "liabilities:creditcard",
    ]


# --- Validation ---------------------------------------------------------------

def test_validate_sorts_and_dedupes():
    assert validate([" assets:savings", "assets:chequing", "assets:savings"]) == ["assets:chequing", "assets:savings"]


@pytest.mark.parametrize("bad", ["expenses:food", "assets", "liabilities", "equity:opening"])
def test_validate_refuses_non_liquid_and_top_level(bad):
    with pytest.raises(HTTPException) as e:
        validate([bad])
    assert e.value.status_code == 422


def test_turned_off_with_history_names_only_used_accounts():
    assert turned_off_with_history(EVERYDAY, ["assets:chequing", "liabilities:creditcard"], [OPENING]) == ["assets:savings"]
    assert turned_off_with_history(EVERYDAY, EVERYDAY + ["assets:new"], [OPENING]) == []


def test_turned_off_with_history_from_missing_list():
    # Before the list exists everything counts, so leaving the TFSA out turns it off.
    assert turned_off_with_history(None, EVERYDAY, [OPENING, TFSA_OPENING]) == ["assets:invest:tfsa"]


# --- Liquid delta (U1, U2) -------------------------------------------------------

def test_off_account_opening_balance_is_not_everyday_money():
    assert _liquid_delta(TFSA_OPENING, EVERYDAY) == 0
    assert _liquid_delta(TFSA_OPENING, None) == 5000


def test_transfer_to_off_account_is_an_outflow():
    assert _liquid_delta(TO_TFSA, EVERYDAY) == -1000
    assert _liquid_delta(TO_TFSA, None) == 0


# --- Endpoints ------------------------------------------------------------------

def test_first_get_writes_the_list_once(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data())
    fake_hledger.set_txns([OPENING])
    body = client.get("/envelopes/everyday", headers=auth).json()
    assert body["accounts"] == EVERYDAY
    assert json.loads(env["envelope_file"].read_text())["everyday_accounts"] == EVERYDAY
    assert [c[0] for c in fake_git.calls].count("commit") == 1

    # An account added later starts off and the second read writes nothing.
    fake_git.calls.clear()
    fake_hledger.set_txns([OPENING, TFSA_OPENING])
    body = client.get("/envelopes/everyday", headers=auth).json()
    assert body["accounts"] == EVERYDAY
    assert "assets:invest:tfsa" in body["used_accounts"]
    assert fake_git.calls == []


def test_get_totals_count_everyday_accounts_only(client, auth, fake_hledger, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING, TFSA_OPENING, TO_TFSA])
    body = client.get("/envelopes/everyday", headers=auth).json()
    assert body["cash"] == 4400
    assert body["owing"] == 600


def test_get_wrong_token_401(client, seed_envelopes):
    seed_envelopes(base_env_data())
    assert client.get("/envelopes/everyday", headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_get_missing_data_file_503(client, auth, fake_hledger):
    assert client.get("/envelopes/everyday", headers=auth).status_code == 503


def test_put_saves_and_commits(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING])
    resp = client.put("/envelopes/everyday", headers=auth, json={"accounts": EVERYDAY + ["assets:chequing2"]})
    assert resp.status_code == 200
    assert resp.json()["accounts"] == ["assets:chequing", "assets:chequing2", "assets:savings", "liabilities:creditcard"]
    assert "assets:chequing2" in json.loads(env["envelope_file"].read_text())["everyday_accounts"]
    assert "commit" in [c[0] for c in fake_git.calls]


def test_put_refuses_turning_off_an_account_with_history(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING])
    resp = client.put("/envelopes/everyday", headers=auth, json={"accounts": ["assets:chequing", "liabilities:creditcard"]})
    assert resp.status_code == 409
    assert "assets:savings" in resp.json()["detail"]
    assert json.loads(env["envelope_file"].read_text())["everyday_accounts"] == EVERYDAY
    assert fake_git.calls == []


def test_put_refuses_bad_names(client, auth, fake_hledger, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    resp = client.put("/envelopes/everyday", headers=auth, json={"accounts": ["assets"]})
    assert resp.status_code == 422


def test_put_missing_body_422(client, auth, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    assert client.put("/envelopes/everyday", headers=auth, json={}).status_code == 422


# --- Scan and reconcile use the list -----------------------------------------------

def test_scan_skips_off_account_opening_and_flags_transfer_out(client, auth, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([TFSA_OPENING, TO_TFSA])
    assert client.post("/envelopes/scan", headers=auth).json()["added"] == 1
    pending = client.get("/envelopes", headers=auth).json()["pending"]
    assert [(p["description"], p["type"], p["amount"]) for p in pending] == [("Transfer to TFSA", "expense", 1000.0)]


def test_reconcile_compares_against_everyday_accounts(client, auth, fake_hledger, seed_envelopes):
    seed_envelopes(base_env_data(
        everyday_accounts=EVERYDAY,
        balances={"chequing": 4800.0},
        history=[{"date": "2026-01-01", "type": "adjust", "envelope": "chequing", "amount": 4800.0, "note": "start"}],
    ))
    fake_hledger.set_txns([OPENING, TFSA_OPENING])
    body = client.get("/envelopes/reconcile", headers=auth).json()
    assert body["hledger_total"] == 4800
    assert body["gap"] == 0
