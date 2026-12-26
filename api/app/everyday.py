"""Everyday accounts: the accounts the home summary and the envelope sync
count. Stored as `everyday_accounts` in envelopes.json. Each entry covers
itself and its sub-accounts. A missing list means every assets and
liabilities account, which is how the app behaved before the list existed."""

from fastapi import HTTPException

LIQUID_ROOTS = ("assets", "liabilities")


def covers(entry: str, account: str) -> bool:
    """True for the entry itself or a sub-account. `assets:chequing` covers
    `assets:chequing:joint` but not `assets:chequing2`."""
    return account == entry or account.startswith(entry + ":")


def is_everyday(account: str, everyday: list[str] | None) -> bool:
    if everyday is None:
        return account.split(":")[0] in LIQUID_ROOTS
    return any(covers(entry, account) for entry in everyday)


def used_accounts(txns: list[dict]) -> list[str]:
    """Assets and liabilities accounts with at least one posting."""
    names = {
        p.get("paccount", "")
        for txn in txns
        for p in txn.get("tpostings", [])
    }
    return sorted(n for n in names if n.split(":")[0] in LIQUID_ROOTS)


def validate(accounts: list[str]) -> list[str]:
    """Clean a submitted list, or raise 422. Top-level `assets` or
    `liabilities` alone is refused: it would turn on every future account."""
    cleaned = sorted({a.strip() for a in accounts if a.strip()})
    for name in cleaned:
        root, _, rest = name.partition(":")
        if root not in LIQUID_ROOTS:
            raise HTTPException(status_code=422, detail=f"{name} is not an assets or liabilities account.")
        if not rest:
            raise HTTPException(status_code=422, detail=f"Choose accounts under {root}, not {root} itself.")
    return cleaned


def turned_off_with_history(old: list[str] | None, new: list[str], txns: list[dict]) -> list[str]:
    """Accounts with transactions that the new list would stop counting.
    Turning one off would move the sync by its balance and bring its old
    transfers back into the scan, so it waits for the new year."""
    return [
        a for a in used_accounts(txns)
        if is_everyday(a, old) and not is_everyday(a, new)
    ]
