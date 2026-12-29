import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(file, imports = {}) {
    const code = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = { exports: {}, require: name => {
        if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
        return imports[name];
    } };
    vm.runInNewContext(code, context);
    return context.exports;
}
const money = load('../src/shared/money/decimalAmount.ts');
const { receiptInboxRows, receiptPageSize } = load('../src/features/receipts/receiptInbox.ts');

test('receipt inbox separates history, keeps failures actionable and deduplicates overlapping pages', () => {
    const scans = ['Posted', 'Ready', 'Discarded', 'Failed', 'Queued', 'Expired', 'Processing', 'Uploading'].map((status, index) => ({
        id: String(index), status, createdAt: '2026-11-02T08:00:00Z',
    }));
    const active = receiptInboxRows([...scans, scans[1]], false);
    assert.deepEqual(Array.from(active, scan => scan.status), ['Ready', 'Failed', 'Queued', 'Processing', 'Uploading']);
    assert.deepEqual(Array.from(receiptInboxRows(scans, true), scan => scan.status), ['Posted', 'Discarded', 'Expired']);
    assert.equal(receiptInboxRows(scans, false, 'Queued').length, 1);
    assert.equal(receiptInboxRows(scans, true, 'Ready').length, 0);
    assert.equal(receiptPageSize, 10);
});
const { discountsExplainDifference, receiptCategoryHints, assignReceiptDiscounts, normalizeReceiptAmount, receiptItems, receiptReconciles, receiptAllocationChanged, receiptItemCheckSignature, receiptDiscountReview, savedReceiptReviewSummary, receiptReviewSummary, receiptReviewedGross, receiptCategoryMemoryUnavailable, suggestReceiptCategory, suggestReceiptDiscountItem } = load('../src/features/receipts/receiptReview.ts', {
    '../../shared/money/decimalAmount': money,
});

test('whole-receipt vouchers allocate after product discounts and category totals use net prices', () => {
    const items = ['399', '399', '699', '2756'].map((amount, index) => ({
        amount, originalAmount: amount, description: 'Item ' + index, categoryId: index < 3 ? 'food' : 'home',
    }));
    const discounts = ['-50', '-44', '-44', '-600', '-500'].map(amount => ({ amount }));
    const whole = { kind: 'receipt', eligibleItems: [0, 1, 2, 3] };
    const targets = [2, 1, 0, whole, whole];
    const result = assignReceiptDiscounts(items, discounts, targets, '3015', 'HUF');
    assert.equal(result.map(item => item.amount).join(), '260,260,476,2019');
    assert.equal(result.map(item => item.receiptDiscountAmount).join(), '-95,-95,-173,-737');
    assert.equal(result.map(item => item.productDiscountAmount).join(), '-44,-44,-50,');
    assert.equal(money.sumDecimalAmounts(result.filter(item => item.categoryId === 'food').map(item => item.amount)), '996');
    assert.equal(money.sumDecimalAmounts(result.filter(item => item.categoryId === 'home').map(item => item.amount)), '2019');
    assert.equal(money.sumDecimalAmounts(result.map(item => item.amount)), '3015');
    assert.equal(items.map(item => item.amount).join(), '399,399,699,2756', 'Printed item amounts remain unchanged.');
    assert.equal(assignReceiptDiscounts(result, discounts, targets, '3015', 'HUF').map(item => item.amount).join(), '260,260,476,2019');
    const merged = assignReceiptDiscounts(items, discounts.slice(0, 3).concat([{ amount: '-1100' }]), [2, 1, 0, whole], '3015', 'HUF');
    assert.equal(merged.map(item => item.amount).join(), result.map(item => item.amount).join(), 'Splitting a voucher cannot change rounding.');
    const reordered = assignReceiptDiscounts(items, [discounts[3], discounts[1], discounts[4], discounts[0], discounts[2]],
        [whole, 1, whole, 2, 0], '3015', 'HUF');
    assert.equal(reordered.map(item => item.amount).join(), result.map(item => item.amount).join(), 'Product reductions precede receipt vouchers regardless of row order.');
});

test('receipt-voucher eligibility, minor units and largest-remainder rounding are exact', () => {
    const whole = eligibleItems => ({ kind: 'receipt', eligibleItems });
    const items = [{ amount: '100' }, { amount: '200' }, { amount: '50', isReceiptDeposit: true }];
    const result = assignReceiptDiscounts(items, [{ amount: '-60' }], [whole([0, 1])], '290', 'HUF');
    assert.equal(result.map(item => item.amount).join(), '80,160,50', 'Excluded deposits retain their full value.');
    const moved = assignReceiptDiscounts(result, [{ amount: '-60' }], [whole([1])], '290', 'HUF');
    assert.equal(moved.map(item => item.amount).join(), '100,140,50', 'Eligibility can be revised safely.');
    for (const currency of ['EUR', 'USD']) {
        const cents = assignReceiptDiscounts([{ amount: '1' }, { amount: '1' }, { amount: '1' }],
            [{ amount: '-0.01' }], [whole([0, 1, 2])], '2.99', currency);
        assert.equal(cents.map(item => item.amount).join(), '0.99,1,1', 'Equal remainders use stable receipt item order.');
    }
    const zeroShare = assignReceiptDiscounts([{ amount: '1' }, { amount: '1000' }], [{ amount: '-1' }], [whole([0, 1])], '1000', 'HUF');
    assert.equal(zeroShare[0].receiptDiscountAmount, '0');
    assert.equal(zeroShare[0].receiptLevelDiscountIndices.join(), '0', 'Zero-rounded shares still retain eligibility.');
    const large = assignReceiptDiscounts([{ amount: '99999999999999.99' }, { amount: '99999999999999.99' }],
        [{ amount: '-0.03' }], [whole([0, 1])], '199999999999999.95', 'EUR');
    assert.equal(large.map(item => item.amount).join(), '99999999999999.97,99999999999999.98', 'No floating-point conversion for large amounts.');
    for (const eligible of [[], [0, 0], [-1], [3]]) assert.equal(assignReceiptDiscounts(items, [{ amount: '-60' }], [whole(eligible)], '290', 'HUF'), null);
    const fullyDiscounted = assignReceiptDiscounts(items, [{ amount: '-100' }], [whole([0])], '250', 'HUF');
    assert.equal(fullyDiscounted[0].amount, '0', 'A fully discounted line stays visible in review.');
    assert.equal(receiptReconciles('250', fullyDiscounted), true);
    const basketCharge = assignReceiptDiscounts([{ amount: '750', description: 'Minimum basket' }, { amount: '60115', description: 'Shopping' }],
        [{ amount: '-750' }], [0], '60115', 'HUF');
    assert.equal(basketCharge[0].amount, '0', 'A manually added basket charge can be fully discounted.');
    assert.equal(basketCharge[0].originalAmount, '750');
    assert.equal(receiptReconciles('60115', basketCharge), true);
    assert.equal(receiptReconciles('250', [{ amount: '0' }, { amount: '250' }]), false, 'An unexplained zero item is invalid.');
    assert.equal(receiptReconciles('250', [{ ...fullyDiscounted[0], originalAmount: '101' }, fullyDiscounted[1]]), false,
        'Typing zero into a partially discounted item does not make it fully discounted.');
    assert.equal(assignReceiptDiscounts(items, [{ amount: '-0.5' }], [whole([0, 1])], '349.5', 'HUF'), null);
    assert.equal(assignReceiptDiscounts(items, [{ amount: '-0.001' }], [whole([0, 1])], '349.999', 'EUR'), null);
    assert.equal(assignReceiptDiscounts(items, [{ amount: '-60' }], [whole([0, 1])], '291', 'HUF'), null, 'A proposal must reconcile exactly.');
    assert.equal(assignReceiptDiscounts([{ amount: '1' }], [{ amount: '-999999999999999' }, { amount: '-999999999999999' }],
        [0, 0], '2', 'HUF'), null, 'Out-of-range intermediate values fail safely without crashing the editor.');
});

test('voucher payments are not discounts and unassigned voucher scope is never guessed', () => {
    const draft = { total: '10', lines: [
        { kind: 'Item', description: 'Green apples', amount: '10' },
        { kind: 'Payment', description: 'Purchased gift card voucher', amount: '4' },
        { kind: 'Payment', description: 'Bank card', amount: '6' },
    ] };
    assert.equal(receiptItems(draft)[0].amount, '10', 'Payment with a prepaid card does not reduce category spending.');
    assert.equal(suggestReceiptDiscountItem('CC UTALVANY 600 Ft', [{ description: 'Green apples' }]), -1);
    assert.equal(suggestReceiptDiscountItem('Green apples discount', [{ description: 'Green apples' }]), 0);
    assert.equal(suggestReceiptDiscountItem('Green apples discount', [{ description: 'Green apples', isReceiptDeposit: true }]), -1);
});

test('receipt review retains each product and deposit price in source order', () => {
    const pairs = [
        ['Vegyes viragmez', '1999', 'Item'], ['Narancsle 100%', '599', 'Item'],
        ['Visszav.dij KF 1db', '50', 'Deposit'], ['Coca-Cola 0,5l', '419', 'Item'],
        ['Visszav.dij BF 1db', '50', 'Deposit'], ['Kap. juht. cs.mell', '1399', 'Item'],
    ];
    const draft = { total: '4516', lines: pairs.map(([description, amount, kind]) => ({ description, amount, kind })) };
    const items = receiptItems(draft);
    assert.deepEqual(Array.from(items, item => [item.originalDescription, item.amount]), pairs.map(([description, amount]) => [description, amount]));
    assert.equal(receiptReconciles(draft.total, items), true);
    assert.equal(items[2].canRememberCategory, true, 'Deposit category memory uses the printed deposit description.');
    draft.lines[1].amount = '1999';
    assert.equal(receiptReconciles(draft.total, receiptItems(draft)), false);
    assert.equal(receiptItems(draft)[1].amount, '1999', 'Do not invent a correction from the expected total.');
});

test('explicit discount assignment requires a complete exact positive proposal and preserves edits', () => {
    const items = [{ amount: '1999', description: 'Edited chocolate' }, { amount: '3198' }];
    const discounts = [{ amount: '-640' }, { amount: '-600' }];
    const result = assignReceiptDiscounts(items, discounts, [1, 0], '3957');
    assert.equal(result[0].description, 'Edited chocolate');
    assert.equal(result[0].amount, '1399');
    assert.equal(result[1].amount, '2558');
    assert.equal(result[1].originalAmount, '3198');
    assert.equal(result[1].discountAmount, '-640');
    assert.equal(items[0].amount, '1999');
    assert.equal(assignReceiptDiscounts(result, discounts, [1, 0], '3957').map(item => item.amount).join(), '1399,2558', 'Repeated application never subtracts twice.');
    assert.equal(assignReceiptDiscounts(items, discounts, [-1, 0], '3957'), null);
    assert.equal(assignReceiptDiscounts(items, discounts, [1], '3957'), null);
    assert.equal(assignReceiptDiscounts(items, discounts, [1, 0], '3956'), null);
    assert.equal(assignReceiptDiscounts([{ amount: '1' }, { amount: '10' }], [{ amount: '-2' }], [0], '9'), null);
    assert.equal(assignReceiptDiscounts(items, [{ amount: 'oops' }], [0], '3957'), null);
});

test('discount reassignment restores tracked discounts while preserving independent corrections', () => {
    const original = [
        { amount: '100', originalAmount: '100', description: 'First', categoryId: 'food', rememberCategory: true },
        { amount: '200', originalAmount: '200', description: 'Second', categoryId: 'home' },
    ];
    const discounts = [{ amount: '-10' }, { amount: '-20' }];
    const first = assignReceiptDiscounts(original, discounts, [0, 0], '270');
    assert.equal(first.map(item => item.amount).join(), '70,200');
    assert.equal(first[0].receiptDiscountIndices.join(), '0,1');
    const reassigned = assignReceiptDiscounts(first, discounts, [1, 1], '270');
    assert.equal(reassigned.map(item => item.amount).join(), '100,170');
    assert.equal(reassigned[0].discountAmount, '');
    assert.equal(reassigned[1].discountAmount, '-30');
    assert.equal(reassigned[1].receiptDiscountIndices.join(), '0,1');
    assert.equal(reassigned[0].categoryId, 'food');
    assert.equal(reassigned[0].rememberCategory, true);
    const edited = first.map((item, index) => ({ ...item, amount: index === 0 ? '65' : '205' }));
    const editedBefore = JSON.stringify(edited);
    const changed = assignReceiptDiscounts(edited, discounts, [1, 0], '270');
    assert.equal(changed.map(item => item.amount).join(), '75,195', 'Manual -5/+5 corrections survive moving discounts.');
    assert.equal(changed[0].originalAmount, '100', 'Printed gross evidence is retained.');
    assert.equal(JSON.stringify(edited), editedBefore, 'The proposal never mutates current edits.');
    assert.equal(assignReceiptDiscounts(first, discounts, [-1, 0], '270'), null);
    assert.equal(assignReceiptDiscounts(first, discounts, [1, 0], '269'), null);
    assert.equal(assignReceiptDiscounts([{ amount: '1', discountAmount: '-10' }, { amount: '100' }], discounts, [0, 0], '81'), null);
});

test('automatically suggested discount assignments can be moved before confirmation', () => {
    const items = receiptItems({ total: '28', lines: [
        { kind: 'Item', description: 'Green apples', amount: '10' },
        { kind: 'Item', description: 'Blue plums', amount: '20' },
        { kind: 'Discount', description: 'Green apples', amount: '-2' },
    ] });
    assert.equal(items[0].receiptDiscountIndices.join(), '0');
    const changed = assignReceiptDiscounts(items, [{ amount: '-2' }], [1], '28');
    assert.equal(changed.map(item => item.amount).join(), '10,18');
    assert.equal(items.map(item => item.amount).join(), '8,20');
});

test('failed automatic matching leaves no partial target metadata and unaffected formatting survives reassignment', () => {
    const items = receiptItems({ total: '27', lines: [
        { kind: 'Item', description: 'Green apples', amount: '10' },
        { kind: 'Item', description: 'Blue plums', amount: '20' },
        { kind: 'Discount', description: 'Green apples', amount: '-2' },
        { kind: 'Discount', description: 'Unknown coupon', amount: '-1' },
    ] });
    assert.equal(items.every(item => item.receiptDiscountIndices.length === 0 && !item.discountAmount), true);
    const proposal = assignReceiptDiscounts([{ amount: '9', discountAmount: '-1' }, { amount: '20.00' }],
        [{ amount: '-1' }], [0], '29');
    assert.equal(proposal[1].amount, '20.00', 'An unaffected amount keeps its entered format and checked state.');
});

test('OCR-damaged product suffix still allocates the two Tesco discounts exactly once', () => {
    const draft = { total: '9497.00', lines: [
        { kind: 'Item', description: '0,602 KG * 484,00 Ft /KG ALMA GALA LEDIG', amount: '291.00' },
        { kind: 'Item', description: 'MILKA ALP.TEJCS.250g', amount: '1999.00' },
        { kind: 'Item', description: '3AS KAPCS.EL.5M ZOLD', amount: '5249.00' },
        { kind: 'Item', description: '2,000 DB * 1 599,00 Ft /DB LANDL A60 12.4/15W', amount: '3198.00' },
        { kind: 'Subtotal', description: 'RESZOSSZEG', amount: '10737.00' },
        { kind: 'Discount', description: 'CC LANDL A60 12.4/1Voysa miyoo', amount: '-640.00' },
        { kind: 'Discount', description: 'CC MILKA ALP.TEJCS.2', amount: '-600.00' },
        { kind: 'Subtotal', description: 'OSSZESEN', amount: '9497.00' },
        { kind: 'Payment', description: 'BANKKARTYA', amount: '9497.00' },
    ] };
    const original = JSON.stringify(draft);
    const items = receiptItems(draft);
    assert.equal(items.map(x => x.amount).join(), '291.00,1399,5249.00,2558');
    assert.equal(items[1].discountAmount, '-600');
    assert.equal(items[3].discountAmount, '-640');
    assert.equal(items[3].originalAmount, '3198.00');
    assert.equal(items[3].receiptLineIndex, 3);
    assert.equal(receiptReconciles(draft.total, items), true);
    assert.equal(JSON.stringify(draft), original);
    assert.equal(receiptItems(draft).map(x => x.amount).join(), items.map(x => x.amount).join());
    assert.equal(receiptItems({ ...draft, total: '9496' })[3].amount, '3198.00');
});

test('OCR fallback refuses ambiguous models, code-only matches and numeric prices', () => {
    const item = { kind: 'Item', description: 'LANDL A60 15W', amount: '10' };
    const discount = { kind: 'Discount', description: 'LANDL A60 damaged suffix extra words', amount: '-1' };
    assert.equal(receiptItems({ total: '19', lines: [item, { ...item, description: 'LANDL A60 20W' }, discount] })[0].amount, '10');
    for (const description of ['A60 damaged suffix extra words', 'LANDL 1599 damaged suffix extra words', 'LANDL A600 damaged suffix extra words']) {
        assert.equal(receiptItems({ total: '9', lines: [item, { ...discount, description }] })[0].amount, '10');
    }
    assert.equal(receiptItems({ total: '10', lines: [item, discount] })[0].discountAmount, '');
});
test('category suggestions remain unapplied and source indices survive non-item lines', () => {
    const draft = { lines: [
        { kind: 'Subtotal', description: 'Subtotal', amount: '5' },
        { kind: 'Item', description: 'KEFIR', amount: '4', suggestedCategoryId: 'dairy', categorySuggestionSource: 'HouseholdRule' },
        { kind: 'Deposit', description: 'Deposit', amount: '1' },
    ] };
    const items = receiptItems(draft);
    assert.equal(items[0].categoryId, '');
    assert.equal(items[0].suggestedCategoryId, 'dairy');
    assert.equal(items[0].categorySuggestionSource, 'HouseholdRule');
    assert.equal(items[0].receiptLineIndex, 1);
    assert.equal(items[0].rememberCategory, false);
    assert.equal(items[0].canRememberCategory, true);
    assert.equal(items[1].canRememberCategory, true);
});
test('only item and deposit observations prefill expenses, with discounts and payment lines retained in evidence', () => {
    const draft = { lines: ['Item', 'Deposit', 'Discount', 'Tax', 'Subtotal', 'Payment', 'Other']
        .map(kind => ({ kind, description: kind, amount: kind === 'Discount' ? '-1' : '2' })) };
    const original = JSON.stringify(draft);
    assert.equal(receiptItems(draft).map(x => x.description).join(), 'Item,Deposit');
    assert.equal(JSON.stringify(draft), original);
    assert.equal(receiptItems({ lines: Array.from({ length: 101 }, () => draft.lines[0]) }).length, 0);
    assert.equal(receiptItems({ lines: [{ kind: 'Item', description: 'Unreadable', amount: null }] })[0].amount, '');
});
test('reconciliation is exact, bounded, positive and rejects missing or invalid values', () => {
    assert.equal(receiptReconciles('0.3', [{ amount: '0.1' }, { amount: '0.2' }]), true);
    assert.equal(receiptReconciles('999999999999999.9999', [{ amount: '999999999999999.9998' }, { amount: '0.0001' }]), true);
    assert.equal(receiptReconciles('1,25', [{ amount: '1.25' }]), true);
    for (const total of ['', '-1', '0', '10.00111', '1e2', '1000000000000000'])
        assert.equal(receiptReconciles(total, [{ amount: total }]), false);
    assert.equal(receiptReconciles('9', [{ amount: '10' }]), false);
    assert.equal(receiptReconciles('9', [{ amount: '10' }, { amount: '-1' }]), false);
    assert.equal(receiptReconciles('1', [{ amount: '1' }, { amount: '' }]), false);
    assert.equal(receiptReconciles('1', []), false);
});
test('receipt monetary request values share the reconciliation canonical form', () => {
    for (const input of ['09.00', '0009,00', ' 00009.0000 ']) {
        const wire = normalizeReceiptAmount(input);
        assert.equal(wire, '9');
        assert.equal(receiptReconciles(input, [{ amount: '09.00' }]), true);
        assert.match(wire, /^(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?$/);
    }
    assert.equal(normalizeReceiptAmount('0000,5000'), '0.5');
    assert.equal(normalizeReceiptAmount('0000.0000'), '0');
    assert.equal(normalizeReceiptAmount('1e2'), null);
    assert.equal(normalizeReceiptAmount('1000000000000000'), null);
});
test('category suggestions require a unique complete category-name match and support Unicode', () => {
    const categories = [{ id: 'a', displayName: 'Élelmiszer' }, { id: 'b', displayName: 'Food' }];
    assert.equal(suggestReceiptCategory('Friss ÉLELMISZER, 1 kg', categories)?.id, 'a');
    assert.equal(suggestReceiptCategory('Seafood', categories), undefined);
    assert.equal(suggestReceiptCategory('Élelmiszer Food', categories), undefined);
    assert.equal(suggestReceiptCategory('Food', [...categories, { id: 'c', displayName: 'Food' }]), undefined);
});

test('discount suggestions reconcile the Tesco receipt and preserve original evidence', () => {
    const lines = [
        ['TOR MEX TORT', '3078'], ['ZEWA DEL LEV 3R24T', '4329'], ['GMO M S DAR', '3398'],
        ['TS S-M DHUS', '1839'], ['LARA HY TOR', '929'], ['MAGY TEJF', '537'], ['TS KEFIR', '357'],
        ['VENUSZ SOS', '426'], ['GOUDAS STANGLI', '438'], ['BANAN LEDIG', '403'], ['GAGA BABY WIPES 72DB', '1436'], ['Tesco bag', '19'],
    ].map(([description, amount]) => ({ description, amount, kind: 'Item' }));
    lines.push({ description: 'CC ZEWA DEL LEV 3R24', amount: '-860', kind: 'Discount' },
        { description: '11866 GAGA BABY WIPE', amount: '-150', kind: 'Discount' });
    const draft = { total: '16179', lines };
    const original = JSON.stringify(draft);
    const items = receiptItems(draft);
    assert.equal(items[1].amount, '3469');
    assert.equal(items[10].amount, '1286');
    assert.equal(items[1].discountAmount, '-860');
    assert.equal(receiptReconciles('16179', items), true);
    assert.equal(JSON.stringify(draft), original);
});
test('discount matching leaves ambiguous, unmatched, invalid and already-net amounts for review', () => {
    const item = { description: 'Food Apples', amount: '10', kind: 'Item' };
    const discount = { description: 'Food Apples discount', amount: '-1', kind: 'Discount' };
    assert.equal(receiptItems({ total: '9', lines: [item, discount] })[0].amount, '9');
    assert.equal(receiptItems({ total: '19', lines: [item, item, discount] })[0].amount, '10');
    assert.equal(receiptItems({ total: '9', lines: [item, { ...discount, description: 'Coupon' }] })[0].amount, '10');
    assert.equal(receiptItems({ total: '8', lines: [item, discount] })[0].amount, '10');
    assert.equal(receiptItems({ total: '10', lines: [item, discount] })[0].discountAmount, '');
    assert.equal(receiptItems({ total: '9', lines: [item, { ...discount, amount: 'oops' }] })[0].amount, '10');
    assert.equal(receiptItems({ total: '0', lines: [item, { ...discount, amount: '-10' }] })[0].amount, '10');
});
test('AI names prefill edit fields without replacing original evidence or breaking old drafts', () => {
    const item = { description: 'TS DHUS', suggestedDescription: 'Darált hús', kind: 'Item', amount: '100' };
    const result = receiptItems({ total: '100', lines: [item] })[0];
    assert.equal(result.description, 'Darált hús');
    assert.equal(result.originalDescription, 'TS DHUS');
    assert.equal(receiptItems({ lines: [{ ...item, suggestedDescription: null }] })[0].description, 'TS DHUS');
});


test('changing a gross price after voucher allocation requires reallocation', () => {
    const voucher = [{ amount: '-200' }];
    const targets = [{ kind: 'receipt', eligibleItems: [0, 1] }];
    const original = assignReceiptDiscounts([{ amount: '1000' }, { amount: '1000' }], voucher, targets, '1800', 'HUF');
    assert.ok(original);
    assert.equal(receiptAllocationChanged(original, assignReceiptDiscounts(original, voucher, targets, '1800', 'HUF')), false);
    const edited = original.map((item, index) => index === 0 ? { ...item, amount: '1900' } : item);
    const proposal = assignReceiptDiscounts(edited, voucher, targets, '2800', 'HUF');
    assert.ok(proposal);
    assert.equal(receiptAllocationChanged(edited, proposal), true);
    assert.equal(proposal[0].amount, '1867');
    assert.equal(proposal[1].amount, '933');
});

test('all items checked is not a complete receipt review when discounts or totals are unresolved', () => {
    const items = ['500', '500', '378'].map((amount, index) => ({
        key: String(index), description: 'Item ' + index, categoryId: 'food', amount, originalAmount: amount,
        discountAmount: '', productDiscountAmount: '', receiptDiscountAmount: '', receiptDiscountIndices: [], receiptLevelDiscountIndices: [],
    }));
    const checked = Object.fromEntries(items.map(item => [item.key, receiptItemCheckSignature(item, 'HUF')]));
    const discounts = [{ description: 'Coupon', amount: '-223' }];
    const targets = { 0: '0' };
    const pending = receiptDiscountReview(items, discounts, targets, {}, '1155', 'HUF');
    const before = receiptReviewSummary(items, checked, 'HUF', '1155', true, pending);
    assert.equal(before.checkedCount, 3);
    assert.equal(before.categoryCount, 3);
    assert.equal(before.discounts.appliedCount, 0, 'Selecting a target does not apply the discount');
    assert.equal(before.difference, '223');
    assert.equal(before.completedChecks, 2);
    assert.equal(before.totalChecks, 3, 'A fully explained gap is one pending allocation task');
    assert.equal(before.reconciled, false);
    assert.ok(pending.discountProposal);
    const applied = pending.discountProposal;
    const after = receiptReviewSummary(applied, checked, 'HUF', '1155', true,
        receiptDiscountReview(applied, discounts, targets, {}, '1155', 'HUF'));
    assert.equal(after.discounts.complete, true);
    assert.equal(after.reconciled, true);
    assert.equal(after.checkedCount, 2, 'Changed amount requires rechecking');
    assert.equal(after.completedChecks, 4, 'Optional inspection does not block recording');
    assert.equal(after.readyToRecord, true);
    const complete = receiptReviewSummary(applied, Object.fromEntries(applied.map(item => [item.key, receiptItemCheckSignature(item, 'HUF')])),
        'HUF', '1155', true, receiptDiscountReview(applied, discounts, targets, {}, '1155', 'HUF'));
    assert.equal(complete.completedChecks, 4);
});

test('reviewed gross follows corrected net prices while printed evidence stays immutable', () => {
    const discounts = [{ amount: '-10' }];
    const original = assignReceiptDiscounts([{ amount: '100' }, { amount: '50' }], discounts, [0], '140', 'HUF');
    const edited = original.map((item, index) => index === 0 ? { ...item, amount: '190' } : item);
    const applied = assignReceiptDiscounts(edited, discounts, [0], '240', 'HUF');
    assert.equal(applied[0].originalAmount, '100');
    assert.equal(applied[0].reviewedGrossAmount, '200');
    assert.equal(receiptReviewedGross(applied[0]), '200');
    assert.equal(money.sumDecimalAmounts([receiptReviewedGross(applied[0]), applied[0].discountAmount]), applied[0].amount);
    const free = assignReceiptDiscounts(applied, [{ amount: '-200' }], [0], '50', 'HUF');
    assert.equal(receiptReconciles('50', free), true, 'Corrected gross can be fully discounted');
    assert.equal(free[0].originalAmount, '100');
    assert.equal(receiptCategoryMemoryUnavailable(free[0]), true);
    assert.equal(receiptCategoryMemoryUnavailable(applied[0]), false);
});

test('recording readiness is independent of optional inspection and still requires valid item details', () => {
    const item = { key: 'one', description: 'Bread', categoryId: 'food', amount: '10' };
    const discounts = receiptDiscountReview([item], [], {}, {}, '10', 'EUR');
    const ready = receiptReviewSummary([item], {}, 'EUR', '10', true, discounts);
    assert.equal(ready.checkedCount, 0);
    assert.equal(ready.readyToRecord, true);
    assert.equal(ready.completedChecks, ready.totalChecks);
    assert.equal(receiptReviewSummary([{ ...item, categoryId: '' }], {}, 'EUR', '10', true, discounts).readyToRecord, false);
    assert.equal(receiptReviewSummary([{ ...item, description: '' }], {}, 'EUR', '10', true, discounts).readyToRecord, false);
});

test('already net receipt does not require duplicate discount allocation; missing account or total still blocks completion', () => {
    const items = [{ key: '1', description: 'Item', categoryId: 'food', amount: '9' }];
    const checked = { 1: receiptItemCheckSignature(items[0], 'EUR') };
    const discounts = receiptDiscountReview(items, [{ description: 'Included coupon', amount: '-1' }], {}, {}, '9', 'EUR');
    assert.equal(discounts.included, true);
    assert.equal(discounts.complete, true);
    assert.equal(receiptReviewSummary(items, checked, 'EUR', '9', false, discounts).completedChecks, 3);
    const noDiscounts = receiptDiscountReview(items, [], {}, {}, '9', 'EUR');
    const wrongTotal = receiptReviewSummary(items, checked, 'EUR', '10', true, noDiscounts);
    assert.equal(wrongTotal.totalChecks, 3);
    assert.equal(wrongTotal.completedChecks, 2);
    assert.equal(wrongTotal.difference, '-1');
});

test('only an exact pending discount sum explains the difference', () => {
    const discounts = Array.from({ length: 11 }, (_, i) => ({ amount: i ? '-250' : '-304' }));
    assert.equal(discountsExplainDifference('2804', discounts), true);
    for (const gap of ['-2804', '2803.99', '0', null]) assert.equal(discountsExplainDifference(gap, discounts), false);
    assert.equal(discountsExplainDifference('2804', [...discounts, { amount: null }]), false);
});

test('localized product discounts require unique evidence and exact reconciliation', () => {
    for (const label of ['Kedvezmény', 'Rabatt', 'Discount']) {
        const product = { description: 'Mozzarella', kind: 'Item', amount: '300' };
        const discount = { description: 'Mozzarella ' + label, kind: 'Discount', amount: '-50' };
        assert.equal(receiptItems({ total: '250', lines: [product, discount] })[0].amount, '250');
        assert.equal(receiptItems({ total: '249', lines: [product, discount] })[0].amount, '300');
        assert.equal(receiptItems({ total: '550', lines: [product, product, discount] })[0].amount, '300');
    }
});

test('category hints handle missing accents and reject conflicting or inactive choices', () => {
    assert.equal(suggestReceiptCategory('Pekaru', [{ id: 'a', displayName: 'Pékáru' }]).id, 'a');
    const active = new Set(['a', 'b']);
    const line = { originalDescription: 'Bread', categoryId: 'a' };
    assert.equal(receiptCategoryHints([line], active).get('bread'), 'a');
    assert.equal(receiptCategoryHints([line, { ...line, categoryId: 'b' }, line], active).get('bread'), '');
    assert.equal(receiptCategoryHints([{ ...line, categoryId: 'old' }], active).size, 0);
});

test('short variants and units cannot be thrown away to force reconciliation', () => {
    for (const [product, promo] of [['Yoghurt 1L', 'Yoghurt 2L'], ['Yoghurt XS', 'Yoghurt XL'],
        ['Yoghurt AB', 'Yoghurt CD'], ['Greek yoghurt 1 kg', 'Greek yoghurt 2 kg'],
        ['Apple Juice 250ml', 'Apple Juice 500 ml'], ['Coffee XL', 'Coffee']]) {
        const rows = [{ description: product, kind: 'Item', amount: '100' },
            { description: 'Yoghurt Greek 2L', kind: 'Item', amount: '50' }];
        const discount = { description: promo + ' discount', kind: 'Discount', amount: '-10' };
        assert.equal(suggestReceiptDiscountItem(discount.description, rows), -1, promo);
        assert.equal(receiptItems({ total: '140', lines: [...rows, discount] })[0].amount, '100');
    }
    assert.equal(suggestReceiptDiscountItem('Greek yoghurt 2 kg Rabatt', [{ description: 'Greek yoghurt 2 kg' }]), 0);
});

test('saved review, editor and observer share guidance for a 100-line receipt', () => {
    const draft = { currency: 'HUF', date: '2026-12-27', total: '9900', lines: [
        ...Array.from({ length: 100 }, (_, i) => ({ kind: 'Item', description: 'Product ' + i, amount: '100' })),
        ...Array.from({ length: 10 }, (_, i) => ({ kind: 'Discount', description: 'Coupon ' + i, amount: '-10' })),
    ] };
    const items = receiptItems(draft).map((item, i) => ({ ...item, categoryId: 'food', key: 'i' + i }));
    const saved = { items, occurredOn: draft.date, receiptCurrency: 'HUF', reviewedTotal: draft.total };
    const observer = savedReceiptReviewSummary(draft, saved, true);
    const discounts = draft.lines.slice(100);
    const editor = receiptReviewSummary(items, {}, 'HUF', draft.total, true,
        receiptDiscountReview(items, discounts, {}, {}, draft.total, 'HUF'));
    assert.deepEqual(observer.tasks, editor.tasks);
    assert.equal(editor.explained, true);
    assert.equal(editor.next, 'discounts');
    assert.equal(editor.totalChecks - editor.completedChecks, 1);
    const targets = Object.fromEntries(discounts.map((_, i) => [i, items[i].key]));
    const assigned = receiptDiscountReview(items, discounts, targets, {}, draft.total, 'HUF');
    assert.equal(receiptReviewSummary(items, {}, 'HUF', draft.total, true, assigned).next, 'apply');
    const applied = { ...saved, items: assigned.discountProposal, discountTargets: targets };
    assert.equal(savedReceiptReviewSummary(draft, applied, true).next, 'consent');
    const mismatch = savedReceiptReviewSummary(draft, { ...applied, reviewedTotal: '9901' }, true);
    assert.equal(mismatch.next, 'total');
    assert.equal(mismatch.totalChecks - mismatch.completedChecks, 1);
    assert.equal(mismatch.readyToRecord, false);
    assert.equal(savedReceiptReviewSummary(draft, { ...saved, items: [{ ...items[0], amount: '' }, ...items.slice(1)] }, true).next, 'items');
});

test('model and renamed items have optional checks until inspected, rules stay trusted', () => {
    const item = { key: 'a', amount: '5', description: 'Bread', categoryId: 'food', suggestedCategoryId: 'food', categorySuggestionSource: 'Model' };
    const rules = { ...item, key: 'b', categorySuggestionSource: 'HouseholdRule' };
    const renamed = { ...rules, key: 'c', originalDescription: 'BRD' };
    const rows = [item, rules, renamed];
    const summary = checked => receiptReviewSummary(rows, checked, 'EUR', '15', true,
        receiptDiscountReview(rows, [], {}, {}, '15', 'EUR'));
    assert.equal(summary({}).optionalKeys.join(','), 'a,c');
    assert.equal(summary({}).readyToRecord, true);
    assert.equal(summary({ a: receiptItemCheckSignature(item, 'EUR') }).optionalKeys.join(','), 'c');
});

test('price checks survive trusted category rules until inspected', () => {
    const row = { key: 'a', receiptLineIndex: 0, amount: '5', description: 'Bread', categoryId: 'food', categorySuggestionSource: 'HouseholdRule' };
    const summary = checked => receiptReviewSummary([row], checked, 'EUR', '5', true,
        receiptDiscountReview([row], [], {}, {}, '5', 'EUR'), { lines: [{ priceCheck: 'shiftedPrice' }] });
    assert.equal(summary({}).optionalKeys.join(','), 'a');
    assert.equal(summary({ a: receiptItemCheckSignature(row, 'EUR') }).optionalKeys.length, 0);
});

test('photo analysis isolates tapered paper and identifies inverted barcode, with safe blank fallback', () => {
    const { inspectPaper } = load('../src/features/receipts/receiptPhoto.ts');
    const data = new Uint8ClampedArray(400*800*4).fill(40);
    assert.equal(inspectPaper(data,400,800).crop, null);
    for (let y=40;y<760;y++) for (let x=96+Math.floor(y/40);x<296;x++) {
        const color = y>90 && y<125 && x>140 && x<260 && x%2 ? 10 : 150;
        data.fill(color,(y*400+x)*4,(y*400+x+1)*4);
    }
    const result = inspectPaper(data,400,800);
    assert.ok(result.crop.left < .24 && result.crop.leftEnd > result.crop.left);
    assert.ok(result.crop.top < .05 && result.crop.bottom > .95);
    assert.equal(result.flip, true);
    assert.equal(result.enhance, true);
});

test('orientation uses printed rows even inside square photos', () => {
    const { sidewaysText } = load('../src/features/receipts/receiptPhoto.ts');
    for (const sideways of [true,false]) {
        const data = new Uint8ClampedArray(400*400*4).fill(200);
        for (let row=20;row<380;row+=20) for (let col=40;col<360;col+=5)
            for (let offset=0;offset<8;offset++) {
                const pos = sideways ? col*400+row+offset : (row+offset)*400+col;
                data[pos*4+1] = 0;
            }
        assert.equal(sidewaysText(data,400,400), sideways);
    }
});
