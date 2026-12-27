import json

import pytest
from conftest import make_txn
from fastapi import HTTPException

from app.everyday import covers, is_everyday, turned_off_with_history, used_accounts, validate
from app.routers.envelopes import _liquid_delta
from app.routers.envelopes import _txn_id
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


def put(client, auth, account, on):
    return client.put("/envelopes/everyday", headers=auth, json={"account": account, "on": on})


def commits(fake_git):
    return [c[0] for c in fake_git.calls].count("commit")


def test_put_turns_one_account_on_and_commits(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING])
    resp = put(client, auth, "assets:chequing2", True)
    assert resp.status_code == 200
    assert resp.json()["accounts"] == ["assets:chequing", "assets:chequing2", "assets:savings", "liabilities:creditcard"]
    assert "assets:chequing2" in json.loads(env["envelope_file"].read_text())["everyday_accounts"]
    assert commits(fake_git) == 1


def test_put_keeps_changes_made_elsewhere(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # R3: the server applies one change to its own list, so another device's change survives.
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY + ["assets:chequing2"]))
    fake_hledger.set_txns([OPENING])
    put(client, auth, "liabilities:card2", True)
    stored = json.loads(env["envelope_file"].read_text())["everyday_accounts"]
    assert "assets:chequing2" in stored and "liabilities:card2" in stored


def test_put_unchanged_makes_no_commit(client, auth, fake_hledger, fake_git, seed_envelopes):
    # R3: turning on an account that's already on used to fail with "nothing to commit".
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING])
    resp = put(client, auth, "assets:chequing", True)
    assert resp.status_code == 200
    assert fake_git.calls == []


def test_put_turns_off_an_account_with_no_history(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY + ["assets:chequing2"]))
    fake_hledger.set_txns([OPENING])
    assert put(client, auth, "assets:chequing2", False).status_code == 200
    assert json.loads(env["envelope_file"].read_text())["everyday_accounts"] == EVERYDAY


def test_put_refuses_turning_off_an_account_with_history(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    fake_hledger.set_txns([OPENING])
    resp = put(client, auth, "assets:savings", False)
    assert resp.status_code == 409
    assert "assets:savings" in resp.json()["detail"]
    assert json.loads(env["envelope_file"].read_text())["everyday_accounts"] == EVERYDAY
    assert commits(fake_git) == 0


def test_put_refuses_turning_on_an_account_with_assigned_transfers(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # R1: the transfer was assigned as -1000; counting the TFSA would make it 0 and open a gap.
    seed_envelopes(base_env_data(
        everyday_accounts=EVERYDAY,
        matched_hledger_txns=[_txn_id(TO_TFSA)],
        history=[{"date": "2026-01-15", "type": "expense", "envelope": "chequing", "amount": -1000.0, "txn_id": _txn_id(TO_TFSA)}],
    ))
    fake_hledger.set_txns([OPENING, TFSA_OPENING, TO_TFSA])
    resp = put(client, auth, "assets:invest:tfsa", True)
    assert resp.status_code == 409
    assert "assets:invest:tfsa" in resp.json()["detail"]
    assert "assets:invest:tfsa" not in json.loads(env["envelope_file"].read_text())["everyday_accounts"]
    assert commits(fake_git) == 0


def test_put_turns_on_after_a_dismissed_transfer(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # C7 recovery: a dismissed transfer recorded nothing, so turning the account on is safe.
    to_chq2 = make_txn("2026-02-01", "To chequing2", [("assets:chequing2", 500), ("assets:chequing", -500)], tindex=4)
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY, matched_hledger_txns=[_txn_id(to_chq2)]))
    fake_hledger.set_txns([OPENING, to_chq2])
    assert put(client, auth, "assets:chequing2", True).status_code == 200


def test_put_drops_pending_that_no_longer_moves_everyday_money(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # R2: C7 in the wrong order. The pending outflow is 0 once chequing2 counts.
    to_chq2 = make_txn("2026-02-01", "To chequing2", [("assets:chequing2", 500), ("assets:chequing", -500)], tindex=4)
    coffee = make_txn("2026-02-02", "Coffee", [("expenses:food:coffee", 5), ("assets:chequing", -5)], tindex=5)
    pending = [
        {"txn_id": _txn_id(to_chq2), "date": "2026-02-01", "description": "To chequing2", "amount": 500.0, "type": "expense", "suggested_envelope": None, "accounts": []},
        {"txn_id": _txn_id(coffee), "date": "2026-02-02", "description": "Coffee", "amount": 5.0, "type": "expense", "suggested_envelope": None, "accounts": []},
    ]
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY, pending=pending))
    fake_hledger.set_txns([OPENING, to_chq2, coffee])
    assert put(client, auth, "assets:chequing2", True).status_code == 200
    left = json.loads(env["envelope_file"].read_text())["pending"]
    assert [p["description"] for p in left] == ["Coffee"]


def test_put_reamounts_pending_whose_amount_changed(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # A purchase split across chequing and a newly counted card: the outflow grows.
    split = make_txn("2026-02-03", "Split", [("expenses:misc", 30), ("assets:chequing", -10), ("liabilities:card2", -20)], tindex=6)
    pending = [{"txn_id": _txn_id(split), "date": "2026-02-03", "description": "Split", "amount": 10.0, "type": "expense", "suggested_envelope": None, "accounts": []}]
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY, pending=pending))
    fake_hledger.set_txns([OPENING, split])
    put(client, auth, "liabilities:card2", True)
    left = json.loads(env["envelope_file"].read_text())["pending"]
    assert left[0]["amount"] == 30.0


def test_put_from_missing_list_writes_the_fill_plus_the_change(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    seed_envelopes(base_env_data())
    fake_hledger.set_txns([OPENING])
    assert put(client, auth, "assets:chequing2", True).status_code == 200
    assert json.loads(env["envelope_file"].read_text())["everyday_accounts"] == EVERYDAY[:1] + ["assets:chequing2"] + EVERYDAY[1:]


@pytest.mark.parametrize("account", ["assets", "expenses:food", "  "])
def test_put_refuses_bad_names(client, auth, fake_hledger, seed_envelopes, account):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    assert put(client, auth, account, True).status_code == 422


def test_put_missing_body_422(client, auth, seed_envelopes):
    seed_envelopes(base_env_data(everyday_accounts=EVERYDAY))
    assert client.put("/envelopes/everyday", headers=auth, json={}).status_code == 422


def test_first_get_on_an_empty_journal_writes_nothing(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # R4: an empty fill would turn every account off for good.
    seed_envelopes(base_env_data())
    fake_hledger.set_txns([])
    body = client.get("/envelopes/everyday", headers=auth).json()
    assert body["accounts"] == []
    assert "everyday_accounts" not in json.loads(env["envelope_file"].read_text())
    assert fake_git.calls == []


def test_fill_leaves_out_a_bare_root_account(client, auth, env, fake_hledger, fake_git, seed_envelopes):
    # R6: a posting to plain `assets` must not reach the list.
    quick = make_txn("2026-01-03", "Quick", [("assets", 10), ("income:gifts", -10)], tindex=7)
    seed_envelopes(base_env_data())
    fake_hledger.set_txns([OPENING, quick])
    body = client.get("/envelopes/everyday", headers=auth).json()
    assert "assets" not in body["accounts"]
    assert body["accounts"] == EVERYDAY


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
