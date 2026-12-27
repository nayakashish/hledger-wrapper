import type { PendingTxn } from '../types';

/** Mirrors the API's rule: an entry covers itself and its sub-accounts. Used only to draw the Settings rows. */
export function covers(entry: string, account: string): boolean {
	return account === entry || account.startsWith(entry + ':');
}

export interface EverydayRow {
	account: string;
	on: boolean;
	/** The list entry that turns this on, when it's a parent rather than the account itself. */
	via: string | null;
	hasHistory: boolean;
	/** On and has transactions: the API refuses to turn it off until the new year. */
	locked: boolean;
}

const LIQUID = /^(assets|liabilities):/;

/** Could count as everyday money: an assets or liabilities sub-account. */
export function isLiquidAccount(account: string): boolean {
	return LIQUID.test(account);
}

/** The Everyday switch's starting position for a newly declared account. Money
 * held for someone sits in an everyday account, so the debt has to count too. */
export function everydayByDefault(account: string): boolean {
	return account.startsWith('liabilities:holding:');
}

/** One row per assets or liabilities account, from declared, used and listed names. */
export function everydayRows(declared: string[], used: string[], everyday: string[]): EverydayRow[] {
	const names = new Set([...declared, ...used, ...everyday].filter(n => LIQUID.test(n)));
	const usedSet = new Set(used);
	return [...names].sort().map(account => {
		const entry = everyday.find(e => covers(e, account)) ?? null;
		// A parent turned on covers a child with history too, so lock it as well.
		const hasHistory = usedSet.has(account) || used.some(u => covers(account, u));
		return {
			account,
			on: entry !== null,
			via: entry !== null && entry !== account ? entry : null,
			hasHistory,
			locked: entry !== null && hasHistory,
		};
	});
}

export type PendingKind = 'expense' | 'income' | 'refund' | 'money-in';

/** An inflow with no income posting, such as a TFSA withdrawal, is money in, not income. */
export function pendingKind(txn: Pick<PendingTxn, 'type' | 'suggested_envelope' | 'accounts'>): PendingKind {
	if (txn.type === 'expense') return 'expense';
	if (txn.suggested_envelope) return 'refund';
	return (txn.accounts || []).some(a => a.startsWith('income')) ? 'income' : 'money-in';
}
