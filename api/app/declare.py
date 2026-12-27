"""Declaring a new account from the phone: an `account <name>` line in the
journal's accounts file, written in the same commit as the entry that uses
it, so the strict check passes."""

import re

from fastapi import HTTPException

# hledger ends an account name at two spaces or a tab; `;` starts a comment.
_BAD_NAME = re.compile(r"\s\s|\t|;|\n|\r")


def check_declarable(name: str, entry: str) -> None:
    """Raise 422 unless `name` is a well-formed account used in `entry`."""
    if not name or name != name.strip() or _BAD_NAME.search(name) or len(name) > 200:
        raise HTTPException(status_code=422, detail=f'"{name}" is not a valid account name.')
    if not any(_posting_account(line) == name for line in entry.splitlines()):
        raise HTTPException(status_code=422, detail=f"{name} isn't used in this entry, so it can't be declared with it.")


def _posting_account(line: str) -> str | None:
    """The account of an indented posting line, or None."""
    if not line[:1].isspace():
        return None
    body = line.strip()
    if not body or body.startswith(";"):
        return None
    body = body.lstrip("*! ").strip("()[]")
    return re.split(r"\s\s|\t", body, maxsplit=1)[0].strip("()[]")


def append_declarations(accounts_file: str, names: list[str]) -> list[str]:
    """Add an `account` line for each name not already declared. Returns the
    names written."""
    with open(accounts_file) as f:
        text = f.read()
    declared = {
        line.split(";", 1)[0].strip()[len("account "):].strip()
        for line in text.splitlines()
        if line.startswith("account ")
    }
    new = [n for n in dict.fromkeys(names) if n not in declared]
    if new:
        with open(accounts_file, "a") as f:
            if text and not text.endswith("\n"):
                f.write("\n")
            f.writelines(f"account {n}\n" for n in new)
    return new
