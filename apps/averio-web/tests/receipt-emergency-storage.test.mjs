import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function fixture() {
    const values = new Map();
    let now = 1000000;
    const context = {
        exports: {},
        Date: { now: () => now },
        sessionStorage: {
            get length() { return values.size; },
            key: i => [...values.keys()][i] ?? null,
            getItem: key => values.get(key) ?? null,
            setItem: (key, value) => values.set(key, value),
            removeItem: key => values.delete(key),
        },
    };
    const source = fs.readFileSync(new URL('../src/shared/receipts/receiptEmergencyStorage.ts', import.meta.url), 'utf8');
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
    const payload = JSON.stringify({ schemaVersion: 1, accountId: '', merchant: 'Example', note: '', activityId: '',
        occurredOn: '', receiptCurrency: 'EUR', reviewedTotal: '9', visibility: 'Household',
        items: [{ key: 'one', description: 'Bread', categoryId: '', amount: '9', personalAmount: null }],
        selectedLabelIds: [], checkedItems: {}, discountTargets: {}, discountEligibleItems: {} });
    return { api: context.exports, values, payload, advance: ms => { now += ms; } };
}

test('emergency copy is scoped by user, household and scan, expires and clears on logout', () => {
    const { api, values, payload, advance } = fixture();
    api.writeReceiptEmergencyCopy('a:h:s', 'scan-v1', 'review-v1', payload);
    assert.equal(api.readReceiptEmergencyCopy('a:h:s').payload, payload);
    assert.equal(api.readReceiptEmergencyCopy('a:h:s').baseVersion, 'review-v1');
    assert.equal(api.readReceiptEmergencyCopy('b:h:s'), null);
    assert.equal(api.readReceiptEmergencyCopy('a:other:s'), null);
    advance(15 * 60 * 1000);
    assert.equal(api.readReceiptEmergencyCopy('a:h:s'), null);
    assert.equal(values.size, 0);
    api.writeReceiptEmergencyCopy('a:h:s', 'scan-v1', null, payload);
    values.set('unrelated', 'keep');
    api.clearReceiptEmergencyCopies();
    assert.equal(values.size, 1);
    assert.equal(values.get('unrelated'), 'keep');
});

test('private, malformed and personal-money payloads are never stored', () => {
    const { api, values, payload } = fixture();
    for (const invalid of ['{', payload.replace('"Household"', '"Private"'), payload.replace('"personalAmount":null', '"personalAmount":"1"')])
        api.writeReceiptEmergencyCopy('a:h:s', 'scan-v1', null, invalid);
    assert.equal(values.size, 0);
    api.writeReceiptEmergencyCopy('a:h:s', 'scan-v1', null, payload);
    api.removeReceiptEmergencyCopy('a:h:s');
    assert.equal(values.size, 0);
});
