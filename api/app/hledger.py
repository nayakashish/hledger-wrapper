import logging
import os
import re
import subprocess
import time

from fastapi import HTTPException

from .config import get_settings

logger = logging.getLogger(__name__)


def run_hledger(*args: str) -> str:
    """Run an hledger command against the configured journal file and return stdout."""
    settings = get_settings()
    if not settings.journal_file:
        raise HTTPException(status_code=500, detail="Server misconfigured: JOURNAL_FILE not set")
    return run_hledger_file(settings.journal_file, *args)


def _run_hledger_process(journal_file: str, *args: str) -> subprocess.CompletedProcess:
    """Run hledger against a journal file and return the finished process, whatever its exit code."""
    settings = get_settings()
    cmd = [settings.hledger_bin, "-f", journal_file, *args]
    try:
        return subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=30,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=500, detail=f"hledger binary not found at: {settings.hledger_bin}")
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=504, detail="hledger command timed out")


def run_hledger_file(journal_file: str, *args: str) -> str:
    """Run an hledger command against a specific journal file and return stdout."""
    result = _run_hledger_process(journal_file, *args)
    if result.returncode != 0:
        raise HTTPException(
            status_code=500,
            detail=f"hledger error: {result.stderr.strip()}"
        )
    return result.stdout


def _check_message(stderr: str, journal_file: str) -> str:
    """hledger's error without its 'hledger: Error:' prefix or the server's folder path."""
    message = stderr.strip().removeprefix("hledger: Error:").strip()
    folder = os.path.dirname(journal_file)
    return message.replace(folder + os.sep, "") if folder else message


_UNDECLARED_RE = re.compile(r'account "([^"]+)" has not been declared')


def undeclared_account(message: str) -> str | None:
    """The account named in hledger's undeclared-account error, if that's the error."""
    m = _UNDECLARED_RE.search(message)
    return m.group(1) if m else None


class JournalCheckError(HTTPException):
    """A failed `check -s`: 422 with hledger's message. `undeclared_account`
    names the account when that was the reason, so the app can offer to
    declare it."""

    def __init__(self, message: str, undeclared_account: str | None = None):
        super().__init__(status_code=422, detail=message)
        self.undeclared_account = undeclared_account


def check_journal(journal_file: str) -> None:
    """
    Run hledger's strict check (`check -s`, as the desktop pre-commit hook
    does) on the whole journal. Raises 422 with hledger's message when it
    fails, so a bad entry never reaches a commit.
    """
    started = time.monotonic()
    result = _run_hledger_process(journal_file, "check", "-s")
    logger.info("hledger check -s took %.0f ms", (time.monotonic() - started) * 1000)
    if result.returncode != 0:
        raise JournalCheckError(_check_message(result.stderr, journal_file), undeclared_account(result.stderr))


def extract_amount(posting: dict) -> float:
    """Extract a posting's primary amount, handling hledger's decimal JSON form."""
    amounts = posting.get("pamount", [])
    if not amounts:
        return 0.0
    a = amounts[0]
    q = a.get("aquantity", {})
    if isinstance(q, dict):
        return float(q.get("decimalMantissa", 0)) / (10 ** q.get("decimalPlaces", 0))
    return float(q or 0)
