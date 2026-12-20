import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(storage) {
    const api = class {};
    const imports = {
        '@tanstack/react-query': { queryOptions: value => value },
        '../../shared/api/generated': { BillingApi: api, HouseholdCheckoutsApi: api, PayerBillingApi: api, StripeCheckoutsApi: api, StripePortalApi: api },
        '../../shared/api/generatedApiConfiguration': { generatedApiConfiguration: {} },
    };
    const context = { exports: {}, URL, sessionStorage: storage, require: name => {
        if (name in imports) return imports[name];
        throw new Error('Unexpected import: ' + name);
    } };
    vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/features/billing/billingApi.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
    return context.exports;
}
test('only exact HTTPS Stripe hosts can receive hosted billing navigation', () => {
    const { hostedBillingUrl } = load();
    assert.equal(hostedBillingUrl('https://checkout.stripe.com/c/pay/fixture', 'checkout'), 'https://checkout.stripe.com/c/pay/fixture');
    assert.equal(hostedBillingUrl('https://billing.stripe.com/p/session/fixture', 'portal'), 'https://billing.stripe.com/p/session/fixture');
    for (const url of ['https://checkout.stripe.com.evil.example/a', 'http://checkout.stripe.com/a',
        'https://user@checkout.stripe.com/a', 'https://checkout.stripe.com:444/a', 'javascript:alert(1)',
        '//checkout.stripe.com/a', 'https://billing.stripe.com/a']) assert.throws(() => hostedBillingUrl(url, 'checkout'));
});
test('return hints accept only known statuses and opaque attempt UUIDs; storage is identity scoped', () => {
    const memory = new Map();
    const api = load({ setItem: (key, value) => memory.set(key, value), getItem: key => memory.get(key) });
    const id = '11111111-1111-4111-8111-111111111111';
    api.rememberCheckout('payer', id);
    assert.equal(api.storedCheckout('payer'), id);
    assert.equal(api.storedCheckout('other'), undefined);
    assert.equal(api.billingSearch({ billing: 'paid', checkout: 'https://evil.example' }).billing, undefined);
    assert.equal(api.billingSearch({ billing: 'success', checkout: 'https://evil.example' }).checkout, undefined);
    assert.equal(api.billingSearch({ billing: 'success', checkout: id }).checkout, id);
    const blocked = load({ setItem() { throw Error('disabled'); }, getItem() { throw Error('disabled'); } });
    assert.doesNotThrow(() => blocked.rememberCheckout('payer', id));
    assert.equal(blocked.storedCheckout('payer'), undefined);
    assert.notDeepEqual(api.billingKeys.purchases('payer'), api.billingKeys.purchases('other'));
    assert.notDeepEqual(api.billingKeys.household('payer', 'old'), api.billingKeys.household('payer', 'new'));
});
