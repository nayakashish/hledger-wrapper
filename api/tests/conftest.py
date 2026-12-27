import json
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

TOKEN = "test-token"


@pytest.fixture
def env(tmp_path, monkeypatch):
    """Point every config-driven file path at tmp_path and set a known
    bearer token. Config is read fresh on every request (get_settings() is
    not cached), so setting env vars per-test is enough for the whole app
    to follow."""
    journal_file = tmp_path / "2026.journal"
    journal_file.write_text("")
    accounts_file = tmp_path / "2026accounts.journal"
    accounts_file.write_text("")
    envelope_file = tmp_path / "envelope.json"
    inbox_file = tmp_path / "inbox.json"

    monkeypatch.setenv("JOURNAL_DIR", str(tmp_path))
    monkeypatch.setenv("JOURNAL_FILE", str(journal_file))
    monkeypatch.setenv("ACCOUNTS_FILE", "")
    monkeypatch.setenv("HLEDGER_BIN", "hledger")
    monkeypatch.setenv("BEARER_TOKEN", TOKEN)
    monkeypatch.setenv("DEFAULT_CURRENCY", "$")
    monkeypatch.setenv("ENVELOPE_DATA_FILE", str(envelope_file))
    monkeypatch.setenv("INBOX_DATA_FILE", str(inbox_file))
    # Never run the real `hledger check` from unit tests; fake_hledger
    # replaces this with a switchable fake.
    monkeypatch.setattr("app.git_ops.check_journal", lambda journal_file: None)
    from app.idempotency import forget_all
    forget_all()

    return {
        "tmp_path": tmp_path,
        "journal_file": journal_file,
        "accounts_file": accounts_file,
        "envelope_file": envelope_file,
        "inbox_file": inbox_file,
    }


@pytest.fixture
def client(env):
    from app.main import app
    return TestClient(app)


@pytest.fixture
def auth():
    return {"Authorization": f"Bearer {TOKEN}"}


class FakeHledger:
    """Records every call and returns canned output. `output` backs
    `print`/`balance`/`is` calls; `accounts_output` backs `accounts` calls
    (both the journal-accounts and --declared forms). `file_calls` and
    `file_outputs` let a test verify/vary behavior per journal file for
    `run_hledger_file` callers, without disturbing `calls`' shape for the
    (much more common) ambient `run_hledger` callers. Set `fail_check` to
    hledger's error text to make the pre-commit `check -s` fail with it;
    `checked` records the journal each check ran on."""

    def __init__(self):
        self.calls: list[tuple] = []
        self.file_calls: list[tuple] = []  # (journal_file, args)
        self.output = "[]"
        self.accounts_output = ""
        self.file_outputs: dict[str, str] = {}
        self.fail_check: str | None = None
        self.checked: list[str] = []

    def check(self, journal_file: str) -> None:
        self.checked.append(journal_file)
        if self.fail_check is not None:
            from app.hledger import JournalCheckError, undeclared_account
            raise JournalCheckError(self.fail_check, undeclared_account(self.fail_check))

    def __call__(self, *args):
        self.calls.append(args)
        if args and args[0] == "accounts":
            return self.accounts_output
        return self.output

    def set_txns(self, txns: list[dict]) -> None:
        self.output = json.dumps(txns)

    def set_file_txns(self, journal_file: str, txns: list[dict]) -> None:
        self.file_outputs[journal_file] = json.dumps(txns)


@pytest.fixture
def fake_hledger(env, monkeypatch):
    """Patch every router-local `run_hledger` / `run_hledger_file` binding.
    Each router did `from ..hledger import run_hledger`, which binds a local
    name at import time, so patching app.hledger.run_hledger alone would not
    reach the routers — every import site has to be patched individually."""
    fake = FakeHledger()

    def fake_file(journal_file, *args):
        fake.file_calls.append((journal_file, args))
        if journal_file in fake.file_outputs:
            return fake.file_outputs[journal_file]
        return fake(*args)

    monkeypatch.setattr("app.hledger.run_hledger", fake)
    monkeypatch.setattr("app.hledger.run_hledger_file", fake_file)
    monkeypatch.setattr("app.routers.reports.run_hledger", fake)
    monkeypatch.setattr("app.routers.reports.run_hledger_file", fake_file)
    monkeypatch.setattr("app.prediction.run_hledger", fake)
    monkeypatch.setattr("app.routers.envelopes.run_hledger", fake)
    monkeypatch.setattr("app.routers.inbox.run_hledger", fake)
    monkeypatch.setattr("app.routers.inbox.run_hledger_file", fake_file)
    monkeypatch.setattr("app.git_ops.check_journal", fake.check)
    return fake


class FakeGit:
    """Records every git call in order. Set `fail_on` to a subcommand name
    (e.g. "push") to make that call raise, exercising git_transaction's
    rollback path."""

    def __init__(self):
        self.calls: list[tuple] = []
        self.fail_on: str | None = None
        self.head = "deadbeefcafe"
        self.messages: dict[str, str] = {}  # sha -> full commit message, for `log`

    def __call__(self, *args):
        self.calls.append(args)
        if self.fail_on and args and args[0] == self.fail_on:
            raise HTTPException(status_code=500, detail=f"git error: simulated {args[0]} failure")
        if args[:2] == ("rev-parse", "HEAD"):
            return self.head + "\n"
        if args and args[0] == "pull":
            return "Already up to date.\n"
        if args and args[0] == "log":
            return self.messages.get(args[-1], "")
        return ""


@pytest.fixture
def fake_git(env, monkeypatch):
    fake = FakeGit()
    monkeypatch.setattr("app.git_ops.run_git", fake)
    monkeypatch.setattr("app.routers.journal.run_git", fake)
    return fake


@pytest.fixture
def seed_envelopes(env):
    def _seed(data: dict) -> None:
        env["envelope_file"].write_text(json.dumps(data))
    return _seed


@pytest.fixture
def seed_inbox(env):
    def _seed(data: dict) -> None:
        env["inbox_file"].write_text(json.dumps(data))
    return _seed


def make_txn(date: str, description: str, postings: list[tuple[str, float]], tindex: int = 1) -> dict:
    """Build a minimal hledger `print --output-format json` transaction dict.
    postings: list of (account, amount) with amount already signed."""
    return {
        "tdate": date,
        "tdescription": description,
        "tpayee": description,
        "tnote": "",
        "tcomment": "",
        "tindex": tindex,
        "tpostings": [
            {
                "paccount": acct,
                "pamount": [{"acommodity": "$", "aquantity": {"decimalMantissa": round(amt * 100), "decimalPlaces": 2}}],
                "pcomment": "",
            }
            for acct, amt in postings
        ],
    }
