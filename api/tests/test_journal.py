from conftest import make_txn


def test_add_structured_entry_auto_negates_amount2(client, auth, fake_hledger, fake_git, env):
    resp = client.post(
        "/add",
        headers=auth,
        json={
            "date": "2026-01-05",
            "description": "Coffee",
            "account1": "expenses:food:diningout",
            "amount1": 5.00,
            "account2": "assets:chequing",
        },
    )
    assert resp.status_code == 200
    assert "$5.00" in resp.json()["entry"]
    assert "$-5.00" in resp.json()["entry"]
    assert env["journal_file"].read_text().strip().endswith("$-5.00")


def test_add_raw_entry_passthrough(client, auth, fake_hledger, fake_git, env):
    raw = "2026-01-05 Coffee\n    expenses:food:diningout    $5.00\n    assets:chequing    $-5.00"
    resp = client.post("/add", headers=auth, json={"raw_entry": raw})
    assert resp.status_code == 200
    assert env["journal_file"].read_text().strip() == raw


def test_add_commits_and_pushes_in_order(client, auth, fake_hledger, fake_git, env):
    client.post(
        "/add",
        headers=auth,
        json={"date": "2026-01-05", "description": "Coffee", "account1": "a", "amount1": 5, "account2": "b"},
    )
    subcommands = [c[0] for c in fake_git.calls]
    assert subcommands == ["rev-parse", "add", "commit", "push", "rev-parse"]


def test_add_rolls_back_on_push_failure(client, auth, fake_hledger, fake_git, env):
    fake_git.fail_on = "push"
    resp = client.post(
        "/add",
        headers=auth,
        json={"date": "2026-01-05", "description": "Coffee", "account1": "a", "amount1": 5, "account2": "b"},
    )
    assert resp.status_code == 500
    subcommands = [c[0] for c in fake_git.calls]
    assert subcommands == ["rev-parse", "add", "commit", "push", "reset"]
    assert fake_git.calls[-1] == ("reset", "--hard", fake_git.head)


def test_add_oserror_on_write_returns_500(client, auth, fake_hledger, fake_git, env, monkeypatch):
    env["journal_file"].chmod(0o444)
    try:
        resp = client.post(
            "/add",
            headers=auth,
            json={"date": "2026-01-05", "description": "Coffee", "account1": "a", "amount1": 5, "account2": "b"},
        )
        assert resp.status_code == 500
    finally:
        env["journal_file"].chmod(0o644)


def test_descriptions_unique_most_recent_first(client, auth, fake_hledger):
    fake_hledger.set_txns([
        make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)]),
        make_txn("2026-01-02", "Groceries", [("expenses:food:groceries", 20), ("assets:chequing", -20)]),
        make_txn("2026-01-03", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)]),
    ])
    resp = client.get("/descriptions", headers=auth)
    assert resp.json() == {"descriptions": ["Coffee", "Groceries"]}


def test_lookup_exact_match_returns_postings(client, auth, fake_hledger):
    fake_hledger.set_txns([make_txn("2026-01-01", "Coffee", [("expenses:food:diningout", 5), ("assets:chequing", -5)])])
    resp = client.get("/lookup", params={"description": "coffee"}, headers=auth)
    assert resp.json() == {
        "match": {
            "account1": "expenses:food:diningout",
            "amount1": 5.0,
            "account2": "assets:chequing",
            "amount2": -5.0,
        }
    }


def test_lookup_no_match_returns_null(client, auth, fake_hledger):
    fake_hledger.set_txns([])
    resp = client.get("/lookup", params={"description": "nothing"}, headers=auth)
    assert resp.json() == {"match": None}


def test_descriptions_malformed_hledger_output_returns_empty(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/descriptions", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {"descriptions": []}


def test_lookup_malformed_hledger_output_returns_null(client, auth, fake_hledger):
    fake_hledger.output = "not valid json"
    resp = client.get("/lookup", params={"description": "coffee"}, headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {"match": None}


def test_sync_returns_git_pull_output(client, auth, fake_git):
    resp = client.post("/sync", headers=auth)
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "detail": "Already up to date."}
    assert fake_git.calls == [("pull",)]


def test_add_returns_the_commit(client, auth, fake_hledger, fake_git, env):
    resp = client.post("/add", headers=auth, json={"raw_entry": "2026-01-05 Coffee\n    a    $5.00\n    b"})
    assert resp.json()["commit"] == fake_git.head


def test_undo_reverts_the_save(client, auth, fake_git):
    sha = "a" * 40
    fake_git.head = sha
    fake_git.messages[sha] = "add: Coffee 2026-01-05\n\nSource: hledger-mobile-api\n"
    resp = client.post("/undo", headers=auth, json={"commit": sha})
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "inbox": False}
    assert ("revert", "--no-commit", sha) in fake_git.calls


def test_undo_of_inbox_post_reports_inbox(client, auth, fake_git):
    sha = "b" * 40
    fake_git.head = sha
    fake_git.messages[sha] = "add: Samosa 2026-01-06 (inbox)\n\nSource: hledger-mobile-api\n"
    resp = client.post("/undo", headers=auth, json={"commit": sha})
    assert resp.json()["inbox"] is True


def test_undo_after_another_write_409(client, auth, fake_git):
    fake_git.head = "c" * 40
    resp = client.post("/undo", headers=auth, json={"commit": "d" * 40})
    assert resp.status_code == 409


def test_undo_rejects_a_malformed_commit(client, auth, fake_git):
    resp = client.post("/undo", headers=auth, json={"commit": "--hard"})
    assert resp.status_code == 422
    assert fake_git.calls == []


def _commit_subject(fake_git) -> str:
    commit = next(c for c in fake_git.calls if c[0] == "commit")
    return commit[2].split("\n")[0]


def test_add_raw_entry_commit_uses_header_date_and_description(client, auth, fake_hledger, fake_git, env):
    raw = "2026-01-05 * Coffee shop  ; morning\n    expenses:food:diningout    $5.00\n    assets:chequing"
    client.post("/add", headers=auth, json={"raw_entry": raw})
    assert _commit_subject(fake_git) == "add: Coffee shop 2026-01-05"


def test_add_raw_entry_skips_leading_comment_lines(client, auth, fake_hledger, fake_git, env):
    raw = "; from the phone\n2026-01-05=2026-01-07 ! (42) Rent\n    expenses:rent    $900\n    assets:chequing"
    client.post("/add", headers=auth, json={"raw_entry": raw})
    assert _commit_subject(fake_git) == "add: Rent 2026-01-05"


def test_add_raw_entry_without_header_falls_back(client, auth, fake_hledger, fake_git, env):
    client.post("/add", headers=auth, json={"raw_entry": "    expenses:misc    $1\n    assets:cash"})
    assert _commit_subject(fake_git) == "add: transaction unknown"


def test_add_failing_check_returns_422_with_message_and_no_commit(client, auth, fake_hledger, fake_git, env):
    fake_hledger.fail_check = 'account "expenses:typo" has not been declared'
    raw = "2026-01-05 Coffee\n    expenses:typo    $5.00\n    assets:chequing    $-5.00"
    resp = client.post("/add", headers=auth, json={"raw_entry": raw})
    assert resp.status_code == 422
    assert resp.json()["detail"] == 'account "expenses:typo" has not been declared'
    subcommands = [c[0] for c in fake_git.calls]
    assert "commit" not in subcommands
    assert fake_git.calls[-1] == ("reset", "--hard", fake_git.head)


def test_add_passing_check_runs_once_on_main_journal(client, auth, fake_hledger, fake_git, env):
    raw = "2026-01-05 Coffee\n    expenses:food:diningout    $5.00\n    assets:chequing    $-5.00"
    resp = client.post("/add", headers=auth, json={"raw_entry": raw})
    assert resp.status_code == 200
    assert fake_hledger.checked == [str(env["journal_file"])]


RAW = "2026-01-05 Coffee\n    expenses:food:diningout    $5.00\n    assets:chequing    $-5.00"


def test_add_same_idempotency_key_twice_makes_one_commit(client, auth, fake_hledger, fake_git, env):
    headers = {**auth, "Idempotency-Key": "draft-0001"}
    first = client.post("/add", headers=headers, json={"raw_entry": RAW})
    second = client.post("/add", headers=headers, json={"raw_entry": RAW})
    assert first.status_code == second.status_code == 200
    assert second.json() == first.json()
    assert [c[0] for c in fake_git.calls].count("commit") == 1
    assert env["journal_file"].read_text().count("Coffee") == 1


def test_add_different_idempotency_keys_make_two_commits(client, auth, fake_hledger, fake_git, env):
    client.post("/add", headers={**auth, "Idempotency-Key": "draft-0001"}, json={"raw_entry": RAW})
    client.post("/add", headers={**auth, "Idempotency-Key": "draft-0002"}, json={"raw_entry": RAW})
    assert [c[0] for c in fake_git.calls].count("commit") == 2


def test_add_failed_save_with_key_can_be_retried(client, auth, fake_hledger, fake_git, env):
    headers = {**auth, "Idempotency-Key": "draft-0001"}
    fake_git.fail_on = "push"
    assert client.post("/add", headers=headers, json={"raw_entry": RAW}).status_code == 500
    fake_git.fail_on = None
    assert client.post("/add", headers=headers, json={"raw_entry": RAW}).status_code == 200
    assert [c[0] for c in fake_git.calls].count("push") == 2


def test_add_malformed_idempotency_key_422(client, auth, fake_hledger, fake_git):
    resp = client.post("/add", headers={**auth, "Idempotency-Key": "bad key!"}, json={"raw_entry": RAW})
    assert resp.status_code == 422
    assert fake_git.calls == []
