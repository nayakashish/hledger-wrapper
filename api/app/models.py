from pydantic import BaseModel, Field

from .config import get_settings


class Transaction(BaseModel):
    date: str | None = None        # YYYY-MM-DD
    description: str | None = None
    account1: str | None = None
    amount1: float | None = None
    account2: str | None = None
    amount2: float | None = None   # auto-calculated if omitted
    currency: str = Field(default_factory=lambda: get_settings().default_currency)
    raw_entry: str | None = None   # if set, written directly (supports comments)
    declare: list[str] = Field(
        default_factory=list,
        description="New accounts to declare in the accounts file, in the same commit as the entry. Each must appear in the entry.",
    )


class Assignment(BaseModel):
    txn_id: str
    # For expenses: single envelope drain
    envelope_id: str | None = None
    # For income: list of {envelope_id, amount} splits
    splits: list | None = None
    note: str | None = None


class EnvTransfer(BaseModel):
    from_envelope: str
    to_envelope: str
    amount: float
    note: str | None = None


class EnvAdjust(BaseModel):
    envelope: str
    amount: float
    note: str | None = None
    # Links the adjustment to a journal transaction, so the reconciliation
    # view counts it against that transaction instead of as a loose fix.
    txn_id: str | None = None


class ReconcileAck(BaseModel):
    # Item keys from GET /envelopes/reconcile to mark as reviewed.
    keys: list[str]


class EverydayChange(BaseModel):
    account: str = Field(description="An assets or liabilities account. It covers its sub-accounts.")
    on: bool = Field(description="True counts it as everyday money, false stops counting it.")


class EnvCreate(BaseModel):
    name: str
    parent: str | None = None


class InboxIngest(BaseModel):
    amount: float
    merchant: str
    card_last4: str = ""
    txn_date: str = ""
    email_message_id: str = ""
    raw_subject: str = ""
    bank: str = ""
    parsed: bool = True


class InboxPostBody(BaseModel):
    id: str
    raw_entry: str | None = None


class InboxDismissBody(BaseModel):
    id: str


class InboxRuleBody(BaseModel):
    pattern: str
    account: str
    description: str


class JournalSelect(BaseModel):
    name: str


class UndoBody(BaseModel):
    # A full commit hash, as /add and /inbox/post return it
    commit: str = Field(pattern=r"^[0-9a-f]{40,64}$")
