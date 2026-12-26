import threading
import time

import pytest

from app import idempotency
from app.idempotency import run_once


@pytest.fixture(autouse=True)
def clean_store():
    idempotency.forget_all()
    yield
    idempotency.forget_all()


def test_no_key_always_runs():
    calls = []
    run_once(None, lambda: calls.append(1) or {"n": len(calls)})
    run_once(None, lambda: calls.append(1) or {"n": len(calls)})
    assert len(calls) == 2


def test_same_key_returns_first_result():
    calls = []
    first = run_once("k1", lambda: calls.append(1) or {"n": 1})
    second = run_once("k1", lambda: calls.append(1) or {"n": 2})
    assert first == second == {"n": 1}
    assert len(calls) == 1


def test_failure_stores_nothing():
    def boom():
        raise RuntimeError("push failed")

    with pytest.raises(RuntimeError):
        run_once("k1", boom)
    assert run_once("k1", lambda: {"ok": True}) == {"ok": True}


def test_concurrent_retry_waits_for_first_and_reuses_it():
    calls = []
    started = threading.Event()

    def slow_save():
        calls.append(1)
        started.set()
        time.sleep(0.05)
        return {"n": len(calls)}

    results = []
    t1 = threading.Thread(target=lambda: results.append(run_once("k1", slow_save)))
    t1.start()
    started.wait(timeout=1)
    t2 = threading.Thread(target=lambda: results.append(run_once("k1", slow_save)))
    t2.start()
    t1.join(timeout=2)
    t2.join(timeout=2)
    assert len(calls) == 1
    assert results == [{"n": 1}, {"n": 1}]


def test_expired_result_is_forgotten(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(idempotency.time, "monotonic", lambda: now[0])
    run_once("k1", lambda: {"n": 1})
    now[0] += idempotency.KEY_TTL_SECONDS + 1
    assert run_once("k1", lambda: {"n": 2}) == {"n": 2}
