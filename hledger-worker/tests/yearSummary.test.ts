import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildMonthPoints, categoryTotals, monthExtremes, transactionCount, withRunningTotal, yearsOf, yearTotals,
} from '../src/frontend/utils/yearSummary.ts';

const MONTHS = ['2025-01', '2025-02', '2025-03'];

// hledger `balance --monthly` JSON: one period per month, income negative.
function monthly(rows: Record<string, number[]>) {
	return {
		prDates: MONTHS.map(ym => [{ contents: `${ym}-01` }, { contents: '' }]),
		prRows: Object.entries(rows).map(([prrName, vals]) => ({
			prrName,
			prrAmounts: vals.map(v => [{ acommodity: '$', aquantity: v }]),
		})),
	} as any;
}

const DATA = monthly({
	'income:salary': [-3000, -3000, 0],
	'expenses:food': [400, 600, 500],
	'expenses:rent': [1500, 1500, 1500],
});

test('month points sum income and expenses per month', () => {
	const points = buildMonthPoints(DATA, MONTHS);
	assert.deepEqual(points.map(p => [p.income, p.expenses, p.net]), [
		[3000, 1900, 1100],
		[3000, 2100, 900],
		[0, 2000, -2000],
	]);
});

test('a month with no income gives a negative net, not NaN', () => {
	const points = buildMonthPoints(DATA, ['2025-03']);
	assert.equal(points[0].net, -2000);
});

test('months missing from the data are zero', () => {
	const points = buildMonthPoints(DATA, ['2025-12']);
	assert.deepEqual([points[0].income, points[0].expenses], [0, 0]);
});

test('year totals and savings rate', () => {
	const t = yearTotals(buildMonthPoints(DATA, MONTHS));
	assert.equal(t.income, 6000);
	assert.equal(t.expenses, 6000);
	assert.equal(t.net, 0);
	assert.equal(t.savingsRate, 0);
});

test('savings rate is null with no income', () => {
	assert.equal(yearTotals(buildMonthPoints(DATA, ['2025-03'])).savingsRate, null);
});

test('running total adds each month', () => {
	const saved = withRunningTotal(buildMonthPoints(DATA, MONTHS)).map(p => p.saved);
	assert.deepEqual(saved, [1100, 2000, 0]);
});

test('categories sorted largest first with shares', () => {
	const cats = categoryTotals(DATA, MONTHS);
	assert.deepEqual(cats.map(c => c.cat), ['rent', 'food']);
	assert.equal(cats[0].total, 4500);
	assert.equal(cats[0].share, 0.75);
});

test('categories with no spending are left out', () => {
	assert.deepEqual(categoryTotals(monthly({ 'expenses:gifts': [0, 0, 0] }), MONTHS), []);
});

test('extremes skip empty months', () => {
	const income = monthExtremes(buildMonthPoints(DATA, MONTHS), 'income');
	assert.notEqual(income?.low.ym, '2025-03');
});

test('extremes need at least two months with data', () => {
	assert.equal(monthExtremes(buildMonthPoints(DATA, ['2025-01', '2025-03']), 'income'), null);
});

test('extremes pick the highest and lowest month', () => {
	const e = monthExtremes(buildMonthPoints(DATA, MONTHS), 'expenses');
	assert.equal(e?.high.ym, '2025-02');
	assert.equal(e?.low.ym, '2025-01');
});

test('years of a multi-year month list, oldest first', () => {
	assert.deepEqual(yearsOf(['2024-11', '2024-12', '2025-01']), ['2024', '2025']);
});

test('transaction count for one year', () => {
	const daily = [
		{ date: '2024-12-31', count: 3, total: 0 },
		{ date: '2025-01-01', count: 2, total: 0 },
		{ date: '2025-06-01', count: 4, total: 0 },
	];
	assert.equal(transactionCount(daily, '2025'), 6);
	assert.equal(transactionCount(null, '2025'), null);
});
