# Deployment Guide

How to set up hledger Mobile from nothing. Do the six steps in order. Each one
ends with a check, so you find a mistake before it hides behind the next step.

## Prerequisites

- A Linux machine that runs continuously (home server, VPS, or similar)
- [hledger](https://hledger.org/install.html) installed on that machine
- An hledger journal file in a git repository
- A Cloudflare account (the free tier is sufficient)
- A domain on Cloudflare DNS
- Node.js 18 or later on your development machine

---

## 1. Home server — FastAPI

### Clone and install

```bash
git clone <your-repo-url> ~/hledger-wrapper
cd ~/hledger-wrapper/api
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### Configure

```bash
cp env.example .env
```

Edit `.env`:

```ini
# Journal location (both point inside your journal git repo)
JOURNAL_DIR=/path/to/journal-repo                 # directory containing the journal
JOURNAL_FILE=/path/to/journal-repo/main.journal   # the journal file itself

# Optional: a chart-of-accounts journal of `account` directives. When set,
# /accounts serves declared accounts instead of accounts used in the journal.
ACCOUNTS_FILE=/path/to/journal-repo/accounts.journal

# API auth — a strong random secret; generate with: openssl rand -hex 32
BEARER_TOKEN=<strong-random-string>

# Currency symbol used in your journal
DEFAULT_CURRENCY=$

# hledger binary (only needed if it is not on PATH)
HLEDGER_BIN=/usr/local/bin/hledger

# Feature data files — plain JSON, committed to the journal repo like the
# journal itself. Point each at a path inside the repo; the loaders create
# the default keys on first write.
ENVELOPE_DATA_FILE=/path/to/journal-repo/envelopes.json   # see docs/envelopes.md
INBOX_DATA_FILE=/path/to/journal-repo/inbox.json          # see docs/transaction-inbox.md
```

`ENVELOPE_DATA_FILE` and `INBOX_DATA_FILE` are optional. Leave them unset if you
do not want the Envelopes or Transaction Inbox features. Their endpoints then
return `503`, and the rest of the app works as usual.

### Check it locally

```bash
source venv/bin/activate
uvicorn main:app --host 127.0.0.1 --port 8000 --env-file .env
```

```bash
# Health check (no auth required)
curl http://localhost:8000/health
# → {"status":"ok"}

# Balance (auth required)
curl -H "Authorization: Bearer YOUR_TOKEN" http://localhost:8000/balance
```

### Install it as a systemd service

```bash
sudo cp ~/hledger-wrapper/api/hledger-api.service /etc/systemd/system/
# Edit the service file to set your username and correct paths
sudo systemctl daemon-reload
sudo systemctl enable hledger-api
sudo systemctl start hledger-api
sudo systemctl status hledger-api
```

To read the logs:

```bash
journalctl -u hledger-api -f
```

---

## 2. Cloudflare Tunnel

The tunnel publishes FastAPI to the internet. The server keeps all inbound
ports closed, because the tunnel connects outward.

```bash
# Install cloudflared on the server
# https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/

# Authenticate
cloudflared tunnel login

# Create tunnel
cloudflared tunnel create hledger

# Route a subdomain to the tunnel
cloudflared tunnel route dns hledger api.yourdomain.com

# Install as a systemd service
cloudflared service install
```

Create `~/.cloudflared/config.yml`:

```yaml
tunnel: <your-tunnel-id>
credentials-file: /home/<user>/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: api.yourdomain.com
    service: http://localhost:8000
  - service: http_status:404
```

```bash
sudo systemctl start cloudflared
sudo systemctl enable cloudflared
```

Check it: `curl https://api.yourdomain.com/health` must return
`{"status":"ok"}`.

---

## 3. Cloudflare Access

Access stands in front of the tunnel. It stops unauthenticated requests before
they reach the server.

In the [Cloudflare Zero Trust dashboard](https://one.dash.cloudflare.com/):

1. **Applications → Add an application → Self-hosted**
   - Application name: hledger API
   - Domain: `api.yourdomain.com`
   - Session duration: 24 hours or longer

2. **Add a policy** that allows your email address, through a one-time PIN or
   your identity provider.

3. **Service Tokens → Create service token**
   - Name: hledger-worker
   - Copy the **Client ID** and the **Client Secret** now. Cloudflare shows the
     secret only once.

4. **Add a second policy** on the same application:
   - Action: Service Auth
   - Rule: Service Token → hledger-worker

The second policy lets the Worker call the API with the service token, so the
Worker does not go through the browser login.

---

## 4. Cloudflare Worker — secrets

`wrangler.jsonc` is committed and generic: it holds no email address and no
domain, so Workers Builds (continuous deployment from GitHub) can deploy with
it. Everything personal is a secret, and the domain is attached in the
dashboard (step 5).

```bash
cd hledger-worker
npm install

wrangler secret put API_BASE_URL
# → https://api.yourdomain.com

wrangler secret put BEARER_TOKEN
# → same value as BEARER_TOKEN in your .env

wrangler secret put CF_ACCESS_CLIENT_ID
# → Client ID from step 3

wrangler secret put CF_ACCESS_CLIENT_SECRET
# → Client Secret from step 3

wrangler secret put FORWARD_VERIFICATION_EMAIL
# → your own address (Transaction Inbox only)
```

`FORWARD_VERIFICATION_EMAIL` must be a verified destination in Email Routing. The email handler forwards Gmail's
forwarding-confirmation message to it, and it accepts mail from it as a manual
forward.

---

## 5. Deploy

```bash
cd hledger-worker
npm run deploy
# runs: vite build && wrangler deploy
```

`wrangler.jsonc` turns off the `workers.dev` and preview URLs, because they
would bypass any Access login on your domain. Attach your domain in the
dashboard: **Workers & Pages → hledger-worker → Settings → Domains & Routes →
Add → Custom domain**. Wrangler leaves it alone on later deploys.

### Continuous deployment (optional)

To deploy on every push, connect the repo under **Settings → Build** with
root directory `hledger-worker`. Builds use the committed `wrangler.jsonc` and
keep the secrets you set above. Never gitignore `wrangler.jsonc` while builds
are connected: without it the build deploys a Worker with no secrets and no
assets.

---

## 6. Check the whole path

1. Open your domain in a browser.
2. Confirm that the React app loads.
3. Tap **Sync**. The button spins, then shows a timestamp.
4. Open the Reports tab and tap **Balance**. Your account tree appears.
5. Install the app with "Add to Home Screen" on iOS or Android.

---

## Local development

```bash
cd hledger-worker
npm run dev
# Vite dev server on http://localhost:5173
# Worker runs via @cloudflare/vite-plugin
```

Put the same secrets in `hledger-worker/.dev.vars`:

```ini
API_BASE_URL=https://api.yourdomain.com
BEARER_TOKEN=your-token
CF_ACCESS_CLIENT_ID=your-client-id
CF_ACCESS_CLIENT_SECRET=your-client-secret
FORWARD_VERIFICATION_EMAIL=you@example.com
```

After you change the bindings in `wrangler.jsonc`:

```bash
npm run cf-typegen   # regenerates worker-configuration.d.ts
```

---

## API reference

These are the server paths. The Worker proxies them as `/api/...`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check (no auth) |
| `POST` | `/sync` | `git pull` + reload |
| `GET` | `/balance` | All account balances |
| `GET` | `/is` | Income statement |
| `GET` | `/monthly` | Monthly breakdown (depth 2) |
| `GET` | `/journal-span` | First and last transaction dates, the reference date, and whether the journal is live |
| `GET` | `/transactions` | `?month=YYYY-MM`; defaults to the reference month |
| `GET` | `/search` | `?q=<query>` full-text |
| `GET` | `/daily-totals` | `?from_date=&to_date=` (YYYY-MM-DD, inclusive) — activity for the heatmap |
| `POST` | `/add` | Append transaction, commit, push; returns `commit` |
| `POST` | `/undo` | `{commit}` reverts that save if nothing was written since |
| `GET` | `/accounts` | Account list (autocomplete) |
| `GET` | `/descriptions` | Recent descriptions (autocomplete) |
| `GET` | `/lookup` | `?description=<text>` — predicted postings |
| `GET` | `/envelopes` | Envelope balances + pending |
| `POST` | `/envelopes/scan` | Scan for unassigned transactions |
| `POST` | `/envelopes/assign` | Assign transaction to envelope(s) |
| `POST` | `/envelopes/transfer` | Transfer between envelopes |
| `POST` | `/envelopes/adjust` | Manual balance adjustment |
| `POST` | `/envelopes/dismiss` | Dismiss pending transaction |
| `POST` | `/envelopes/create` | Create envelope |
| `DELETE` | `/envelopes/<id>` | Delete envelope |

The inbox endpoints (`/inbox/...`) are in
[transaction-inbox.md](transaction-inbox.md). The envelope endpoints are
described in full in [envelopes.md](envelopes.md).

For the other reference documents, see the [documentation index](README.md).
