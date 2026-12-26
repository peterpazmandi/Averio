import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
const root = process.cwd();
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', '5274', '--strictPort'], { cwd: root, windowsHide: true, stdio: 'ignore' });
const url = 'http://localhost:5274/tests/fixtures/transaction-editor.html';
const artifacts = path.resolve(root, '../../test-results/personal-money');
fs.mkdirSync(artifacts, { recursive: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const context = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/personalMoney.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/transactionManagement.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
for (const file of ['recurring', 'reimbursements']) {
    vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/i18n/locales/' + file + '.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
}
let browser;
try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) break; } catch {} await pause(100); }
    browser = await chromium.launch({ ...(process.argv[2] ? { executablePath: process.argv[2] } : { channel: 'chrome' }), headless: true });
    for (const language of ['en', 'de', 'hu']) for (const dark of [false, true]) for (const width of [320, 375, 1440]) {
        const copy = context.exports['personalMoney' + language.toUpperCase()];
        const transactionCopy = context.exports['transactionManagement' + language.toUpperCase()];
        const recurringCopy = context.exports['recurring' + language.toUpperCase()];
        const reimbursementCopy = context.exports['reimbursements' + language.toUpperCase()];
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [];
        let editing = false;
        let ineligible = false;
        let legacy = false;
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({ language, dark }) => {
            localStorage.setItem('i18nextLng', language);
            document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', dark));
        }, { language, dark });
        await page.route('**/api/v1/**', async route => {
            const pathname = new URL(route.request().url()).pathname;
            const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
            if (pathname.endsWith('/account-owner-options')) return json({ currentMemberId: 'member', members: [] });
            if (pathname.endsWith('/accounts')) return json([
                { id: 'private', name: 'Private', currency: 'EUR', scope: 'Personal', visibility: 'Private', includeInHouseholdReports: false, status: 'Active', owners: [{ householdMemberId: 'member' }] },
                { id: 'shared', name: 'Shared', currency: 'EUR', scope: ineligible ? 'Personal' : 'Household', visibility: 'Household', includeInHouseholdReports: true, status: 'Active', owners: [{ householdMemberId: 'member' }] }]);
            if (pathname.endsWith('/personal-money/me')) return json({ walletId: 'wallet', currency: 'EUR', available: '100',
                entries: editing ? ['-0.3', '0.1'].map((amount, i) => ({ id: 'entry-' + i, amount,
                    kind: 'SharedCharge', transactionId: 'receipt', transactionItemId: legacy ? null : 'stable-item' })) : [], charges: [] });
            if (pathname.endsWith('/categories')) return json([{ id: 'category', name: 'Other', systemKey: 'uncategorized', kind: 'Expense', isArchived: false, children: [] }]);
            if (pathname.endsWith('/labels')) return json([{ id: 'label', name: 'Travel', scope: 'Household' }]);
            return json([]);
        });
        await page.goto(url);
        const disclosures = page.locator('button[aria-controls][aria-expanded]:not([popovertarget])');
        assert.equal(await disclosures.count(), 4);
        for (const d of await disclosures.all()) assert.equal(await d.getAttribute('aria-expanded'), 'false');
        const notes = disclosures.filter({ hasText: transactionCopy.notesAndLabels });
        const recurrence = disclosures.filter({ hasText: recurringCopy.makeRecurring });
        const reimbursement = disclosures.filter({ hasText: reimbursementCopy.settings });
        const notesHelp = notes.locator('..').locator('[popovertarget]');
        const heading = notes.locator('span.font-semibold');
        const checkHelpPlacement = async () => {
            const gap = await heading.evaluate(element => {
                const text = document.createRange();
                text.selectNodeContents(element);
                const help = element.closest('button').parentElement.querySelector('button[popovertarget]');
                return help.getBoundingClientRect().left - text.getBoundingClientRect().right;
            });
            assert.ok(gap >= -0.5 && gap <= 8,
                `Help must be beside the disclosure label without overlapping it (${language}/${width}, gap ${gap}px).`);
        };
        await checkHelpPlacement();
        if (language === 'hu' && width === 320) {
            const font = await page.addStyleTag({ content: 'body { font-family: Georgia, serif !important; }' });
            await checkHelpPlacement();
            await font.evaluate(element => element.remove());
        }
        await notesHelp.click();
        assert.equal(await notes.getAttribute('aria-expanded'), 'false', 'Opening help does not open the disclosure.');
        await page.keyboard.press('Escape');
        assert.equal(await notesHelp.evaluate(button => button === document.activeElement), true);
        const account = page.locator('select').filter({ has: page.locator('option[value="shared"]') });
        await account.selectOption('shared');
        await page.locator('input[required][maxlength="160"]').fill('Mixed receipt');
        await page.locator('input[inputmode="decimal"]').first().fill('12.50');
        const checkbox = page.getByRole('checkbox', { name: copy.itemCharge, exact: true });
        const allowanceButton = page.getByRole('button', { name: copy.itemCharge + ' · Mixed receipt', exact: true });
        const allocationDescription = () => allowanceButton.evaluate(button => document.getElementById(button.getAttribute('aria-describedby')).textContent);
        assert.ok((await allocationDescription()).includes(copy.itemChargeAmount), 'Unallocated items expose their current amount.');
        assert.equal(await checkbox.count(), 0, 'Allowance options take no extra form row while closed.');
        await allowanceButton.click();
        await checkbox.waitFor();
        assert.equal(await checkbox.isDisabled(), false, 'Shared household purchases must support Personal Money item allocation.');
        await checkbox.check();
        await page.locator('input[inputmode="decimal"]').nth(1).fill('5.00');
        await page.screenshot({ path: path.join(artifacts, 'allowance-popup-' + language + '-' + dark + '-' + width + '.png'), fullPage: true });
        await page.keyboard.press('Escape');
        assert.equal(await allowanceButton.evaluate(button => button === document.activeElement), true, 'Closing allowance settings restores keyboard focus.');
        assert.ok((await allocationDescription()).includes('5'), 'The accessible description follows the allocation.');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => !!document.body.dataset.saved);
        const saved = await page.evaluate(() => JSON.parse(document.body.dataset.saved));
        assert.equal(saved.chargePersonalMoney, false, 'Item allocations must not create whole-transaction double charges.');
        assert.equal(saved.items[0].personalMoneyAmount, '5.00');
        assert.equal(saved.items[0].amount, '12.50');
        assert.equal(saved.visibility, 'Household');
        await account.selectOption('private');
        await allowanceButton.click();
        assert.equal(await checkbox.isDisabled(), false, 'Private account purchases must support the same item controls.');
        await checkbox.check();
        await page.locator('input[inputmode="decimal"]').nth(1).fill('2.00');
        await page.keyboard.press('Escape');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => JSON.parse(document.body.dataset.saved).items[0].personalMoneyAmount === '2.00');
        const privateCharge = await page.evaluate(() => JSON.parse(document.body.dataset.saved));
        assert.equal(privateCharge.items[0].personalMoneyAmount, '2.00');
        assert.equal(privateCharge.visibility, 'Private');
        await heading.click();
        await page.locator('textarea').fill('Keep my note');
        await page.getByRole('button', { name: 'Travel', exact: true }).click();
        if (language === 'en' && !dark && width === 320) {
            const longNote = 'long notes '.repeat(45).trimEnd();
            await page.locator('textarea').fill(longNote);
            await heading.click({ position: { x: 5, y: 8 } });
            const summary = notes.locator('.line-clamp-2');
            assert.ok((await summary.boundingBox()).height <= 40, 'Long notes must not dominate the collapsed section.');
            await page.locator('button[type="submit"][form="transaction-editor"]').click();
            await page.waitForFunction(expected => JSON.parse(document.body.dataset.saved).note === expected, longNote);
            await heading.click({ position: { x: 5, y: 8 } });
            assert.equal(await page.locator('textarea').inputValue(), longNote, 'The full note remains editable.');
            await page.locator('textarea').fill('Keep my note');
        }
        await heading.click();
        assert.ok((await notes.textContent()).includes('Keep my note'));
        assert.ok((await notes.textContent()).includes('Travel'));
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => JSON.parse(document.body.dataset.saved).note === 'Keep my note');
        assert.deepEqual((await page.evaluate(() => JSON.parse(document.body.dataset.saved))).labelIds, ['label']);
        if (language === 'hu' && !dark && width === 320) {
            await page.setViewportSize({ width: 320, height: 480 });
            const editor = page.getByRole('dialog');
            assert.equal(await editor.locator('footer [role="status"]').isVisible(), true, 'Manual entry keeps the total in the mobile action footer.');
            assert.equal(await editor.locator('header + div').getByText(transactionCopy.total, { exact: true }).isVisible(), true,
                'The item total remains available in the form.');
            const saveBox = await editor.locator('footer button[type="submit"]').boundingBox();
            assert.ok(saveBox.y + saveBox.height <= 480, 'Create action remains visible on a short screen.');
            await page.setViewportSize({ width, height: 900 });
        }
        await page.screenshot({ path: path.join(artifacts, 'editor-compact-' + language + '-' + dark + '-' + width + '.png'), fullPage: true });
        await recurrence.locator('span.font-semibold').first().click();
        // Recurrence and reimbursement are independent; select by label, never display order.
        await page.getByRole('checkbox', { name: recurringCopy.makeRecurring, exact: true }).check();
        await allowanceButton.waitFor({ state: 'hidden' });
        await reimbursement.locator('span.font-semibold').first().click();
        assert.equal(await page.getByRole('checkbox', { name: reimbursementCopy.enable, exact: true }).isChecked(), false, 'Choosing recurrence must not enable reimbursement tracking.');
        assert.equal(await checkbox.count(), 0, 'Recurring templates must not offer posted-item wallet charges.');
        assert.equal(await allowanceButton.count(), 0);
        if (language === 'en' && !dark && width === 320) {
            await page.getByRole('checkbox', { name: reimbursementCopy.enable, exact: true }).check();
            await recurrence.locator('span.font-semibold').first().click();
            await reimbursement.locator('span.font-semibold').first().click();
            await page.locator('button[type="submit"][form="transaction-editor"]').click();
            assert.equal(await recurrence.getAttribute('aria-expanded'), 'true', 'Invalid collapsed schedule reopens.');
            assert.equal(await reimbursement.getAttribute('aria-expanded'), 'true', 'Invalid collapsed reimbursement reopens.');
            assert.equal(await page.getByRole('textbox', { name: recurringCopy.name, exact: true }).evaluate(input => input === document.activeElement), true, 'Validation focuses the first invalid field.');
            await page.getByLabel(recurringCopy.name, { exact: true }).fill('Monthly purchase');
            await page.getByRole('textbox', { name: reimbursementCopy.provider, exact: true }).fill('Employer');
            await page.getByLabel(reimbursementCopy.estimate + ' · EUR', { exact: true }).fill('5');
            await recurrence.locator('span.font-semibold').first().click();
            await reimbursement.locator('span.font-semibold').first().click();
            await page.locator('button[type="submit"][form="transaction-editor"]').click();
            await page.waitForFunction(() => !!document.body.dataset.savedRecurring);
            const schedule = await page.evaluate(() => JSON.parse(document.body.dataset.savedRecurring));
            assert.equal(schedule.name, 'Monthly purchase');
            assert.equal(schedule.reimbursement.provider, 'Employer');
            assert.equal(schedule.reimbursement.value, '5');
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        await page.screenshot({ path: path.join(artifacts, 'editor-' + language + '-' + dark + '-' + width + '.png'), fullPage: true });
        editing = true;
        await page.addInitScript(() => {
            window.editorFixture = { id: 'receipt', accountId: 'shared', accountName: 'Shared', currency: 'EUR',
                kind: 'Expense', visibility: 'Household', amount: '12.50', description: 'Receipt', merchant: 'Shop',
                note: null, occurredOn: '2026-10-20', status: 'Posted', createdAt: '2026-10-20T12:00:00Z',
                updatedAt: '2026-10-20T12:00:00Z', canModify: true, labels: [], activityId: null,
                activityName: null, activityAssignmentVersion: '00000000-0000-0000-0000-000000000000',
                items: [{ id: 'stable-item', position: 0, description: 'Existing item', categoryId: 'category',
                    categoryName: 'Other', categoryIcon: 'receipt', amount: '12.50' }] };
        });
        await page.reload();
        if (language === 'hu' && !dark && width === 320) {
            await page.setViewportSize({ width: 320, height: 480 });
            const editor = page.getByRole('dialog', { name: transactionCopy.edit, exact: true });
            const footer = editor.locator('footer');
            assert.equal(await footer.locator('[role="status"]').isVisible(), false, 'The duplicate total must not take mobile footer space.');
            assert.ok((await editor.locator('header + div').boundingBox()).height >= 180, 'The form remains usable on a short mobile screen.');
            const saveBox = await footer.locator('button[type="submit"]').boundingBox();
            assert.ok(saveBox.y + saveBox.height <= 480, `Save remains visible (bottom ${saveBox.y + saveBox.height}).`);
            await page.setViewportSize({ width, height: 900 });
        }
        if (width === 1440) {
            assert.equal(await page.locator('footer [role="status"]').isVisible(), true, 'Desktop keeps its footer total.');
        }
        const existingAllowanceButton = page.getByRole('button', { name: copy.itemCharge + ' · Existing item', exact: true });
        await existingAllowanceButton.click();
        await page.waitForFunction(() => [...document.querySelectorAll('input[inputmode="decimal"]')].some(i => i.value === '0.2'));
        assert.equal(await checkbox.isChecked(), true, 'Only the current member ledger supplies the existing allocation.');
        await page.keyboard.press('Escape');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => !!document.body.dataset.saved);
        const retained = await page.evaluate(() => JSON.parse(document.body.dataset.saved));
        assert.equal(retained.items[0].existingItemId, 'stable-item');
        assert.equal(retained.items[0].personalMoneyAmount, null, 'Untouched allocations must remain server-owned.');
        await existingAllowanceButton.click();
        await checkbox.uncheck();
        await page.keyboard.press('Escape');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => JSON.parse(document.body.dataset.saved).items[0].personalMoneyAmount === '0');
        ineligible = true;
        await page.reload();
        await existingAllowanceButton.click();
        assert.equal(await checkbox.count(), 0, 'Ineligible accounts cannot create new allocations.');
        await page.getByRole('button', { name: copy.removeCharge, exact: true }).click();
        await page.keyboard.press('Escape');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => JSON.parse(document.body.dataset.saved).items[0].personalMoneyAmount === '0');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        ineligible = false;
        await page.reload();
        const allocationTotal = page.getByLabel(copy.totalMyAllocations, { exact: true });
        const money = amount => new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' }).format(amount);
        await allocationTotal.waitFor();
        assert.equal(await allocationTotal.textContent(), money(0.2));
        await page.getByRole('button', { name: '+ ' + transactionCopy.addItem, exact: true }).click();
        await page.locator('input[required][maxlength="160"]').nth(1).fill('Second item');
        await page.locator('input[inputmode="decimal"]').nth(1).fill('0.3');
        await page.getByRole('button', { name: copy.itemCharge + ' · Second item', exact: true }).click();
        await checkbox.check();
        await page.keyboard.press('Escape');
        assert.equal(await allocationTotal.textContent(), money(0.5), 'Total includes existing and newly edited allocations exactly.');
        const labels = page.locator('label[for$="-description"]');
        for (const label of await labels.all()) {
            const box = await label.boundingBox();
            assert.equal(box.width > 1, width < 640, 'Desktop uses shared headings; mobile keeps readable field labels.');
        }
        await allocationTotal.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, 'item-totals-' + language + '-' + dark + '-' + width + '.png'), fullPage: true });
        await page.getByRole('button', { name: transactionCopy.removeItem + ' 2', exact: true }).click();
        assert.equal(await allocationTotal.textContent(), money(0.2), 'Removing an item updates the allocation total.');
        legacy = true;
        await page.reload();
        await allocationTotal.waitFor();
        assert.equal(await allocationTotal.textContent(), money(0.2), 'Whole-receipt charges and reversals are included without assigning them to an item.');
        legacy = false;
        await page.addInitScript(() => {
            window.editorFixture.amount = '11.50';
            Object.assign(window.editorFixture.items[0], { amount: '11.50', refundedAmount: '1', hasRefundHistory: true });
        });
        await page.reload();
        await existingAllowanceButton.click();
        assert.equal(await page.locator('input[inputmode="decimal"]').last().isDisabled(), true,
            'Active item refunds protect the allowance amount from changes.');
        assert.equal(await checkbox.isDisabled(), false, 'The existing allocation can still be unlinked.');
        await checkbox.uncheck();
        await page.keyboard.press('Escape');
        await page.locator('button[type="submit"][form="transaction-editor"]').click();
        await page.waitForFunction(() => JSON.parse(document.body.dataset.saved).items[0].personalMoneyAmount === '0');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        assert.deepEqual(errors, []);
        await page.close();
    }
    console.log("PASS item-level Personal Money on shared/private receipts: EN/DE/HU, desktop/mobile, light/dark");
} finally { await browser?.close(); server.kill(); }

