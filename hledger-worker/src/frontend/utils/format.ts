import type { Amount, Posting } from '../types';

export function extractAmount(amounts?: Amount[]): { val: number; commodity: string } {
	if (!amounts || amounts.length === 0) return { val: 0, commodity: '$' };
	const a = amounts[0];
	const val =
		typeof a.aquantity === 'object'
			? parseFloat(String(a.aquantity.decimalMantissa)) /
			  Math.pow(10, a.aquantity.decimalPlaces || 0)
			: parseFloat(String(a.aquantity)) || 0;
	return { val, commodity: a.acommodity || '$' };
}

const rootOf = (p: Posting) => (p.paccount || '').split(':')[0];

/** What a txn row shows: expense lines summed, else income lines, else the first line (transfers). */
export function txnAmount(postings: Posting[]): { val: number; commodity: string } {
	const lines = ['expenses', 'income']
		.map(root => postings.filter(p => rootOf(p) === root))
		.find(group => group.length > 0);
	if (!lines) return extractAmount(postings[0]?.pamount);
	const parts = lines.map(p => extractAmount(p.pamount));
	return { val: parts.reduce((sum, a) => sum + a.val, 0), commodity: parts[0].commodity };
}

export function fmtAmount(num: number, commodity = '$'): string {
	const abs = Math.abs(num).toFixed(2);
	const formatted =
		commodity + parseFloat(abs).toLocaleString('en-CA', { minimumFractionDigits: 2 });
	return num < 0 ? `-${formatted}` : formatted;
}

/** "Jan" for "2026-01". */
export function shortMonth(ym: string): string {
	return new Date(ym + '-01T00:00:00').toLocaleDateString('en-CA', { month: 'short' });
}

/** Compact axis label: 1.2k, 950. */
export function fmtK(v: number): string {
	if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1) + 'k';
	return String(Math.round(v));
}

export function amountClass(num: number): string {
	if (num > 0) return 'amount-positive';
	if (num < 0) return 'amount-negative';
	return 'amount-neutral';
}

/** YYYY-MM-DD in the device's local time zone (toISOString() is UTC). */
export function localDate(d: Date = new Date()): string {
	return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

export function formatSyncTime(isoString: string): string {
	const dt = new Date(isoString);
	const time = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
	const date = dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
	const isToday = dt.toDateString() === new Date().toDateString();
	return 'last synced ' + (isToday ? time : date + ' ' + time);
}
