import { test } from 'node:test';
import assert from 'node:assert/strict';
import { txnAmount } from '../src/frontend/utils/format.ts';

const line = (paccount: string, q: number, acommodity = '$') => ({
	paccount,
	pamount: [{ acommodity, aquantity: { decimalMantissa: Math.round(q * 100), decimalPlaces: 2 } }],
}) as any;

test('multi-line expense txn sums every expense line', () => {
	const { val, commodity } = txnAmount([
		line('expenses:car:registration', 50),
		line('expenses:car:fuel', 25),
		line('expenses:car:carwash', 25),
		line('assets:chequing', -100),
	]);
	assert.equal(val, 100);
	assert.equal(commodity, '$');
});

test('expense line is used even when the asset line is listed first', () => {
	assert.equal(txnAmount([line('assets:chequing', -30), line('expenses:food', 30)]).val, 30);
});

test('single expense txn is unchanged', () => {
	assert.equal(txnAmount([line('expenses:food', 12.5), line('assets:chequing', -12.5)]).val, 12.5);
});

test('refund (negative expense) keeps its sign', () => {
	assert.equal(txnAmount([line('expenses:food', -10), line('assets:chequing', 10)]).val, -10);
});

test('income txn sums income lines', () => {
	const { val } = txnAmount([line('assets:chequing', 300), line('income:job', -200), line('income:bonus', -100)]);
	assert.equal(val, -300);
});

test('transfer uses the first posting', () => {
	assert.equal(txnAmount([line('assets:savings', 40), line('assets:chequing', -40)]).val, 40);
});

test('no postings gives zero', () => {
	assert.deepEqual(txnAmount([]), { val: 0, commodity: '$' });
});
