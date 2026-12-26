import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const context = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/features/receipts/receiptRecovery.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const { receiptRecoveryChanges } = context.exports;
const review = () => ({ accountId: 'bank', merchant: 'Shop', occurredOn: '2026-12-26', receiptCurrency: 'EUR',
    reviewedTotal: '10', note: '', visibility: 'Household', selectedLabelIds: [], checkedItems: {}, discountTargets: {}, discountEligibleItems: {},
    items: [{ key: 'one', description: 'Bread', categoryId: 'food', amount: '10', personalAmount: null }] });

test('recovery compares meaningful fields against saved values without exposing internal signatures', () => {
    const saved = review();
    const local = { ...saved, reviewedTotal: '12', items: [{ ...saved.items[0], amount: '12' }], checkedItems: { one: 'signature' } };
    const changes = receiptRecoveryChanges(local, saved);
    assert.equal(changes.length, 2);
    assert.equal(changes.find(row => row.field === 'amount').saved, '10');
    assert.equal(changes.find(row => row.field === 'amount').local, '12');
    assert.equal(changes.find(row => row.field === 'amount').item, '1. Bread');
    assert.equal(JSON.stringify(changes).includes('signature'), false);
});

test('recovery retains additions, deletions and human-readable discount assignments', () => {
    const saved = review();
    saved.items.push({ ...saved.items[0], key: 'two', description: 'Milk' });
    saved.discountTargets[0] = 'two';
    const local = { ...review(), items: [{ ...saved.items[0] }, { ...saved.items[0], key: 'three', description: 'Eggs' }],
        discountTargets: { 0: 'one' }, discountEligibleItems: { 0: ['one', 'three'] } };
    const changes = receiptRecoveryChanges(local, saved);
    assert.equal(changes.find(row => row.field === 'removedItem').saved, 'Milk');
    assert.equal(changes.find(row => row.field === 'addedItem').local, 'Eggs');
    assert.equal(changes.find(row => row.field === 'discountTarget').saved, 'Milk');
    assert.equal(changes.find(row => row.field === 'discountTarget').local, 'Bread');
    assert.equal(changes.find(row => row.field === 'discountEligibleItems').local.join(', '), 'Bread, Eggs');
    assert.equal(receiptRecoveryChanges(saved, saved).length, 0);
});
