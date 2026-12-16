import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalDates, monthRange } from '../src/frontend/utils/journalSpan.ts';

test('monthRange crosses a year boundary', () => {
	assert.deepEqual(monthRange('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
});

test('monthRange with the end before the start is empty', () => {
	assert.deepEqual(monthRange('2026-03', '2026-02'), []);
});

test('no span falls back to today, as before spans existed', () => {
	const d = journalDates(null, '2026-12-16');
	assert.equal(d.refMonth, '2026-12');
	assert.equal(d.isLive, true);
	assert.deepEqual(d.months, ['2026-12']);
	assert.equal(d.chartMonths.length, 12);
	assert.equal(d.heatmapStart, '2026-01-01');
	assert.equal(d.heatmapEnd, '2026-12-16');
});

test('finished year opens on its last month and draws the whole year', () => {
	const d = journalDates({ first: '2025-01-03', last: '2025-12-30', ref_date: '2025-12-30', live: false }, '2026-12-16');
	assert.equal(d.refMonth, '2025-12');
	assert.equal(d.isLive, false);
	assert.equal(d.months[0], '2025-01');
	assert.equal(d.months.at(-1), '2025-12');
	assert.deepEqual(d.chartMonths, d.months);
	assert.equal(d.heatmapStart, '2025-01-01');
	assert.equal(d.heatmapEnd, '2025-12-31');
});

test('live journal early in a month with no entries yet still lists today\'s month', () => {
	const d = journalDates({ first: '2026-01-02', last: '2026-11-28', ref_date: '2026-12-02', live: true }, '2026-12-02');
	assert.equal(d.months.at(-1), '2026-12');
	assert.equal(d.heatmapEnd, '2026-12-02');
});

test('multi-year journal lists every month but charts only the reference year', () => {
	const d = journalDates({ first: '2024-03-01', last: '2026-05-20', ref_date: '2026-05-20', live: false }, '2027-01-10');
	assert.equal(d.months.length, 10 + 12 + 5);
	assert.deepEqual(d.chartMonths, ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']);
	assert.equal(d.heatmapStart, '2024-01-01');
	assert.equal(d.heatmapEnd, '2026-12-31');
});

test('future-dated entries extend the month list past the reference date', () => {
	const d = journalDates({ first: '2026-01-01', last: '2027-01-15', ref_date: '2026-12-16', live: true }, '2026-12-16');
	assert.equal(d.refMonth, '2026-12');
	assert.equal(d.months.at(-1), '2027-01');
});
