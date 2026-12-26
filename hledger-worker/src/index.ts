/**
 * hledger Worker
 *
 * Responsibilities:
 * 1. Handle /api/* — proxy to home FastAPI server via Cloudflare Tunnel,
 *    injecting auth secrets server-side so they never reach the browser
 * 2. Handle inbound email (Cloudflare Email Routing) — parse bank alert
 *    emails and push them to the FastAPI transaction inbox
 * 3. Fall through to Workers Assets for the React SPA
 *
 * Secrets (set via `wrangler secret put <name>`):
 *   API_BASE_URL            - e.g. https://hledger-api.example.com
 *   BEARER_TOKEN            - the token your FastAPI validates
 *   CF_ACCESS_CLIENT_ID     - Cloudflare Access service token ID
 *   CF_ACCESS_CLIENT_SECRET - Cloudflare Access service token secret
 *   FORWARD_VERIFICATION_EMAIL - the owner's own address: where Gmail's
 *                                forwarding-confirmation emails get sent,
 *                                and the trusted sender for manual forwards
 *
 * Assets binding (set in wrangler.jsonc):
 *   ASSETS                  - Workers Assets binding (serves built React app)
 */

import PostalMime from 'postal-mime';

export interface Env {
	API_BASE_URL: string;
	BEARER_TOKEN: string;
	CF_ACCESS_CLIENT_ID: string;
	CF_ACCESS_CLIENT_SECRET: string;
	FORWARD_VERIFICATION_EMAIL: string;
	ASSETS: Fetcher;
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);

		// API proxy routes — forward to FastAPI with injected auth
		if (url.pathname.startsWith('/api/')) {
			return proxyToApi(request, url, env);
		}

		// Everything else served by Workers Assets (the React SPA)
		return env.ASSETS.fetch(request);
	},

	async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
		return handleEmail(message, env);
	},
} satisfies ExportedHandler<Env>;

// ---------------------------------------------------------------------------
// Proxy handler — forwards to FastAPI with auth headers injected
// ---------------------------------------------------------------------------

// A half-open tunnel can leave a request hanging. Long enough for a slow
// write (git push), short enough that the app shows the server as down
// instead of spinning.
const UPSTREAM_TIMEOUT_MS = 15_000;

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json',
			'Access-Control-Allow-Origin': '*',
		},
	});
}

function apiAuthHeaders(env: Env): Record<string, string> {
	return {
		'Content-Type': 'application/json',
		'CF-Access-Client-Id': env.CF_ACCESS_CLIENT_ID,
		'CF-Access-Client-Secret': env.CF_ACCESS_CLIENT_SECRET,
		'Authorization': `Bearer ${env.BEARER_TOKEN}`,
	};
}

async function proxyToApi(request: Request, url: URL, env: Env): Promise<Response> {
	const apiPath = url.pathname.replace(/^\/api/, '');
	const targetUrl = `${env.API_BASE_URL}${apiPath}${url.search}`;

	const headers = apiAuthHeaders(env);
	// Lets a retried save reach the API with its first attempt's key, so it isn't added twice.
	const idempotencyKey = request.headers.get('Idempotency-Key');
	if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

	const proxyRequest = new Request(targetUrl, {
		method: request.method,
		headers,
		body: request.method !== 'GET' && request.method !== 'HEAD'
			? await request.text()
			: undefined,
	});

	try {
		const response = await fetch(proxyRequest, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
		return new Response(response.body, {
			status: response.status,
			headers: {
				'Content-Type': 'application/json',
				'Access-Control-Allow-Origin': '*',
			},
		});
	} catch (e) {
		// A real error status, not 200, so the app can tell the server is down.
		const timedOut = e instanceof Error && e.name === 'TimeoutError';
		return jsonResponse(
			{ detail: timedOut ? 'API timed out' : 'Failed to reach API' },
			timedOut ? 504 : 502,
		);
	}
}

// ---------------------------------------------------------------------------
// Email handler — bank alerts arrive via Gmail auto-forward to the
// Email Routing address, get parsed, and land in the FastAPI inbox.
//
// Gmail is the origin of the forward, so alerts are NOT forwarded back to
// Gmail (that would re-trigger the forwarding filter and loop). The only
// thing forwarded is Gmail's own forwarding-confirmation email, needed
// once to verify the auto-forward destination.
// ---------------------------------------------------------------------------

interface ParsedAlert {
	amount: number;
	merchant: string;
	card_last4: string;
	bank: string;
}

interface BankParser {
	bank: string;
	fromMatch: RegExp; // tested against the original From header address
	parse: (subject: string, body: string) => ParsedAlert | null;
}

// One bank can word its alerts several ways, and the fields do not keep their
// order between them — so each shape carries which group holds what rather
// than relying on a fixed 1/2/3.
interface AlertPattern {
	re: RegExp;
	amount: number;
	merchant: number;
	card: number;
}

const CIBC_PATTERNS: AlertPattern[] = [
	// Purchase:
	//   "... your <card> ending in 0000 for $00.00 at MERCHANT NAME."
	{
		re: /ending in (\d{4}) for \$([\d,]+\.\d{2}) at (.+?)\.(?:\s|$)/i,
		card: 1, amount: 2, merchant: 3,
	},
	// Preauthorized payment (subscriptions and the like):
	//   "... a preauthorized payment of $00.00 to MERCHANT on your <card> ending in 0000."
	// The merchant is non-greedy up to " on your ", and the card digits are
	// held to the same sentence so a later "ending in" cannot be picked up.
	{
		re: /payment of \$([\d,]+\.\d{2}) to (.+?) on your [^.]*?ending in (\d{4})/i,
		amount: 1, merchant: 2, card: 3,
	},
];

const BANK_PARSERS: BankParser[] = [
	{
		bank: 'cibc',
		fromMatch: /@(?:[a-z0-9-]+\.)*cibc\.(?:com|ca)$/i,
		parse: (_subject, body) => {
			const flat = body.replace(/\s+/g, ' ');
			for (const p of CIBC_PATTERNS) {
				const m = flat.match(p.re);
				if (!m) continue;
				return {
					amount: parseFloat(m[p.amount].replace(/,/g, '')),
					merchant: m[p.merchant].trim(),
					card_last4: m[p.card],
					bank: 'cibc',
				};
			}
			return null;
		},
	},
];

// Gmail sends the auto-forward confirmation from forwarding-noreply@google.com
const VERIFICATION_FROM = /@google\.com$/i;

const ALERT_TIMEZONE = 'America/Toronto';

function alertDate(emailDate: string | undefined): string {
	const parsed = emailDate ? new Date(emailDate) : new Date();
	const d = isNaN(parsed.getTime()) ? new Date() : parsed;
	// en-CA formats as YYYY-MM-DD
	return new Intl.DateTimeFormat('en-CA', { timeZone: ALERT_TIMEZONE }).format(d);
}

function stripHtml(html: string): string {
	return html
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ');
}

// A manually forwarded alert has the owner as the From header and the
// original sender inside the "Forwarded message" block. Returns the embedded
// From address and Date line, or null if the body is not a forward.
function unwrapForwarded(body: string): { fromAddr: string; date?: string } | null {
	const block = body.match(/Forwarded message[\s\S]{0,500}/i);
	if (!block) return null;
	const fromLine = block[0].match(/From:([^\n]*)/i);
	if (!fromLine) return null;
	const bracketed = fromLine[1].match(/<\s*([\w.+-]+@[\w.-]+)\s*>/);
	const bare = fromLine[1].match(/[\w.+-]+@[\w.-]+/);
	const fromAddr = bracketed ? bracketed[1] : bare ? bare[0] : null;
	if (!fromAddr) return null;
	const date = block[0].match(/Date:\s*([^\n]+)/i);
	return {
		fromAddr,
		// Gmail writes "Wed, Jun 4, 2025 at 3:02 PM" — Date() chokes on "at"
		date: date ? date[1].replace(/\bat\b/i, '').trim() : undefined,
	};
}

async function handleEmail(message: ForwardableEmailMessage, env: Env): Promise<void> {
	const email = await PostalMime.parse(message.raw);
	// Gmail filter auto-forwarding rewrites the envelope sender but preserves
	// the original From header, so the bank is identified from the parsed header.
	const fromAddr = email.from?.address ?? message.from;

	if (VERIFICATION_FROM.test(fromAddr)) {
		await message.forward(env.FORWARD_VERIFICATION_EMAIL);
		return;
	}

	const subject = email.subject ?? '';
	const body = email.text ?? stripHtml(email.html ?? '');
	let dateHeader = email.date;

	let parser = BANK_PARSERS.find(p => p.fromMatch.test(fromAddr));

	// Manually forwarded alert from the owner (testing / backfilling old
	// alerts): trust the From line embedded in the forwarded block instead.
	if (!parser && fromAddr.toLowerCase() === env.FORWARD_VERIFICATION_EMAIL.toLowerCase()) {
		const inner = unwrapForwarded(body);
		if (inner) {
			parser = BANK_PARSERS.find(p => p.fromMatch.test(inner.fromAddr));
			if (inner.date && !isNaN(new Date(inner.date).getTime())) {
				dateHeader = inner.date;
			}
		}
	}

	if (!parser) {
		// Unknown sender — the address will leak eventually; drop silently
		return;
	}

	const alert = parser.parse(subject, body);

	const payload = {
		amount: alert?.amount ?? 0,
		merchant: alert?.merchant ?? (subject || `Unparsed ${parser.bank} alert`),
		card_last4: alert?.card_last4 ?? '',
		bank: parser.bank,
		txn_date: alertDate(dateHeader),
		email_message_id: email.messageId ?? '',
		raw_subject: subject,
		parsed: alert !== null,
	};

	// An ingest failure must NOT propagate out of the email handler. Throwing
	// temp-fails the inbound SMTP session, so Gmail retries for ~72h and spams
	// a "Delivery incomplete" bounce notice on every attempt (this is what the
	// 530 outage looked like: the home server / tunnel was down for hours).
	// Instead we swallow it and log at error level — with observability enabled
	// (wrangler.jsonc) this surfaces in Workers Logs for our own visibility,
	// without touching the SMTP result. The original alert is still in Gmail,
	// so recovery is a manual re-forward to the alerts address once the server
	// is back; server-side dedup (email_message_id) makes that re-send a no-op
	// if the item actually did land.
	const label = `${parser.bank}, msg ${payload.email_message_id || 'none'}`;
	try {
		const r = await fetch(`${env.API_BASE_URL}/inbox/ingest`, {
			method: 'POST',
			headers: apiAuthHeaders(env),
			body: JSON.stringify(payload),
		});
		if (!r.ok) {
			console.error(`inbox ingest failed: ${r.status} (${label})`);
		}
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		console.error(`inbox ingest error: ${detail} (${label})`);
	}
}
