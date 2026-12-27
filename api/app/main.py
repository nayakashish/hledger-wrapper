from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import log_redaction
from .hledger import JournalCheckError
from .routers import envelopes, health, inbox, journal, journals, presets, reports
from .version import project_version

# One version for the whole project, read from package.json (see app/version.py)
# so this never becomes a second copy that drifts.
app = FastAPI(title="hledger API", version=project_version() or "0")

log_redaction.install()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # tightened to your Worker domain once deployed
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Idempotency-Key"],
)

@app.exception_handler(JournalCheckError)
async def journal_check_error(request: Request, exc: JournalCheckError) -> JSONResponse:
    """`detail` stays hledger's text, as for any 422; the account name is an extra field."""
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "undeclared_account": exc.undeclared_account},
    )


app.include_router(health.router)
app.include_router(reports.router)
app.include_router(journal.router)
app.include_router(journals.router)
app.include_router(presets.router)
app.include_router(envelopes.router)
app.include_router(inbox.router)
