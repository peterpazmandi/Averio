import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(storage, handlers = {}) {
    const api = class {};
    Object.assign(api.prototype, handlers);
    const errors = { exports: {} };
    vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/shared/api/ApiError.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, errors);
    const imports = {
        '@tanstack/react-query': { queryOptions: value => value },
        '../../shared/api/generated': { BillingApi: api, HouseholdCheckoutsApi: api, PayerBillingApi: api, StripeCheckoutsApi: api, StripePortalApi: api },
        '../../shared/api/generatedApiConfiguration': { generatedApiConfiguration: {} },
        '../../shared/api/ApiError': errors.exports,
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

function selfPaymentFixture({ nominated = {}, accepted = {}, failAt, current = () => true } = {}) {
    const calls = [];
    let reads = 0;
    const record = (stage, value) => {
        calls.push({ stage, value });
        if (stage === failAt) throw new Error('Request failed');
    };
    const api = load(undefined, {
        async apiV1HouseholdsHouseholdIdBillingManagerNominationPut(value) { record('nominate', value); },
        async apiV1HouseholdsHouseholdIdBillingGet(value) {
            record('read', value);
            return reads++ === 0
                ? { canAccept: true, nomineeUserId: 'user', checkoutEnabled: true, newCheckoutsEnabled: true, version: 'nominated-version', ...nominated }
                : { isBillingManager: true, managerUserId: 'user', canStartCheckout: true, ...accepted };
        },
        async apiV1HouseholdsHouseholdIdBillingManagerPut(value) { record('accept', value); },
        async apiV1HouseholdsHouseholdIdBillingCheckoutsPost(value) { record('checkout', value); return { id: 'attempt', householdId: 'home' }; },
    });
    return { calls, run: () => api.startSelfCheckout('home', 'self-member', 'user', 'initial-version', current) };
}

test('one self-payment consent designates and accepts the current user before checkout with refreshed versions', async () => {
    const { run, calls } = selfPaymentFixture();
    assert.equal((await run()).id, 'attempt');
    assert.deepEqual(calls.map(x => x.stage), ['nominate', 'read', 'accept', 'read', 'checkout']);
    assert.equal(calls[0].value.billingNominationRequest.memberId, 'self-member');
    assert.equal(calls[0].value.billingNominationRequest.expectedVersion, 'initial-version');
    assert.equal(calls[2].value.billingAcceptanceRequest.expectedVersion, 'nominated-version');
    assert.ok(calls.every(x => x.value.householdId === 'home'));
});

test('self-payment stops before checkout on conflicts, permission changes and failed intermediate requests', async () => {
    for (const options of [
        { nominated: { canAccept: false } }, { nominated: { nomineeUserId: 'other' } },
        { nominated: { checkoutEnabled: false } }, { accepted: { isBillingManager: false } },
        { accepted: { managerUserId: 'other' } }, { accepted: { canStartCheckout: false } },
    ]) {
        const { run, calls } = selfPaymentFixture(options);
        await assert.rejects(run, error => error.code === 'billing_changed');
        assert.equal(calls.some(x => x.stage === 'checkout'), false);
    }
    for (const failAt of ['nominate', 'read', 'accept']) {
        const { run, calls } = selfPaymentFixture({ failAt });
        await assert.rejects(run, /Request failed/);
        assert.equal(calls.at(-1).stage, failAt);
    }
});

test('self-payment stops at every asynchronous boundary when its view or identity changes', async () => {
    for (let stop = 0; stop < 5; stop++) {
        let checks = 0;
        const { run, calls } = selfPaymentFixture({ current: () => checks++ < stop });
        assert.equal(await run(), undefined);
        assert.equal(calls.length, stop);
        assert.equal(calls.some(x => x.stage === 'checkout'), false);
    }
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
