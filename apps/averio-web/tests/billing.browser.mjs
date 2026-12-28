import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const port = process.env.BILLING_TEST_PORT ?? '5379';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', port, '--strictPort'], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
const base = `http://127.0.0.1:${port}/tests/fixtures/billing.html`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const context = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/billing.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
const id = '11111111-1111-4111-8111-111111111111';
const version = '22222222-2222-4222-8222-222222222222';
const initial = () => ({ status: 'Free', accessUntil: null, cancellationRequested: false, cancellationConfirmed: false,
    canManageBilling: false, canRequestCancellation: false, managerUserId: null, nomineeUserId: null, version,
    payerUserId: null, subscriptionId: null, premium: false, premiumUntil: null, receiptMonthlyLimit: 10,
    checkoutEnabled: true, billingEnvironment: 'sandbox', canNominate: true, canAccept: false,
    isBillingManager: false, canStartCheckout: false, canOpenPortal: false, managerDisplayName: null,
    nomineeDisplayName: null, paidThrough: null, currentCheckoutId: null, currentCheckoutStatus: null });
let browser;
try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {} await pause(100); }
    console.log('Billing fixture ready; launching browser');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const language of ['en', 'de', 'hu']) for (const width of [320, 1440]) for (const dark of [false, true]) {
        const copy = context.exports['billing' + language.toUpperCase()];
        console.log('Checking billing', language, width, dark);
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [], writes = [], reads = [];
        let view = initial(), fail = false, conflict = false, purchases = [], validCheckout = true;
        page.on('pageerror', e => { errors.push(e.message); console.error('Billing page error:', e.message); });
        await page.addInitScript(({ language, dark }) => {
            localStorage.setItem('i18nextLng', language);
            localStorage.setItem('averio.theme', dark ? 'dark' : 'light');
            document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', dark));
        }, { language, dark });
        await page.route('https://checkout.stripe.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Hosted Stripe checkout</p>' }));
        await page.route('**/api/v1/**', async route => {
            const request = route.request(), pathname = new URL(request.url()).pathname;
            const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
            if (pathname.endsWith('/engagement')) {
                const { stage } = request.postDataJSON();
                if (stage === 'premium_beta_requested') view = { ...view, premiumBetaRequested: true, canRequestPremiumBeta: false, withdrawableBetaRequestId: id };
                if (stage === 'premium_beta_withdrawn') {
                    assert.equal(request.postDataJSON().requestId, id);
                    view = { ...view, premiumBetaRequested: false, canRequestPremiumBeta: true, withdrawableBetaRequestId: null };
                }
                if (stage === 'premium_interest_declined') view.premiumInterestDeclined = true;
                if (stage === 'premium_interest') view.premiumInterestRegistered = true;
                if (stage === 'premium_interest_withdrawn') view.premiumInterestRegistered = view.premiumInterestDeclined = false;
                return route.fulfill({ status: 204 });
            }
            if (request.method() !== 'GET') {
                writes.push({ pathname, body: request.postDataJSON() });
                await pause(120);
                if (conflict) return json({ code: 'billing_changed', title: 'Billing changed', status: 409 }, 409);
                if (pathname.endsWith('/manager-nomination')) {
                    const self = request.postDataJSON().memberId === 'member';
                    view = { ...view, canAccept: self, nomineeUserId: self ? 'user' : 'other-user', nomineeDisplayName: self ? 'Alex' : 'Sam', version: '33333333-3333-4333-8333-333333333333' };
                    return route.fulfill({ status: 204 });
                }
                if (pathname.endsWith('/manager')) { view = { ...view, canAccept: false, isBillingManager: true, managerUserId: 'user', canStartCheckout: true }; return route.fulfill({ status: 204 }); }
                if (pathname.endsWith('/checkouts')) return json({ id, status: 'Open', householdId: 'home', checkoutUrl: validCheckout ? 'https://checkout.stripe.com/c/pay/fixture' : 'https://attacker.example/checkout' });
                if (pathname.endsWith('/cancellation-requests')) { view = { ...view, cancellationRequested: true, canRequestCancellation: false }; return route.fulfill({ status: 202 }); }
            }
            reads.push(pathname);
            if (pathname.endsWith('/csrf')) return json({ token: 'fixture' });
            if (pathname.endsWith('/billing/purchases')) return json(purchases);
            if (pathname.includes('/billing/checkouts/')) return json({ id, status: 'Completed', checkoutUrl: null, householdId: 'old-home' });
            if (pathname.endsWith('/billing')) return fail ? json({ status: 503 }, 503) : json(view);
            if (pathname.endsWith('/households/home')) return json({ id: 'home', name: 'Test household', role: 'owner', version, members: [
                { id: 'member', displayName: 'Alex', role: 'owner', isCurrentUser: true, joinedAtUtc: '2026-01-01T00:00:00Z' },
                { id: 'other', displayName: 'Sam', role: 'member', isCurrentUser: false, joinedAtUtc: '2026-01-01T00:00:00Z' },
            ] });
            return json([]);
        });
        const button = name => page.getByRole('button', { name, exact: true });
        const confirm = async () => { const dialog = page.getByRole('dialog'); await dialog.waitFor(); await dialog.getByRole('button', { name: copy.confirm, exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); };
        view.checkoutEnabled = false;
        view.canRequestPremiumBeta = true;
        view.receiptScanningEnabled = false;
        view.canAccept = true;
        await page.goto(base);
        await button(copy.requestBeta).waitFor();
        assert.equal(await button(copy.registerInterest).count(), 0);
        for (const name of [copy.payMyself, copy.nominate, copy.accept])
            assert.equal(await button(name).count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.getByText(copy.unlimited, { exact: true }).count(), 0);
        await button(copy.requestBeta).click();
        await button(copy.withdrawBeta).click();
        await button(copy.requestBeta).click();
        await page.getByText(copy.betaRequested, { exact: true }).waitFor();
        await page.reload();
        await page.getByText(copy.betaRequested, { exact: true }).waitFor();
        assert.equal(await button(copy.requestBeta).count(), 0);
        view = { ...view, premium: true, premiumBetaRequested: false, withdrawableBetaRequestId: null };
        await page.reload();
        await page.getByText(copy.active, { exact: true }).waitFor();
        assert.equal(await button(copy.requestBeta).count(), 0);
        assert.equal(await button(copy.registerInterest).count(), 0);
        view.canRegisterPremiumInterest = true;
        await page.reload();
        await button(copy.noThanks).click();
        await page.getByText(copy.declined, { exact: true }).waitFor();
        await button(copy.clearResponse).click();
        await button(copy.registerInterest).click();
        await button(copy.withdrawInterest).waitFor();
        await page.reload();
        await page.getByText(copy.interestSaved, { exact: true }).waitFor();
        await button(copy.withdrawInterest).click();
        await button(copy.registerInterest).waitFor();
        assert.equal(writes.length, 0);
        view = initial();
        await page.goto(base + '?billing=success');
        console.log('Opened Premium');
        await page.getByText(copy.inactive, { exact: true }).waitFor();
        assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), dark);
        assert.equal(await page.getByText(copy.confirmed, { exact: true }).count(), 0, 'Return URL cannot prove payment');
        assert.equal(await button(copy.upgrade).count(), 0, 'Owner must accept nomination first');
        // Self-payment has one confirmation, including responsibility, price and renewal consent.
        await button(copy.payMyself).click();
        const selfDialog = page.getByRole('dialog');
        await selfDialog.getByText(copy.selfPayConsent, { exact: true }).waitFor();
        await selfDialog.getByText(copy.purchaseConsent.split('{{price}}')[1], { exact: false }).waitFor();
        assert.equal(await selfDialog.getByRole('button', { name: copy.checkoutAction, exact: true }).count(), 1);
        assert.equal(writes.length, 0, 'Opening self-payment confirmation makes no mutation');
        await selfDialog.locator('footer').getByRole('button', { name: copy.close, exact: true }).click();
        await selfDialog.waitFor({ state: 'hidden' });
        assert.equal(writes.length, 0, 'Canceling self-payment makes no mutation');
        await button(copy.payMyself).click();
        await page.getByRole('dialog').getByRole('button', { name: copy.checkoutAction, exact: true }).click();
        await page.waitForURL('https://checkout.stripe.com/**');
        assert.deepEqual(writes.map(x => x.pathname.split('/').at(-1)), ['manager-nomination', 'manager', 'checkouts']);
        assert.equal(writes[1].body.expectedVersion, '33333333-3333-4333-8333-333333333333');
        // Choosing someone else still needs nomination and their separate acceptance.
        view = initial(); validCheckout = false; writes.length = 0;
        await page.goto(base);
        await page.getByText(copy.inactive, { exact: true }).waitFor();
        assert.equal(await page.getByRole('combobox').locator('option[value="member"]').count(), 0, 'Self is handled by the dedicated payment action');
        await page.getByRole('combobox').selectOption('other');
        await button(copy.nominate).click();
        assert.equal(writes.length, 0, 'Opening confirmation makes no mutation');
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await button(copy.nominate).click(); await confirm();
        assert.equal(writes.at(-1).body.expectedVersion, version);
        assert.equal(writes.at(-1).body.memberId, 'other');
        assert.equal(writes.length, 1, 'Nominating someone else does not accept or create checkout');
        assert.equal(await button(copy.accept).count(), 0, 'Only the nominee can accept');
        // Simulate this user subsequently receiving a nomination from the owner.
        view = { ...view, canAccept: true, nomineeUserId: 'user', nomineeDisplayName: 'Alex' };
        await button(copy.refresh).click();
        await button(copy.accept).click(); await confirm();
        await button(copy.upgrade).waitFor();
        // A server error/malicious destination never navigates the user off-site.
        await button(copy.upgrade).click();
        await page.getByRole('dialog').getByRole('button', { name: copy.checkoutAction, exact: true }).click();
        await page.getByText(copy.error, { exact: true }).waitFor();
        assert.ok(page.url().startsWith(base));
        assert.equal(writes.filter(x => x.pathname.endsWith('/checkouts')).length, 1);
        view = { ...view, canStartCheckout: false, canRequestCancellation: true, subscriptionId: id,
            premium: true, premiumUntil: '2027-01-17T12:00:00Z', paidThrough: '2027-01-17T12:00:00Z', receiptMonthlyLimit: null, status: 'Active' };
        await button(copy.refresh).click();
        await button(copy.cancel).click(); await confirm();
        await page.getByText(copy.cancelPending, { exact: true }).waitFor();
        assert.equal(await page.getByText(copy.cancelConfirmed, { exact: true }).count(), 0);
        assert.equal(writes.at(-1).body.subscriptionId, id);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${language}/${width}/${dark} overflow`);
        // A completed checkout belonging to a former household cannot confirm this household.
        await page.goto(base + '?billing=success&checkout=' + id);
        await page.getByText(copy.differentHousehold, { exact: true }).waitFor();
        assert.equal(await page.getByText(copy.confirmed, { exact: true }).count(), 0);
        view = initial(); conflict = true;
        await page.goto(base);
        await page.getByRole('combobox').selectOption('other');
        await button(copy.nominate).click(); await confirm();
        await page.getByText(copy.changed, { exact: true }).waitFor();
        conflict = false; fail = true;
        await page.reload();
        await page.getByText(copy.loadError, { exact: true }).first().waitFor();
        fail = false; await button(copy.retry).click();
        await page.getByText(copy.inactive, { exact: true }).waitFor();
        // Purchases is self-only and works without household/onboarding queries.
        reads.length = 0;
        console.log('Checking former payer');
        purchases = [{ id, householdLabel: 'Former household', environment: 'sandbox', status: 'Canceled', paidThrough: '2027-01-17T12:00:00Z', accessUntil: '2027-01-17T12:00:00Z', cancellationRequested: true, cancellationConfirmed: true, canRequestCancellation: false, canOpenPortal: false, isCurrent: true }];
        await page.goto(base + '?purchases=1');
        await page.getByText('Former household', { exact: true }).waitFor();
        assert.equal(reads.some(x => x.includes('/households/')), false, 'Former payer page must not fetch household financial data');
        assert.equal(await button(copy.portal).count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual(errors, [], `${language}/${width}/${dark} runtime errors`);
        await page.close();
    }
    console.log('PASS single-confirmation self-payment, separate nomination/acceptance, billing consent, return verification, redirect safety, cancellation intent, conflicts/retry, former payer isolation; EN/DE/HU at 320/1440px in light/dark');
} finally { await browser?.close(); server.kill(); }
