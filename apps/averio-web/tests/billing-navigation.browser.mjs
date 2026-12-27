import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const port = '5399';
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', port, '--strictPort'], { windowsHide: true, stdio: 'ignore' });
const context = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/billing.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
const artifacts = '../../test-results/billing-navigation';
fs.mkdirSync(artifacts, { recursive: true });
let browser;
try {
    for (let i = 0; i < 80; i++) {
        try { if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const language of ['en', 'de', 'hu']) for (const width of [320, 1440]) {
        console.log('Checking billing navigation', language, width);
        const copy = context.exports['billing' + language.toUpperCase()];
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultNavigationTimeout(60_000);
        const errors = [], reads = [];
        let household = true, purchases = [], payer = false, interested = false;
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript(language => {
            localStorage.setItem('i18nextLng', language);
            window.__AVERIO_CONFIG__ = { apiUrl: location.origin, environment: 'integration' };
        }, language);
        if (width === 320) await page.addInitScript(() => localStorage.setItem('averio.theme', 'dark'));
        await page.route('**/hubs/**', route => route.fulfill({ status: 401 }));
        await page.route('**/api/v1/**', route => {
            const path = new URL(route.request().url()).pathname;
            reads.push(path);
            const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
            if (path.endsWith('/auth/me')) return json({ userId: 'user', email: 'alex@example.test', displayName: 'Alex', emailVerified: true,
                onboardingRequired: !household, household: { householdId: household ? 'home' : '', role: 'owner' } });
            if (path.endsWith('/profile')) return json({ userId: 'user', displayName: 'Alex', email: 'alex@example.test', emailVerified: true, preferredCulture: 'en-US', twoFactorEnabled: false, hasProfilePicture: false });
            if (path.endsWith('/onboarding')) return json({ completed: household, currentStep: 'household', household: { householdId: 'home', name: 'Test household', preferredCurrency: 'HUF' } });
            if (path.endsWith('/billing/purchases')) return json(purchases);
            if (path.endsWith('/billing')) return json({ status: payer ? 'Active' : 'Free', premium: payer, premiumUntil: payer ? '2027-01-19T12:00:00Z' : null,
                paidThrough: payer ? '2027-01-19T12:00:00Z' : null, accessUntil: null, cancellationRequested: false, cancellationConfirmed: false,
                receiptMonthlyLimit: payer ? null : 10, receiptScanningEnabled: true, successfulReceiptScans: 3, receiptUsageMonth: '2026-12-01T00:00:00Z', receiptDailyUploadLimit: 20,
                billingEnvironment: 'sandbox', checkoutEnabled: payer, premiumInterestRegistered: interested, canNominate: false, canAccept: false, canStartCheckout: false,
                canOpenPortal: payer, payerUserId: payer ? 'user' : null, subscriptionId: payer ? 'purchase' : null });
            if (path.endsWith('/households/home')) return json({ id: 'home', name: 'Test household', role: 'owner', members: [] });
            if (path.endsWith('/unread-count')) return json({ count: 0 });
            if (path.endsWith('/csrf')) return json({ token: 'fixture' });
            if (path.endsWith('/engagement')) {
                const { stage } = route.request().postDataJSON();
                if (stage === 'premium_interest') interested = true;
                if (stage === 'premium_interest_withdrawn') interested = false;
                return route.fulfill({ status: 204 });
            }
            return json([]);
        });
        await page.goto(base + '/app/premium');
        await page.getByRole('button', { name: copy.registerInterest, exact: true }).click();
        await page.getByRole('button', { name: copy.withdrawInterest, exact: true }).click();
        await page.getByRole('button', { name: copy.registerInterest, exact: true }).waitFor();
        const plan = page.getByRole('region', { name: copy.plan, exact: true });
        await plan.getByText(copy.inactive, { exact: true }).waitFor();
        assert.equal(await plan.getByRole('heading', { name: copy.compare, exact: true }).count(), 1);
        assert.equal(await plan.getByText(copy.dateUnknown, { exact: true }).count(), 0, 'Free plan hides empty paid dates');
        assert.equal(await page.getByRole('link', { name: copy.purchases, exact: true }).count(), 0, 'Premium has no global purchases shortcut');
        await page.goto(base + '/app/profile');
        const nav = page.locator('main nav');
        if (width < 1024) await nav.getByRole('combobox').selectOption('purchases');
        else await nav.getByRole('link', { name: copy.purchases, exact: true }).click();
        await page.waitForURL('**/purchases');
        await page.getByText(copy.noPurchases, { exact: true }).waitFor();
        assert.equal(await page.locator('aside.av-sidebar').count(), 1, 'Active member retains normal navigation');
        assert.equal(await page.getByRole('link', { name: copy.viewPlan, exact: true }).count(), 1);
        assert.equal(await page.getByRole('link', { name: copy.backApp, exact: true }).count(), 0, 'No duplicate back links');
        const accountNav = page.locator('main nav');
        if (width < 1024) await accountNav.getByRole('combobox').selectOption('password');
        else await accountNav.locator('a[href$="#profile-password"]').click();
        await page.waitForURL('**/app/profile#profile-password');
        await page.goto(base + '/purchases');
        await page.getByText(copy.noPurchases, { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: `${artifacts}/purchases-${language}-${width}.png`, fullPage: true });
        payer = true;
        await page.goto(base + '/app/premium');
        await page.getByRole('link', { name: copy.manageSubscription, exact: true }).waitFor();
        assert.equal(await plan.locator('details').evaluate(element => element.open), false, 'Paid plan starts with a compact comparison');
        await page.screenshot({ path: `${artifacts}/plan-${language}-${width}.png`, fullPage: true });
        await plan.locator('summary').click();
        await plan.getByText(copy.currentPlan, { exact: true }).waitFor();
        household = false;
        purchases = [{ id: 'purchase', householdLabel: 'Former household', status: 'Canceled', environment: 'sandbox', isCurrent: true,
            paidThrough: null, accessUntil: null, canOpenPortal: false, canRequestCancellation: false }];
        reads.length = 0;
        await page.goto(base + '/purchases?billing=return');
        await page.getByText('Former household', { exact: true }).waitFor();
        assert.equal(await page.locator('aside.av-sidebar').count(), 0, 'Former payer retains standalone access');
        assert.equal(reads.some(path => path.includes('/households/') || path.endsWith('/onboarding')), false, 'Fallback never loads household data');
        assert.deepEqual(errors, [], `${language}/${width}: runtime errors`);
        await page.close();
    }
    console.log('PASS unified plan, profile purchases menu, app shell and household-independent fallback; EN/DE/HU desktop/mobile');
} finally { await browser?.close(); server.kill(); }
