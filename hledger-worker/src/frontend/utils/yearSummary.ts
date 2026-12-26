import type { DailyTotal, MonthlyData } from '../types';
import { extractAmount, shortMonth } from './format.ts';

export interface MonthPoint {
	month: string;
	ym: string;
	income: number;
	expenses: number;
	net: number;
}

export interface YearTotals {
	income: number;
	expenses: number;
	net: number;
	/** Share of income kept, or null when there was no income. */
	savingsRate: number | null;
}

export interface CategoryTotal {
	cat: string;
	total: number;
	share: number;
}

function ymIndex(monthly: MonthlyData): Record<string, number> {
	const map: Record<string, number> = {};
	monthly.prDates.forEach((dateRange, idx) => {
		const ym = dateRange[0]?.contents?.slice(0, 7) ?? '';
		if (ym) map[ym] = idx;
	});
	return map;
}

/** Income and expense totals for each of `months`, from GET /monthly. */
export function buildMonthPoints(monthly: MonthlyData | null, months: string[]): MonthPoint[] {
	const income: Record<string, number> = {};
	const expenses: Record<string, number> = {};

	if (monthly) {
		const idxOf = ymIndex(monthly);
		monthly.prRows.forEach(row => {
			const isIncome = row.prrName.startsWith('income');
			const isExpense = row.prrName.startsWith('expenses');
			if (!isIncome && !isExpense) return;
			months.forEach(ym => {
				const idx = idxOf[ym];
				if (idx === undefined) return;
				const val = Math.abs(extractAmount(row.prrAmounts?.[idx] ?? []).val);
				if (isIncome) income[ym] = (income[ym] ?? 0) + val;
				else expenses[ym] = (expenses[ym] ?? 0) + val;
			});
		});
	}

	return months.map(ym => ({
		month: shortMonth(ym),
		ym,
		income: income[ym] ?? 0,
		expenses: expenses[ym] ?? 0,
		net: (income[ym] ?? 0) - (expenses[ym] ?? 0),
	}));
}

export function yearTotals(points: MonthPoint[]): YearTotals {
	const income = points.reduce((s, p) => s + p.income, 0);
	const expenses = points.reduce((s, p) => s + p.expenses, 0);
	const net = income - expenses;
	return { income, expenses, net, savingsRate: income > 0 ? net / income : null };
}

/** Each month's net plus the total saved so far that year. */
export function withRunningTotal(points: MonthPoint[]): (MonthPoint & { saved: number })[] {
	let saved = 0;
	return points.map(p => {
		saved += p.net;
		return { ...p, saved };
	});
}

/** Top-level expense categories over `months`, largest first, with their share of all spending. */
export function categoryTotals(monthly: MonthlyData | null, months: string[]): CategoryTotal[] {
	if (!monthly) return [];
	const idxOf = ymIndex(monthly);
	const totals: Record<string, number> = {};
	monthly.prRows.forEach(row => {
		if (!row.prrName.startsWith('expenses:')) return;
		const cat = row.prrName.split(':')[1];
		if (!cat) return;
		months.forEach(ym => {
			const idx = idxOf[ym];
			if (idx === undefined) return;
			totals[cat] = (totals[cat] ?? 0) + Math.abs(extractAmount(row.prrAmounts?.[idx] ?? []).val);
		});
	});
	const all = Object.values(totals).reduce((s, v) => s + v, 0);
	return Object.entries(totals)
		.filter(([, total]) => total > 0.005)
		.map(([cat, total]) => ({ cat, total, share: all > 0 ? total / all : 0 }))
		.sort((a, b) => b.total - a.total);
}

/** The highest and lowest month by `key`, skipping months with nothing in them. */
export function monthExtremes(
	points: MonthPoint[],
	key: 'income' | 'expenses',
): { high: MonthPoint; low: MonthPoint } | null {
	const active = points.filter(p => p[key] > 0.005);
	if (active.length < 2) return null;
	const sorted = [...active].sort((a, b) => b[key] - a[key]);
	return { high: sorted[0], low: sorted[sorted.length - 1] };
}

/** Distinct years in a month list, oldest first. */
export function yearsOf(months: string[]): string[] {
	return Array.from(new Set(months.map(m => m.slice(0, 4))));
}

export function transactionCount(dailyTotals: DailyTotal[] | null, year: string): number | null {
	if (!dailyTotals) return null;
	return dailyTotals.filter(d => d.date.startsWith(year)).reduce((s, d) => s + d.count, 0);
}
