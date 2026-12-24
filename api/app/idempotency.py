"""
Replay protection for saves. A slow push can make the phone show "Failed
to save" while the entry still lands; a retry with the same key gets the
first result back instead of appending a second copy.

Results live in memory for KEY_TTL_SECONDS. A restart forgets them, which
only reopens the duplicate window for a retry that spans the restart.
"""
import threading
import time
from typing import Callable

KEY_TTL_SECONDS = 600


class _Entry:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.result: dict | None = None
        self.stored_at = 0.0


_entries: dict[str, _Entry] = {}
_entries_lock = threading.Lock()


def _prune(now: float) -> None:
    """Forget finished results past their TTL. Caller holds _entries_lock."""
    for key in [k for k, e in _entries.items() if e.result is not None and now - e.stored_at > KEY_TTL_SECONDS]:
        del _entries[key]


def run_once(key: str | None, save: Callable[[], dict]) -> dict:
    """
    Run `save` once per key and return its result; a repeat call with the
    same key returns the stored result. A retry that arrives while the first
    call is still running waits for it. A failed save stores nothing, so it
    can be retried. With no key, `save` simply runs.
    """
    if not key:
        return save()
    with _entries_lock:
        _prune(time.monotonic())
        entry = _entries.setdefault(key, _Entry())
    with entry.lock:
        if entry.result is None:
            entry.result = save()
            entry.stored_at = time.monotonic()
        return entry.result


def forget_all() -> None:
    """Clear every stored result. For tests."""
    with _entries_lock:
        _entries.clear()
