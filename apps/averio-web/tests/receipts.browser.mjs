import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import { verifyLargeReceipt } from './receipt-large-review.mjs';
import { verifyReceiptOverview } from './receipt-overview.mjs';
import { verifyReceiptPhoto } from './receipt-photo.mjs';
import { verifyFailedReceiptQuota, verifyUnlimitedReceiptQuota } from './receipt-quota.mjs';
import { verifyReceiptVouchers } from './receipt-vouchers.mjs';
import { verifySharedReceiptReview } from './receipt-shared-review.mjs';
import { verifyReviewRefinements } from './receipt-review-refinements.mjs';

const root = process.cwd();
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', '5281', '--strictPort'], { cwd: root, stdio: 'ignore' });
const url = 'http://localhost:5281/tests/fixtures/receipts.html';
const artifacts = path.resolve(root, '../../test-results/receipts');
fs.mkdirSync(artifacts, { recursive: true });
const copyModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/receipts.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, copyModule);
const moneyCopyModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/personalMoney.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, moneyCopyModule);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=', 'base64');
const receiptImage = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="960"><rect width="320" height="960" fill="white"/><text x="20" y="40">Receipt top</text><text x="20" y="940">Receipt bottom</text></svg>';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser;
try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) break; } catch {} await pause(100); }
    browser = await chromium.launch({ ...(process.argv[2] ? { executablePath: process.argv[2] } : { channel: 'chrome' }), headless: true });
    for (const language of ['en', 'de', 'hu']) for (const dark of [false, true]) for (const width of [375, 1100]) {
        console.log(`Receipt browser scenario: ${language}/${dark ? 'dark' : 'light'}/${width}`);
        const copy = copyModule.exports['receipts' + language.toUpperCase()];
        const moneyCopy = moneyCopyModule.exports['personalMoney' + language.toUpperCase()];
        const hasWallet = language === 'en' && width === 375 && !dark;
        const premium = language === 'en' && width === 1100 && !dark;
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const mobile = width <= 600;
        const manualCategory = mobile && dark && language === 'en';
        const sheet = page.getByRole('dialog', { name: copy.ux.editItem, exact: true });
        const cards = page.locator('[data-receipt-item]');
        const openItem = (index = 0) => cards.nth(index).getByRole('button', { name: copy.ux.edit, exact: true }).click();
        const done = () => sheet.getByRole('button', { name: copy.ux.done, exact: true }).click();
        async function dismissSheet() {
            await page.keyboard.press('Escape');
            await sheet.waitFor({ state: 'hidden' });
        }
        page.setDefaultTimeout(15000);
        const errors = [], uploads = [], posts = [], manualPosts = [];
        let showFailed = false, manualDiscount = false;
        let failInbox = true, failUpload = true, failPost = true, enabled = true;
        let failAccounts = language === 'en' && width === 375 && !dark;
        let uploaded = false, discarded = false, recorded = false, photoDeleted = false, monthlyUsed = 1;
        let reviewState = { version: null, data: null, updatedAt: null };
        page.on('pageerror', e => { errors.push(e.message); console.error('Receipt page error:', e.message); });
        await page.addInitScript(({ language, dark }) => {
            localStorage.setItem('i18nextLng', language);
            document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', dark));
        }, { language, dark });
        const ready = () => ({ id: 'scan', status: recorded ? 'Posted' : 'Ready', version: 'version', attempts: 1,
            createdAt: '2026-10-28T08:00:00Z', expiresAt: '2026-11-04T08:00:00Z', failureCode: null,
            postedTransactionId: recorded ? 'transaction' : null, imageAvailable: !photoDeleted, possibleDuplicate: true, matchingReceiptId: 'original',
            draft: recorded ? null : { merchant: manualCategory && !manualDiscount ? null : 'Shop <script>', date: null, currency: 'EUR', total: '9.00',
                lines: [{ description: 'FOOD APPLES', suggestedDescription: manualCategory && !manualDiscount ? 'Apples' : 'Food Apples', suggestedCategoryId: manualCategory && !manualDiscount ? null : 'food', categorySuggestionSource: dark ? 'HouseholdRule' : 'Model', amount: manualDiscount ? '8.00' : '10.00', kind: 'Item' },
                    ...(manualDiscount ? [{ description: 'Second item', amount: '2.00', kind: 'Item' }] : []),
                    { description: manualDiscount ? 'Coupon' : 'Food Apples Discount', amount: '-1.00', kind: 'Discount' },
                    { description: 'Card', amount: '9.00', kind: 'Payment' }], warnings: ['review_required', 'date_missing', 'verification_incomplete'] } });
        const queued = () => ({ ...ready(), id: 'new-scan', status: discarded ? 'Discarded' : 'Queued', draft: null, postedTransactionId: null });
        await page.route('**/api/v1/**', async route => {
            const req = route.request(), pathname = new URL(req.url()).pathname;
            const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
            const fail = status => route.fulfill({ status, contentType: 'application/problem+json', body: JSON.stringify({ title: 'Please retry', detail: 'Please retry', status }) });
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
            if (pathname.endsWith('/security/csrf')) return json({ token: 'csrf' });
            if (pathname.endsWith('/receipt-scans/capabilities')) return json({ enabled, maxUploadBytes: 10485760, monthlyLimit: 10, monthlyUsed, resetsAt: "2026-11-01T00:00:00Z", postedImageRetentionDays: 365 });
            if (pathname.endsWith('/receipt-scans/scan/review')) {
                if (req.method() === 'PUT') {
                    reviewState = { version: 'review-version', data: req.postDataJSON().data, updatedAt: new Date().toISOString() };
                }
                return json(reviewState);
            }
            if (pathname.endsWith('/receipt-scans/scan/image') && req.method() === 'DELETE') {
                assert.equal(new URL(req.url()).searchParams.get('expectedVersion'), 'version');
                photoDeleted = true; return route.fulfill({ status: 204 });
            }
            if (pathname.endsWith('/receipt-scans/scan')) return json(ready());
            if (pathname.endsWith('/receipt-scans/original')) return json({ ...ready(), id: 'original', status: 'Posted', draft: null, postedTransactionId: 'original-transaction' });
            if (pathname.endsWith('/receipt-scans/original/image') || pathname.endsWith('/receipt-scans/failed/image')) return route.fulfill({ status: 200, contentType: 'image/png', body: png });
            if (pathname.endsWith('/transactions') && req.method() === 'POST') { manualPosts.push(req.postDataJSON()); return json({ id: 'manual-transaction' }); }
            if (pathname.endsWith('/receipt-scans/scan/image')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: receiptImage });
            if (pathname.endsWith('/receipt-scans/scan/transaction')) {
                posts.push(req.postDataJSON());
                if (failPost) { failPost = false; return fail(409); }
                recorded = true; return json({ id: 'transaction' });
            }
            if (pathname.endsWith('/receipt-scans/new-scan') && req.method() === 'DELETE') {
                assert.equal(new URL(req.url()).searchParams.get('expectedVersion'), 'version');
                discarded = true; return route.fulfill({ status: 204 });
            }
            if (pathname.endsWith('/receipt-scans')) {
                if (req.method() === 'POST') {
                    uploads.push(req.postDataBuffer().toString());
                    if (failUpload) {
                        // The server accepted the operation, but its response was lost.
                        failUpload = false; uploaded = true; monthlyUsed++;
                        return fail(503);
                    }
                    // Replaying the same operation returns the accepted scan without charging again.
                    return json(queued());
                }
                if (failInbox) { failInbox = false; return fail(503); }
                return json([ready(), ...(uploaded ? [queued()] : []), ...(showFailed ? [{ ...ready(), id: 'failed', status: 'Failed', draft: null, postedTransactionId: null, failureCode: 'provider_unavailable', possibleDuplicate: false, imageAvailable: true }] : [])]);
            }
            if (pathname.endsWith('/account-owner-options')) return json({ currentMemberId: 'member', members: [] });
            if (pathname.endsWith('/billing')) return json({ premium });
            if (pathname.endsWith('/accounts') && failAccounts) { failAccounts = false; return fail(503); }
            if (pathname.endsWith('/accounts')) return json([
                { id: 'eur', name: 'EUR bank', currency: 'EUR', scope: 'Household', visibility: 'Household', includeInHouseholdReports: true, status: 'Active', owners: [] },
                { id: 'private-eur', name: 'Private EUR', currency: 'EUR', scope: 'Personal', visibility: 'Private', includeInHouseholdReports: false, status: 'Active', owners: [{ householdMemberId: 'member' }] },
                { id: 'huf', name: 'HUF bank', currency: 'HUF', scope: 'Household', visibility: 'Household', includeInHouseholdReports: true, status: 'Active', owners: [] }]);
            if (pathname.endsWith('/categories')) return json([
                { id: 'uncategorized', name: 'Other', systemKey: 'uncategorized', kind: 'Expense', isArchived: false },
                { id: 'food', name: 'Food', systemKey: null, kind: 'Expense', isArchived: false }]);
            if (pathname.endsWith('/personal-money/me')) return hasWallet
                ? json({ walletId: 'wallet', currency: 'EUR', available: '100', entries: [], charges: [] })
                : route.fulfill({ status: 204 });
            return json([]);
        });
        await page.goto(url);
        await page.getByRole('button', { name: copy.retry, exact: true }).click();
        if (language === 'en' && width === 375 && !dark) {
            await page.getByRole('list', { name: copy.title }).getByRole('progressbar').waitFor();
            assert.equal(failAccounts, true, 'An unstarted receipt overview must not fetch accounts before selection.');
        }
        await page.getByRole('button', { name: copy.review, exact: true }).click();
        const reviewDialog = page.getByRole('dialog', { name: copy.review, exact: true });
        await reviewDialog.getByText(copy.warnings.verification_incomplete, { exact: true }).waitFor({ state: 'visible' });
        const shortcuts = reviewDialog.getByRole('navigation', { name: mobile ? copy.ux.mobileSections : copy.review });
        for (const [label, heading] of [[copy.ux.jumpItems, copy.itemsStep], [copy.ux.jumpTotal, copy.confirmStep], [copy.ux.jumpDetails, copy.detailsStep]]) {
            await shortcuts.getByRole('button', { name: label, exact: true }).click();
            await reviewDialog.getByRole('heading', { name: heading, exact: true }).and(page.locator(':focus')).waitFor();
        }
        assert.equal(await reviewDialog.getByRole('complementary', { name: copy.imageAlt }).isVisible(), !mobile, 'Laptop-sized desktop review has a side-by-side photo.');
        assert.equal(await page.locator('input[id$="-amount"]').isVisible(), !mobile, 'Desktop opens an item that still needs a category.');
        assert.doesNotMatch(await page.getByRole('dialog', { name: copy.review, exact: true }).innerText(), /\breceipts\.[a-zA-Z]/, 'Receipt review must not expose untranslated keys.');
        if (!mobile) await page.getByRole('button', { name: copy.ux.editAll, exact: true }).click();
        await page.getByText(copy.ux.correctTotal, { exact: true }).click();
        if (language === 'en' && width === 375 && !dark) {
            assert.equal(failAccounts, false, 'The account lookup fails in the editor.');
            await reviewDialog.getByRole('button', { name: copy.retry, exact: true }).click();
        }
        // Accidental dismissal must not silently erase reviewed values.
        await page.getByLabel(copy.reviewedTotal, { exact: true }).fill('8');
        await page.getByText(copy.itemsAbove.replace('{{amount}}', new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' }).format(1)), { exact: true }).waitFor();
        await page.locator('#receipt-save-blocker').getByRole('button', { name: new RegExp(copy.ux.reviewTotal) }).click();
        assert.equal(await page.getByLabel(copy.reviewedTotal, { exact: true }).evaluate(input => input === document.activeElement), true,
            'The total warning opens the reviewed total input.');
        await page.keyboard.press('Escape');
        await reviewDialog.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: copy.review, exact: true }).click();
        assert.equal(await page.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '8');
        if (mobile) await openItem();
        else await page.getByRole('button', { name: copy.ux.editAll, exact: true }).click();
        await page.locator('input[id$="-amount"]').fill('0');
        await page.waitForFunction(() => document.querySelector('input[id$="-amount"]')?.getAttribute('aria-invalid') === 'true');
        assert.equal(await page.locator('input[id$="-amount"]').getAttribute('aria-invalid'), 'true');
        await page.getByText(copy.invalidItemAmount, { exact: true }).waitFor();
        if (mobile) await dismissSheet();
        await page.keyboard.press('Escape');
        await reviewDialog.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: copy.review, exact: true }).click();
        assert.equal(await page.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '8', 'Autosaved review resumes on another visit.');
        if (mobile) await openItem();
        if (!mobile) await page.getByRole('button', { name: copy.ux.editAll, exact: true }).click();
        await page.locator('input[id$="-amount"]').fill('9');
        if (mobile) await dismissSheet();
        await page.getByText(copy.ux.correctTotal, { exact: true }).click();
        await page.getByLabel(copy.reviewedTotal, { exact: true }).fill('9.00');
        assert.equal(await page.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '9.00');
        // On mobile, photo inspection sits near the compact receipt summary.
        const photoAction = page.getByRole('dialog', { name: copy.review, exact: true });
        await (mobile ? photoAction : photoAction.locator('footer')).getByRole('button', { name: copy.expandPhoto, exact: true }).click();
        const zoom = page.getByRole('dialog', { name: copy.expandPhoto, exact: true }).getByRole('slider', { name: copy.zoom, exact: true });
        const zoomLabel = zoom.locator('..');
        assert.equal(await zoomLabel.locator('output').textContent(), '100%');
        assert.doesNotMatch(await zoomLabel.textContent(), /[\x00-\x08\x0B\x0C\x0E-\x1F]/);
        await zoom.focus(); await page.keyboard.press('End');
        assert.equal(await zoom.inputValue(), '400');
        assert.equal(await zoomLabel.locator('output').textContent(), '400%');
        await verifyReceiptPhoto(page, page.getByRole('dialog', { name: copy.expandPhoto, exact: true }), copy);
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: copy.review, exact: true }).getByRole('button', { name: copy.viewMatch, exact: true }).click();
        const matchDialog = page.getByRole('dialog', { name: copy.matchTitle, exact: true });
        await matchDialog.getByRole('link', { name: copy.openTransaction, exact: true }).waitFor();
        assert.ok((await matchDialog.getByRole('link').getAttribute('href')).includes('original-transaction'));
        await page.keyboard.press('Escape');
        async function assertItemAlignment() {
            if (width < 640) return;
            const rows = await page.locator('input[id$="-description"]').evaluateAll(inputs => inputs.map(input => {
                const row = input.parentElement.parentElement;
                const controls = [input, row.children[1].querySelector('button'), row.querySelector('input[id$="-amount"]'), row.lastElementChild.querySelector('button')];
                return controls.map(control => control.getBoundingClientRect().top);
            }));
            for (const tops of rows) assert.ok(Math.max(...tops) - Math.min(...tops) <= 2,
                'Description, category, amount and remove must align even with suggestions, discounts and household-rule controls.');
        }
        const confirm = page.getByRole('button', { name: copy.confirm, exact: true });
        assert.equal(await confirm.count(), 0);
        const nextStep = reviewDialog.locator('[data-review-next]');
        assert.equal(await nextStep.isEnabled(), true);
        await nextStep.click();
        await page.getByTestId('receipt-account-select').and(page.locator(':focus')).waitFor();
        const dateEntry = page.locator('input[data-localized-date]');
        const dateText = day => language === 'hu' ? '2026. 10. ' + day + '.' : language === 'de' ? day + '.10.2026' : '10/' + day + '/2026';
        assert.equal(await dateEntry.inputValue(), '', 'Missing dates must not silently become today.');
        await dateEntry.fill(language === 'hu' ? '2026. 02. 31.' : language === 'de' ? '31.02.2026' : '02/31/2026');
        assert.equal(await dateEntry.evaluate(input => input.validity.patternMismatch), true, 'Impossible calendar dates remain invalid.');
        assert.equal(await page.locator('input[type="date"]').inputValue(), '', 'Invalid localized text cannot retain a stale ISO date.');
        await dateEntry.fill('');
        const account = page.getByTestId('receipt-account-select');
        const chooseAccount = async id => { await account.click(); await page.locator(`[data-account-id="${id}"]`).click(); };
        assert.equal(await account.innerText(), copy.ux.chooseAccount, 'Receipt review requires an explicit account selection.');
        assert.equal(await page.getByRole('checkbox', { name: copy.reviewConsent }).count(), 0, 'Confirmation waits until corrections are complete.');
        const labelsToggle = page.getByRole('button').filter({ hasText: copy.optionalLabels });
        assert.equal(await labelsToggle.getAttribute('aria-expanded'), 'false');
        await labelsToggle.click();
        await page.getByText(copy.labelsChooseAccount, { exact: true }).waitFor();
        await account.click();
        assert.equal(await page.locator('[data-account-id="huf"]').count(), 0, 'No implicit currency conversion.');
        assert.equal(await page.locator('[data-account-id="private-eur"]').getAttribute('aria-disabled'), String(!premium),
            'Free households cannot select a private account for a scanned receipt.');
        assert.equal(await page.locator('[data-account-id="private-eur"] svg').count(), 1, 'The private account has a Premium crown.');
        if (!premium) {
            await page.getByText(copy.privateAccountPremiumHelp).waitFor();
            await page.locator('[data-account-id="private-eur"]').focus();
            await page.keyboard.press('Enter');
            assert.equal(await account.getAttribute('aria-expanded'), 'true', 'A locked account stays discoverable without being selected.');
            assert.equal(await account.innerText(), copy.ux.chooseAccount);
            assert.ok(await account.getAttribute('aria-describedby'), 'The trigger announces the restriction before opening.');
        }
        await account.click();
        assert.equal(await page.getByRole('checkbox', { name: copy.reviewConsent }).count(), 0);
        assert.equal(await confirm.count(), 0, 'A mismatched item total cannot be confirmed.');
        if (manualCategory) {
            await page.locator('#receipt-save-blocker').getByRole('button', { name: new RegExp(copy.ux.missingCategory) }).click();
            await sheet.waitFor();
            await dismissSheet();
        }
        if (mobile) await openItem();
        assert.equal(await page.locator('input[id$="-amount"]').inputValue(), '9', 'Unique matching discount prefills the net item amount.');
        if (!mobile) await page.getByText(copy.discountsSuggested, { exact: true }).waitFor();
        await page.getByText(copy.originalLine.replace('{{description}}', 'FOOD APPLES'), { exact: true }).waitFor();
        const remember = page.getByRole('checkbox', { name: new RegExp(copy.rememberCategory) });
        if (manualCategory) {
            assert.equal(await remember.isDisabled(), true);
            await sheet.getByRole('button', { name: 'Category', exact: true }).click();
            const picker = page.getByRole('dialog', { name: 'Category', exact: true });
            await picker.getByRole('button', { name: /^Food/ }).click();
            assert.equal(await remember.isVisible(), true, 'An unknown merchant does not hide the remember control.');
            assert.equal(await remember.isDisabled(), true);
            await dismissSheet();
            await page.getByLabel('Merchant / Store', { exact: true }).fill('Reviewed shop');
            await openItem();
            assert.equal(await remember.isEnabled(), true);
        } else {
            await page.getByText(dark ? copy.householdRuleSuggestion : copy.modelCategorySuggestion, { exact: true }).waitFor();
            await assertItemAlignment();
            await page.getByRole('button', { name: copy.suggestion.replace('{{category}}', 'Food'), exact: true }).click();
        }
        assert.equal(await remember.isChecked(), false, 'Household rule sharing is opt-in.');
        const rememberHelp = page.getByRole('button', { name: new RegExp(copy.rememberCategory) });
        await rememberHelp.click();
        await page.getByRole('dialog', { name: copy.rememberCategory, exact: true }).waitFor();
        assert.equal(await page.getByRole('dialog', { name: copy.rememberCategory, exact: true }).innerText(), copy.rememberCategoryHelp);
        assert.equal(await remember.isChecked(), false, 'Opening help must not change rule consent.');
        await page.keyboard.press('Escape');
        if (dark) await remember.check();
        await assertItemAlignment();
        await page.locator('input[id$="-amount"]').fill('0009,00');
        assert.deepEqual(errors, [], 'Editing comma-decimal amounts must not crash the compact summary.');
        if (mobile) await done();
        await page.getByLabel(copy.reviewedTotal, { exact: true }).fill('0009,00');
        await dateEntry.fill(dateText('28'));
        await dateEntry.blur();
        assert.equal(await dateEntry.inputValue(), dateText('28'));
        assert.equal(await page.locator('input[type="date"]').inputValue(), '2026-10-28', 'Localized entry preserves ISO dates for the calendar and API.');
        await chooseAccount('eur');
        await page.getByText(copy.labelsChooseAccount, { exact: true }).waitFor({ state: 'hidden' });
        if (hasWallet) {
            await openItem();
            const itemButton = page.getByRole('button', { name: moneyCopy.itemCharge + ' · Food Apples', exact: true });
            const item = page.locator('[data-receipt-item]').first();
            const description = async () => itemButton.evaluate(button => document.getElementById(button.getAttribute('aria-describedby')).textContent);
            assert.equal(await description(), moneyCopy.itemChargeAmount + ': €0.00');
            await itemButton.click();
            const allocation = page.getByRole('dialog', { name: moneyCopy.itemAllocationTitle, exact: true });
            await allocation.getByRole('checkbox', { name: moneyCopy.itemCharge, exact: true }).check();
            await allocation.locator('input[inputmode="decimal"]').fill('0000,5000');
            await page.keyboard.press('Escape');
            assert.equal(await description(), moneyCopy.itemChargeAmount + ': €0.50');
            assert.equal(await item.getByText(moneyCopy.itemChargeAmount + ': €0.50', { exact: true }).isVisible(), true);
            await done();
            assert.equal(await item.getByText(moneyCopy.itemChargeAmount + ': €0.50', { exact: true }).isVisible(), true,
                'The allocation remains visible when receipt item details are collapsed.');
        }
        await page.getByRole('heading', { name: copy.confirmStep, exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, `confirm-${language}-${dark}-${width}.png`), fullPage: true });
        await page.getByText(copy.observations, { exact: true }).click();
        await page.getByRole('checkbox', { name: copy.reviewConsent }).check();
        assert.ok((await page.locator('details').filter({ has: page.getByText(copy.observations, { exact: true }) }).textContent()).includes('Discount'));
        if (mobile) {
            await page.getByText(copy.viewPhoto, { exact: true }).click();
            await page.getByAltText(copy.imageAlt).filter({ visible: true }).last().waitFor();
            await page.getByText(copy.viewPhoto, { exact: true }).click();
        } else {
            assert.equal(await page.getByText(copy.viewPhoto, { exact: true }).isVisible(), false, 'Desktop review uses its dedicated photo pane.');
        }
        await page.screenshot({ path: path.join(artifacts, `review-${language}-${dark}-${width}.png`), fullPage: true });
        if (mobile) {
            await openItem();
            await sheet.getByRole('button', { name: copy.expandPhoto, exact: true }).click();
            const itemPhoto = page.getByRole('dialog', { name: copy.expandPhoto, exact: true });
            await itemPhoto.getByAltText(copy.imageAlt).waitFor();
            await page.keyboard.press('Escape');
            await itemPhoto.waitFor({ state: 'hidden' });
            assert.equal(await sheet.isVisible(), true, 'Closing the photo returns to the same item sheet.');
        }
        await page.locator('input[id$="-description"]').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, `items-${language}-${dark}-${width}.png`), fullPage: true });
        if (mobile) await done();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        const consent = page.getByRole('checkbox', { name: copy.reviewConsent });
        if (!hasWallet) {
            for (const accountId of premium ? ['private-eur', 'eur'] : ['eur']) {
                await chooseAccount(accountId);
                assert.equal(await consent.isChecked(), false, 'Changing account/privacy invalidates the reviewed intent.');
                assert.equal(await confirm.count(), 0, 'A changed account requires fresh acknowledgement.');
                await consent.check();
                assert.equal(await confirm.isEnabled(), true);
            }
        }
        await dateEntry.fill(dateText('29'));
        assert.equal(await consent.isChecked(), false, 'Changing receipt details invalidates acknowledgement.');
        assert.deepEqual(errors, [], 'Editing comma-decimal amounts must not crash the compact summary.');
        await dateEntry.fill(dateText('28'));
        await consent.check();
        await confirm.click();
        await page.getByRole('alert').filter({ hasText: 'Please retry' }).waitFor();
        if (mobile) await openItem();
        assert.equal(await page.locator('input[id$="-amount"]').inputValue(), '0009,00', 'Posting failure retains the reviewed form.');
        if (mobile) await done();
        await confirm.click();
        await page.getByRole('button', { name: copy.overview.history, exact: true }).click();
        await page.getByText(copy.overview.details, { exact: true }).click();
        await page.getByRole('link', { name: copy.openTransaction, exact: true }).waitFor();
        assert.equal(posts.length, 2);
        assert.deepEqual(posts[0], posts[1], 'Retry uses the same draft and reviewed values.');
        assert.equal(posts[1].currency, 'EUR');
        assert.equal(posts[1].transaction.items.length, 1, 'Discount and payment lines cannot become extra expenses.');
        assert.equal(posts[1].transaction.items[0].categoryId, 'food');
        assert.deepEqual(posts[1].rememberCategoryRules, dark ? [{ lineIndex: 0, itemIndex: 0 }] : [], 'Only explicit rule consent is submitted.');
        assert.equal(posts[1].reviewedTotal, '9');
        assert.equal(posts[1].transaction.items[0].amount, '9', 'Leading-zero/comma item amounts must use the same canonical API format.');
        if (hasWallet) assert.equal(posts[1].transaction.items[0].personalMoneyAmount, '0.5', 'Personal Money allocations must use canonical decimal strings too.');
        await page.screenshot({ path: path.join(artifacts, `inbox-${language}-${dark}-${width}.png`), fullPage: true });
        if (hasWallet) {
            // Sideways synthetic receipt with a dark background and a footer barcode.
            const data = await page.evaluate(() => {
                const canvas = document.createElement('canvas');
                canvas.width = 900;
                canvas.height = 500;
                const c = canvas.getContext('2d');
                c.fillStyle = '#222';
                c.fillRect(0,0,900,500);
                c.translate(900,0);
                c.rotate(Math.PI/2);
                c.fillStyle = '#999';
                c.fillRect(120,50,260,800);
                c.fillStyle = '#111';
                for (let y=100;y<650;y+=22) c.fillText('Test receipt                   12.50',155,y);
                for (let x=160;x<340;x+=4) c.fillRect(x,735,2,45);
                return canvas.toDataURL().split(',')[1];
            });
            await page.locator('input[type="file"]').first().setInputFiles({
                name: 'sideways.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
            });
            const dimensions = () => page.getByAltText(copy.selectedPhoto).evaluate(async img => {
                await img.decode();
                return [img.naturalWidth,img.naturalHeight];
            });
            await page.getByRole('button', { name: copy.fullFrame, exact: true }).waitFor();
            const [w,h] = await dimensions();
            assert.ok(w >= 260 && w < 500 && h >= 800 && h < 900);
            await page.getByRole('button', { name: copy.turnPhoto, exact: true }).click();
            assert.deepEqual(await dimensions(), [h,w]);
            await page.getByRole('button', { name: copy.originalPhoto, exact: true }).click();
            assert.deepEqual(await dimensions(), [900,500]);
            await page.getByRole('button', { name: copy.removePhoto, exact: true }).click();
        }
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
        await page.getByAltText(copy.selectedPhoto).waitFor();
        await page.getByRole('button', { name: copy.removePhoto, exact: true }).click();
        assert.equal(await page.getByAltText(copy.selectedPhoto).count(), 0);
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
        await page.getByAltText(copy.selectedPhoto).waitFor();
        await page.screenshot({ path: path.join(artifacts, `photo-${language}-${dark}-${width}.png`), fullPage: true });
        await page.getByRole('button', { name: copy.upload, exact: true }).click();
        await page.getByRole('button', { name: copy.retryUpload, exact: true }).waitFor();
        const usedAfterAcceptance = monthlyUsed;
        enabled = false;
        await page.getByRole('button', { name: copy.refresh, exact: true }).click();
        await page.getByText(copy.disabled, { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: copy.chooseFile, exact: true }).isDisabled(), true);
        assert.equal(await page.getByRole('button', { name: copy.takePhoto, exact: true }).isDisabled(), true);
        assert.equal(await page.locator('input[type="file"]').first().isDisabled(), true);
        assert.equal(await page.getByRole('button', { name: copy.retryUpload, exact: true }).isEnabled(), true);
        await page.getByRole('button', { name: copy.retryUpload, exact: true }).click();
        await page.getByRole('list', { name: copy.title, exact: true }).getByText(copy.status.Queued, { exact: true }).waitFor();
        const operation = body => /name="operationId"\r\n\r\n([^\r]+)/.exec(body)?.[1];
        assert.equal(uploads.length, 2);
        assert.equal(monthlyUsed, usedAfterAcceptance, 'Disabled-state recovery must not consume another scan.');
        enabled = true;
        assert.ok(operation(uploads[0]));
        assert.equal(operation(uploads[0]), operation(uploads[1]), 'Upload retry must reuse its operation ID.');
        await page.getByRole('button', { name: copy.discard, exact: true }).click();
        await page.getByRole('button', { name: copy.discard, exact: true }).last().click();
        await page.getByRole('button', { name: copy.overview.history, exact: true }).click();
        await page.getByRole('list', { name: copy.title, exact: true }).getByText(copy.status.Discarded, { exact: true }).waitFor();
        assert.equal(posts.length, 2, 'Upload and discard never post financial records.');
        monthlyUsed = 10;
        await page.getByRole('button', { name: copy.refresh, exact: true }).click();
        await page.getByText(copy.quotaExhausted, { exact: true }).last().waitFor();
        assert.equal(await page.locator('#receipt-upload-panel').isVisible(), true, 'Capture remains open after scanning and discarding.');
        assert.equal(await page.getByRole('button', { name: copy.capture, exact: true }).getAttribute('aria-expanded'), 'true');
        assert.equal(await page.getByRole('button', { name: copy.chooseFile, exact: true }).isDisabled(), true);
        await page.getByRole('list', { name: copy.title, exact: true }).locator('li').filter({ has: page.getByText(copy.status.Posted, { exact: true }) }).getByText(copy.overview.details, { exact: true }).click();
        await page.getByRole('button', { name: copy.viewPhoto, exact: true }).click();
        await page.getByRole('dialog').getByAltText(copy.imageAlt).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: copy.deletePhoto, exact: true }).click();
        await page.getByRole('dialog').getByText(copy.deletePhotoHelp, { exact: true }).waitFor();
        await page.getByRole('dialog').getByRole('button', { name: copy.deletePhoto, exact: true }).click();
        await page.getByRole('button', { name: copy.viewPhoto, exact: true }).waitFor({ state: 'hidden' });
        await page.getByRole('link', { name: copy.openTransaction, exact: true }).waitFor();
        assert.equal(posts.length, 2, 'Deleting a photo must not post or delete an expense.');
        enabled = false;
        await page.getByRole('button', { name: copy.refresh, exact: true }).click();
        await page.getByText(copy.disabled, { exact: true }).waitFor();
        assert.equal(await page.locator('input[type="file"]').first().isDisabled(), true);
        showFailed = true;
        await page.getByRole('button', { name: copy.overview.attention, exact: true }).click();
        await page.getByRole('button', { name: copy.refresh, exact: true }).click();
        await page.getByText(copy.providerFailed, { exact: true }).waitFor();
        await page.getByText(copy.newScanCharge, { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: copy.anotherPhoto, exact: true }).isDisabled(), true);
        const beforeManual = monthlyUsed;
        await page.getByRole('button', { name: copy.enterManually, exact: true }).click();
        await page.getByText(copy.manualHelp, { exact: true }).waitFor();
        await page.locator('input[id$="-description"]').fill('Manual groceries');
        await page.locator('input[id$="-amount"]').fill('4.50');
        await page.getByRole('button', { name: copy.ux.addManualDiscount, exact: true }).click();
        assert.equal(await page.locator('button[type="submit"][form="transaction-editor"]').isDisabled(), true,
            'An unapplied manual discount must not silently disappear.');
        await page.getByLabel(copy.ux.manualDiscountName, { exact: true }).fill('Store promotion');
        await page.getByLabel(copy.ux.manualDiscountAmount, { exact: true }).fill('0.50');
        const manualTarget = page.getByLabel(copy.ux.discountTarget.replace('{{description}}', 'Store promotion').replace('{{amount}}', '-0.50'),
            { exact: true });
        const targetPicker = page.getByRole('dialog', { name: copy.ux.discountPickerTitle, exact: true });
        const chooseTarget = async (trigger, itemIndex) => {
            await trigger.click();
            await targetPicker.locator('[data-discount-item-index="' + itemIndex + '"]').click();
            await targetPicker.getByRole('button', { name: copy.ux.confirmDiscountTarget, exact: true }).click();
            await targetPicker.waitFor({ state: 'hidden' });
        };
        await chooseTarget(manualTarget, 0);
        await page.getByRole('button', { name: copy.ux.applyDiscounts, exact: true }).click();
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.getByText(copy.manualHelp, { exact: true }).waitFor({ state: 'hidden' });
        assert.equal(manualPosts.length, 1);
        assert.equal(manualPosts[0].items[0].amount, '4');
        assert.equal(monthlyUsed, beforeManual, 'Manual recovery must not consume scan quota.');
        assert.equal(uploads.length, 2);
        // Unmatched discounts have an explicit recovery flow; applying category
        // suggestions remains separate from household learning and recording.
        recorded = false; manualDiscount = true; enabled = true;
        reviewState = { version: null, data: null, updatedAt: null };
        await page.getByRole('button', { name: copy.refresh, exact: true }).click();
        await page.getByRole('button', { name: copy.review, exact: true }).click();
        const applyCategories = page.getByRole('button', { name: copy.ux.applyCategories.replace('{{count}}', '1'), exact: true });
        await applyCategories.click();
        await applyCategories.waitFor({ state: 'hidden' });
        if (mobile) await page.getByRole('group', { name: copy.ux.mobileSections })
            .getByRole('button', { name: copy.ux.discountsTab.replace('{{count}}', '1') }).click();
        const applyDiscounts = page.getByRole('button', { name: copy.ux.applyDiscounts, exact: true });
        assert.equal(await applyDiscounts.isDisabled(), true);
        const assignment = page.getByLabel(copy.ux.discountTarget.replace('{{description}}', 'Coupon').replace('{{amount}}', '-1.00'), { exact: true });
        if (mobile && !await assignment.isVisible()) await page.locator('summary').filter({ hasText: 'Coupon' }).click();
        await chooseTarget(assignment, 0);
        assert.equal(await applyDiscounts.isEnabled(), true);
        await applyDiscounts.click();
        const reassignDiscounts = page.getByRole('button', { name: copy.ux.reassignDiscounts, exact: true });
        await reassignDiscounts.waitFor();
        if (mobile && !await assignment.isVisible()) await page.locator('summary').filter({ hasText: 'Coupon' }).click();
        assert.equal(await assignment.isVisible(), true, 'Assignments remain editable after applying discounts.');
        await chooseTarget(assignment, 1);
        await page.getByRole('button', { name: copy.ux.discountsPending, exact: true }).waitFor();
        assert.equal(await page.getByRole('checkbox', { name: copy.reviewConsent }).count(), 0);
        await reassignDiscounts.click();
        await reassignDiscounts.click();
        assert.equal(await page.getByRole('button', { name: copy.confirm, exact: true }).count(), 0);
        if (!mobile) await page.getByRole('button', { name: copy.ux.editAll, exact: true }).click();
        if (mobile) await page.getByRole('group', { name: copy.ux.mobileSections }).getByRole('button', { name: copy.ux.allItemsTab }).click();
        if (mobile) await openItem();
        assert.equal(await page.locator('input[id$="-amount"]').nth(0).inputValue(), '8', 'Previous discount restored on its old item.');
        assert.equal(await page.getByRole('checkbox', { name: new RegExp(copy.rememberCategory) }).first().isChecked(), false);
        if (mobile) { await done(); await openItem(1); }
        assert.equal(await page.locator('input[id$="-amount"]').nth(mobile ? 0 : 1).inputValue(), '1', 'Repeated updating applies the discount only once to the new item.');
        if (mobile) await dismissSheet();
        assert.equal(posts.length, 2, 'Review actions do not record another expense.');
        await page.screenshot({ path: path.join(artifacts, `simplified-${language}-${dark}-${width}.png`), fullPage: true });
        assert.deepEqual(errors, []);
        await page.close();
    }
    await verifyLargeReceipt(browser, url, artifacts);
    await verifyReceiptOverview(browser, url, artifacts);
    await verifyFailedReceiptQuota(browser, url);
    await verifyUnlimitedReceiptQuota(browser, url, copyModule.exports);
    await verifyReceiptVouchers(browser, url, copyModule.exports);
    await verifySharedReceiptReview(browser, url, copyModule.exports.receiptsEN);
    await verifyReviewRefinements(browser, url, copyModule.exports.receiptsEN);
    console.log('PASS receipt inbox, reconciliation, categories, posting/upload retry, discard, disabled state, large item lists and EN/DE/HU mobile/desktop themes');
} finally { await browser?.close(); server.kill(); }



