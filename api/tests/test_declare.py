import pytest
from fastapi import HTTPException

from app.declare import append_declarations, check_declarable
from app.hledger import undeclared_account

RAW = "2026-01-05 Coffee\n    expenses:food:coffee    $5.00\n    assets:chequing    $-5.00"
CHECK_FAIL = 'Strict account checking is enabled, and\naccount "expenses:food:coffee" has not been declared.'


@pytest.fixture
def accounts_env(env, monkeypatch):
    env["accounts_file"].write_text("account assets:chequing\naccount expenses:food\n")
    monkeypatch.setenv("ACCOUNTS_FILE", str(env["accounts_file"]))
    return env


# --- Naming the undeclared account ------------------------------------------------

def test_undeclared_account_is_read_from_hledgers_message():
    assert undeclared_account(CHECK_FAIL) == "expenses:food:coffee"


def test_other_check_errors_name_no_account():
    assert undeclared_account('commodity "$" has not been declared.') is None


def test_failed_check_returns_the_account_beside_the_message(client, auth, fake_hledger, fake_git, accounts_env):
    fake_hledger.fail_check = CHECK_FAIL
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW})
    assert resp.status_code == 422
    assert resp.json() == {"detail": CHECK_FAIL, "undeclared_account": "expenses:food:coffee"}


def test_other_failed_check_has_no_account(client, auth, fake_hledger, fake_git, accounts_env):
    fake_hledger.fail_check = "transaction is unbalanced"
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW})
    assert resp.json()["undeclared_account"] is None


# --- Declaring with the save ---------------------------------------------------------

def test_declare_writes_the_account_and_the_entry_in_one_commit(client, auth, fake_hledger, fake_git, accounts_env):
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW, "declare": ["expenses:food:coffee"]})
    assert resp.status_code == 200
    assert accounts_env["accounts_file"].read_text().endswith("account expenses:food:coffee\n")
    assert "Coffee" in accounts_env["journal_file"].read_text()
    add = next(c for c in fake_git.calls if c[0] == "add")
    assert set(add[1:]) == {str(accounts_env["journal_file"]), str(accounts_env["accounts_file"])}
    commit = next(c for c in fake_git.calls if c[0] == "commit")
    assert "(declares expenses:food:coffee)" in commit[2]
    assert [c[0] for c in fake_git.calls].count("commit") == 1


def test_declare_still_runs_the_check_on_the_main_journal(client, auth, fake_hledger, fake_git, accounts_env):
    client.post("/add", headers=auth, json={"raw_entry": RAW, "declare": ["expenses:food:coffee"]})
    assert fake_hledger.checked == [str(accounts_env["journal_file"])]


def test_declare_that_still_fails_the_check_commits_nothing(client, auth, fake_hledger, fake_git, accounts_env):
    fake_hledger.fail_check = "transaction is unbalanced"
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW, "declare": ["expenses:food:coffee"]})
    assert resp.status_code == 422
    assert "commit" not in [c[0] for c in fake_git.calls]
    assert fake_git.calls[-1] == ("reset", "--hard", fake_git.head)


def test_declare_without_an_accounts_file_is_refused(client, auth, fake_hledger, fake_git, env):
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW, "declare": ["expenses:food:coffee"]})
    assert resp.status_code == 422
    assert "desktop" in resp.json()["detail"]
    assert fake_git.calls == []


def test_declare_an_account_not_in_the_entry_is_refused(client, auth, fake_hledger, fake_git, accounts_env):
    resp = client.post("/add", headers=auth, json={"raw_entry": RAW, "declare": ["expenses:other"]})
    assert resp.status_code == 422
    assert fake_git.calls == []


def test_no_declare_leaves_the_accounts_file_alone(client, auth, fake_hledger, fake_git, accounts_env):
    before = accounts_env["accounts_file"].read_text()
    client.post("/add", headers=auth, json={"raw_entry": RAW})
    assert accounts_env["accounts_file"].read_text() == before
    add = next(c for c in fake_git.calls if c[0] == "add")
    assert str(accounts_env["accounts_file"]) not in add


# --- Helpers ---------------------------------------------------------------------------

@pytest.mark.parametrize("name", ["", " expenses:x", "expenses:a  b", "expenses:a\tb", "expenses:a;b", "x" * 201])
def test_check_declarable_refuses_bad_names(name):
    with pytest.raises(HTTPException) as e:
        check_declarable(name, f"2026-01-01 T\n    {name}    $1\n    assets:chequing")
    assert e.value.status_code == 422


@pytest.mark.parametrize("line", [
    "    expenses:food:coffee    $5.00",
    "    expenses:food:coffee\t$5.00",
    "  * expenses:food:coffee    $5.00",
    "    (expenses:food:coffee)    $5.00",
    "    expenses:food:coffee",
])
def test_check_declarable_finds_the_account_in_a_posting(line):
    check_declarable("expenses:food:coffee", f"2026-01-01 T\n{line}\n    assets:chequing")


def test_check_declarable_ignores_the_description_and_comments():
    entry = "2026-01-01 expenses:food:coffee\n    ; expenses:food:coffee\n    expenses:other    $1\n    assets:chequing"
    with pytest.raises(HTTPException):
        check_declarable("expenses:food:coffee", entry)


def test_append_skips_accounts_already_declared(tmp_path):
    f = tmp_path / "accounts.journal"
    f.write_text("account assets:chequing  ; main\naccount expenses:food")
    written = append_declarations(str(f), ["expenses:food", "expenses:food:coffee", "expenses:food:coffee"])
    assert written == ["expenses:food:coffee"]
    assert f.read_text() == "account assets:chequing  ; main\naccount expenses:food\naccount expenses:food:coffee\n"
