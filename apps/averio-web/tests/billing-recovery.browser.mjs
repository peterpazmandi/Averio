import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = '5398';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', port, '--strictPort'], { windowsHide: true, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}/tests/fixtures/billing.html?recovery=1`;
const old = '11111111-1111-4111-8111-111111111111', id = '22222222-2222-4222-8222-222222222222';
const state = () => ({ status: 'Free', accessUntil: null, cancellationRequested: false, cancellationConfirmed: false,
    canManageBilling: true, canRequestCancellation: false, managerUserId: 'user', nomineeUserId: null, version: old,
    payerUserId: null, subscriptionId: null, premium: false, premiumUntil: null, receiptMonthlyLimit: 10,
    checkoutEnabled: true, billingEnvironment: 'sandbox', canNominate: false, canAccept: false, isBillingManager: true,
    canStartCheckout: true, canOpenPortal: false, managerDisplayName: 'Alex', nomineeDisplayName: null, paidThrough: null,
    currentCheckoutId: null, currentCheckoutStatus: null, successfulReceiptScans: 3, receiptUsageMonth: '2026-12-01T00:00:00Z', receiptDailyUploadLimit: 20, receiptScanningEnabled: true });
let browser;
try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    async function setup() {
        const page = await browser.newPage();
        const model = { view: state(), reads: [], hosted: [], beforeRead: async () => {}, create: async () => ({ id, status: 'Open', householdId: 'home', checkoutUrl: 'https://checkout.stripe.com/c/pay/fixture' }), portal: async () => ({ url: 'https://billing.stripe.com/p/session/fixture' }) };
        await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
        await page.route(/https:\/\/(checkout|billing)\.stripe\.com\//, route => { model.hosted.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: '<p>Intercepted hosted page</p>' }); });
        await page.route('**/api/v1/**', async route => {
            const pathname = new URL(route.request().url()).pathname;
            const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
            if (pathname.endsWith('/csrf')) return json({ token: 'fixture' });
            if (pathname.endsWith('/engagement')) return route.fulfill({ status: 204 });
            if (pathname.endsWith('/checkouts')) return json(await model.create());
            if (pathname.endsWith('/portal-sessions')) return json(await model.portal());
            if (pathname.endsWith('/manager-nomination')) { model.view = { ...model.view, canAccept: true, version: id }; return route.fulfill({ status: 204 }); }
            if (pathname.endsWith('/manager')) { model.view = { ...model.view, canAccept: false, isBillingManager: true, canStartCheckout: true }; return route.fulfill({ status: 204 }); }
            model.reads.push(pathname);
            await model.beforeRead(pathname);
            if (pathname.includes('/billing/checkouts/')) return json({ id: pathname.split('/').at(-1), householdId: 'home', checkoutUrl: null, status: pathname.endsWith(old) ? 'Expired' : model.view.premium ? 'Completed' : 'Pending' });
            if (pathname.endsWith('/billing/purchases')) return json([{ ...model.view, id, householdLabel: 'Own purchase', environment: 'sandbox', isCurrent: true }]);
            if (pathname.endsWith('/billing')) return json(model.view);
            if (pathname.endsWith('/households/home')) return json({ id: 'home', name: 'Test', role: 'owner', version: old, members: [{ id: 'self', displayName: 'Alex', isCurrentUser: true, role: 'owner', joinedAtUtc: '2026-01-01T00:00:00Z' }] });
            return json([]);
        });
        return { page, model };
    }
    async function start(page) {
        await page.getByRole('button', { name: /^(Start monthly subscription|Continue checkout)$/ }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Continue to Stripe', exact: true }).click();
    }
    // Hold actual automatic requests open: background fetches must not change button availability.
    for (const purchases of [false, true]) {
        const { page, model } = await setup();
        model.view.currentCheckoutId = id;
        await page.goto(base + (purchases ? '&purchases=1&billing=return' : ''));
        const refresh = page.getByRole('button', { name: 'Refresh status', exact: true });
        await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'Refresh status' && !b.disabled));
        const checkout = page.getByRole('button', { name: 'Continue checkout', exact: true });
        let release, arrived;
        const blocked = new Promise(resolve => release = resolve);
        const started = new Promise(resolve => arrived = resolve);
        const matches = path => path.endsWith(purchases ? '/billing/purchases' : '/billing');
        model.beforeRead = async path => { if (matches(path)) { arrived(); await blocked; } };
        await started;
        assert.equal(await refresh.isEnabled(), true, 'Polling leaves Refresh status enabled');
        if (!purchases) assert.equal(await checkout.isEnabled(), true, 'Polling leaves Continue checkout enabled');
        const response = page.waitForResponse(r => matches(new URL(r.url()).pathname));
        release(); await response;
        let finish;
        const manual = new Promise(resolve => finish = resolve);
        model.beforeRead = async path => { if (matches(path)) await manual; };
        await refresh.click();
        assert.equal(await refresh.isDisabled(), true, 'Explicit refresh has one stable busy state');
        if (!purchases) assert.equal(await checkout.isDisabled(), true, 'Manual refresh prevents conflicting actions');
        finish();
        await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'Refresh status' && !b.disabled));
        if (!purchases) assert.equal(await checkout.isEnabled(), true);
        await page.close();
    }
    // Both navigation and identity invalidation suppress late redirects; no real Stripe request is made.
    for (const change of ['Leave billing page', 'Change session']) for (const portal of [false, true]) {
        const { page, model } = await setup();
        let release, signal;
        const started = new Promise(r => signal = r);
        const response = new Promise(r => release = r);
        if (portal) { model.view.canOpenPortal = true; model.portal = async () => { signal(); await response; return { url: 'https://billing.stripe.com/p/session/fixture' }; }; }
        else model.create = async () => { signal(); await response; return { id, status: 'Open', householdId: 'home', checkoutUrl: 'https://checkout.stripe.com/c/pay/fixture' }; };
        await page.goto(base + (portal ? '&purchases=1' : ''));
        if (portal) await page.getByRole('button', { name: 'Manage in Stripe', exact: true }).click(); else await start(page);
        await started;
        await page.getByRole('button', { name: change, exact: true }).evaluate(button => button.click());
        const received = page.waitForResponse(r => r.url().endsWith(portal ? '/portal-sessions' : '/checkouts'));
        release(); await received;
        await page.waitForTimeout(300);
        assert.ok(page.url().startsWith(base)); assert.deepEqual(model.hosted, []);
        await page.close();
    }
    {
        const { page, model } = await setup();
        model.view.currentCheckoutId = id; model.view.currentCheckoutStatus = 'Pending';
        await page.goto(base + '&checkout=' + old);
        await page.getByRole('button', { name: 'Cancel this checkout', exact: true }).waitFor();
        assert.equal(await page.getByText('Checkout expired', { exact: true }).count(), 0);
        assert.ok(model.reads.some(p => p.endsWith('/checkouts/' + id)));
        await page.close();
    }
    {
        const { page, model } = await setup();
        model.view = { ...model.view, canNominate: true, isBillingManager: false, canStartCheckout: false };
        await page.goto(base);
        await page.getByRole('button', { name: 'I will pay for our household', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
        await page.getByRole('dialog', { name: 'Accept billing responsibility?', exact: true }).waitFor();
        await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
        await page.getByRole('dialog', { name: 'Start Premium for your household?', exact: true }).waitFor();
        await page.getByRole('dialog').getByRole('button', { name: 'Continue to Stripe', exact: true }).click();
        await page.waitForURL('https://checkout.stripe.com/**');
        model.view = { ...model.view, premium: true, status: 'Active', paidThrough: '2027-01-01T00:00:00Z', premiumUntil: '2027-01-01T00:00:00Z', receiptMonthlyLimit: null, canStartCheckout: false };
        await page.goto(base + '&billing=success&checkout=' + id);
        await page.getByText('Your payment has been verified and Premium is available for this household.', { exact: true }).waitFor();
        await page.getByText('3 successful receipt scans this month', { exact: true }).waitFor();
        await page.locator('summary').filter({ hasText: 'Choose what fits your household' }).click();
        await page.getByRole('button', { name: 'Explore the Premium benefits', exact: true }).click();
        await page.getByText('Illustrative example — these are not your household finances.', { exact: true }).waitFor();
        model.view = { ...model.view, status: 'PastDue', canOpenPortal: true, subscriptionId: id, accessUntil: '2027-01-08T00:00:00Z' };
        await page.reload();
        await page.getByRole('button', { name: 'Update payment method', exact: true }).click();
        await page.waitForURL('https://billing.stripe.com/**');
        await page.close();
    }
    {
        const { page, model } = await setup(); model.view = { ...model.view, isBillingManager: false, canStartCheckout: false, canManageBilling: false };
        await page.goto(base); await page.getByText('Alex', { exact: true }).waitFor();
        assert.equal(await page.getByText('Not assigned', { exact: true }).count(), 0); await page.close();
    }
    console.log('PASS stale-attempt recovery, late checkout/portal redirects, session invalidation, guided consent, verified success, benefit preview, usage and payment recovery');
} finally { await browser?.close(); server.kill(); }
