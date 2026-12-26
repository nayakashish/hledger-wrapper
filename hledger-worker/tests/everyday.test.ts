import { test } from 'node:test';
import assert from 'node:assert/strict';
import { covers, everydayRows, pendingKind, withAccount } from '../src/frontend/utils/everyday.ts';

test('covers itself and sub-accounts, not a longer name', () => {
	assert.equal(covers('assets:chequing', 'assets:chequing'), true);
	assert.equal(covers('assets:chequing', 'assets:chequing:joint'), true);
	assert.equal(covers('assets:chequing', 'assets:chequing2'), false);
});

test('rows list liquid accounts only, sorted, with on and history', () => {
	const rows = everydayRows(
		['assets:chequing', 'assets:invest:tfsa', 'expenses:food', 'equity:opening'],
		['assets:chequing', 'liabilities:card'],
		['assets:chequing', 'liabilities:card'],
	);
	assert.deepEqual(rows.map(r => [r.account, r.on, r.hasHistory, r.locked]), [
		['assets:chequing', true, true, true],
		['assets:invest:tfsa', false, false, false],
		['liabilities:card', true, true, true],
	]);
});

test('a new account with no history can be switched off again', () => {
	const [row] = everydayRows(['assets:chequing2'], [], ['assets:chequing2']);
	assert.equal(row.on, true);
	assert.equal(row.locked, false);
});

test('an account turned on by a parent entry names the parent', () => {
	const rows = everydayRows(['liabilities:holding:sam'], [], ['liabilities:holding']);
	const sam = rows.find(r => r.account === 'liabilities:holding:sam');
	assert.equal(sam?.on, true);
	assert.equal(sam?.via, 'liabilities:holding');
});

test('an off account with history is not locked', () => {
	const [row] = everydayRows([], ['assets:invest:tfsa'], []);
	assert.equal(row.hasHistory, true);
	assert.equal(row.locked, false);
});

test('withAccount adds and removes only that entry', () => {
	assert.deepEqual(withAccount(['assets:savings'], 'assets:chequing', true), ['assets:chequing', 'assets:savings']);
	assert.deepEqual(withAccount(['assets:chequing', 'assets:savings'], 'assets:chequing', false), ['assets:savings']);
	assert.deepEqual(withAccount(['assets:chequing'], 'assets:chequing', true), ['assets:chequing']);
});

test('pendingKind tells income from money in', () => {
	assert.equal(pendingKind({ type: 'income', accounts: ['income:job', 'assets:chequing'] }), 'income');
	assert.equal(pendingKind({ type: 'income', accounts: ['assets:chequing', 'assets:invest:tfsa'] }), 'money-in');
	assert.equal(pendingKind({ type: 'income', suggested_envelope: 'groceries', accounts: [] }), 'refund');
	assert.equal(pendingKind({ type: 'expense', accounts: [] }), 'expense');
});
