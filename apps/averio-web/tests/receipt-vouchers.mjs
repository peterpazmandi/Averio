import assert from 'node:assert/strict';

export async function verifyReceiptVouchers(browser, url, copies) {
    for (const language of ['en', 'de', 'hu']) for (const width of [390, 1440]) for (const dark of [false, true]) {
        const copy = copies['receipts' + language.toUpperCase()];
        const withDeposit = language === 'en' && width === 390 && !dark;
        const total = withDeposit ? '3065' : '3015';
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(15000);
        const errors = [], posts = [];
        let posted = false;
        let review = { version: null, data: null, updatedAt: null };
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({ language, dark }) => {
            localStorage.setItem('i18nextLng', language);
            document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('dark', dark));
        }, { language, dark });
        const receipt = () => ({
            id: 'voucher', version: 'v1', status: posted ? 'Posted' : 'Ready', attempts: 1,
            createdAt: '2026-12-11T12:00:00Z', expiresAt: '2026-12-18T12:00:00Z', imageAvailable: false,
            postedTransactionId: posted ? 'voucher-transaction' : null,
            draft: posted ? null : { merchant: 'Synthetic shop', date: '2026-12-06', currency: 'HUF', total, warnings: [],
                lines: [
                    ...['Chocolate peanut bar', 'Caramel biscuit bar', 'Milk tender snack', 'Pasta ham pack'].map((description, index) => ({
                        description, kind: 'Item', amount: ['399', '399', '699', '2756'][index],
                        suggestedCategoryId: index < 3 ? 'food' : 'home',
                    })),
                    ...(withDeposit ? [{ kind: 'Deposit', description: 'Bottle fee', amount: '50' }] : []),
                    { kind: 'Discount', description: 'CC Milk tender snack', amount: '-50' },
                    { kind: 'Discount', description: 'CC Caramel biscuit bar', amount: '-44' },
                    { kind: 'Discount', description: 'CC Chocolate peanut bar', amount: '-44' },
                    { kind: 'Discount', description: 'CC UTALVANY 600 Ft', amount: '-600' },
                    { kind: 'Discount', description: 'CC UTALVANY 500 Ft', amount: '-500' },
                    { kind: 'Payment', description: 'Bank card', amount: total },
                ] },
        });
        await page.route('**/api/v1/**', route => {
            const path = new URL(route.request().url()).pathname;
            const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
            if (path.endsWith('/security/csrf')) return json({ token: 'csrf' });
            if (path.endsWith('/receipt-scans/capabilities')) return json({ enabled: true, monthlyLimit: 10, monthlyUsed: 1, maxUploadBytes: 10485760 });
            if (path.endsWith('/receipt-scans')) return json([receipt()]);
            if (path.endsWith('/receipt-scans/voucher/review')) {
                if (route.request().method() === 'PUT')
                    review = { version: `review-${Date.now()}`, data: route.request().postDataJSON().data, updatedAt: new Date().toISOString() };
                return json(review);
            }
            if (path.endsWith('/receipt-scans/voucher')) return json(receipt());
            if (path.endsWith('/receipt-scans/voucher/transaction')) {
                posts.push(route.request().postDataJSON()); posted = true;
                return json({ id: 'voucher-transaction' });
            }
            if (path.endsWith('/account-owner-options')) return json({ currentMemberId: 'member', members: [] });
            if (path.endsWith('/accounts')) return json([{
                id: 'huf', name: 'HUF bank', currency: 'HUF', scope: 'Household', visibility: 'Household',
                includeInHouseholdReports: true, status: 'Active', owners: [],
            }]);
            if (path.endsWith('/categories')) return json([
                { id: 'other', name: 'Other', systemKey: 'uncategorized', kind: 'Expense', isArchived: false },
                { id: 'food', name: 'Food', kind: 'Expense', isArchived: false },
                { id: 'home', name: 'Home', kind: 'Expense', isArchived: false },
            ]);
            if (path.endsWith('/personal-money/me')) return route.fulfill({ status: 204 });
            return json([]);
        });
        try {
            await page.goto(url);
            await page.getByRole('button', { name: copy.review, exact: true }).click();
            if (width <= 600) await page.getByRole('group', { name: copy.ux.mobileSections })
                .getByRole('button', { name: copy.ux.discountsTab.replace('{{count}}', '5') }).click();
            const target = amount => page.getByLabel(copy.ux.discountTarget
                .replace('{{description}}', 'CC UTALVANY ' + amount + ' Ft').replace('{{amount}}', '-' + amount), { exact: true });
            if (width <= 600 && !await target('600').isVisible())
                await page.locator('summary').filter({ hasText: 'CC UTALVANY 600 Ft' }).click();
            const picker = page.getByRole('dialog', { name: copy.ux.discountPickerTitle, exact: true });
            const chooseWholeReceipt = async trigger => {
                await trigger.click();
                await picker.getByRole('button', { name: copy.ux.wholeReceipt, exact: true }).click();
                await picker.getByRole('button', { name: copy.ux.confirmDiscountTarget, exact: true }).click();
                await picker.waitFor({ state: 'hidden' });
            };
            await target('600').click();
            await picker.getByRole('searchbox', { name: copy.ux.searchItems }).fill('Chocolate');
            assert.equal(await picker.locator('[data-discount-item-index]').count(), 1);
            await picker.getByText(copy.ux.oneOtherDiscount, { exact: true }).waitFor();
            await picker.getByText(copy.ux.discountDetails, { exact: true }).click();
            await picker.getByText('CC Chocolate peanut bar', { exact: true }).waitFor();
            await picker.locator('[data-discount-item-index="0"]').click();
            await picker.getByText(copy.ux.discountExceedsPrice, { exact: true }).waitFor();
            await picker.getByRole('button', { name: copy.ux.noOtherDiscounts, exact: true }).click();
            await picker.getByText(copy.ux.noSearchResults, { exact: true }).waitFor();
            await page.keyboard.press('Escape');
            await picker.waitFor({ state: 'hidden' });
            assert.equal(await target('600').getAttribute('data-selected-discount-target'), '', 'Dismissal does not change the target.');
            await chooseWholeReceipt(target('600'));
            await page.keyboard.press('Escape');
            await page.getByRole('dialog', { name: copy.review, exact: true }).waitFor({ state: 'hidden' });
            await page.getByRole('button', { name: copy.review, exact: true }).click();
            if (width <= 600) {
                await page.getByRole('group', { name: copy.ux.mobileSections })
                    .getByRole('button', { name: copy.ux.discountsTab.replace('{{count}}', '5') }).click();
                const voucher = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'CC UTALVANY 600 Ft' }) }).first();
                if (!await voucher.evaluate(element => element.open)) await voucher.locator('summary').first().click();
            }
            assert.equal(await target('600').getAttribute('data-selected-discount-target'), '__receipt__', 'Unapplied voucher selections survive closing and reopening.');
            await page.getByRole('button', { name: copy.ux.applyCategories.replace('{{count}}', '4'), exact: true }).click();
            if (width <= 600 && !await target('500').isVisible())
                await page.locator('summary').filter({ hasText: 'CC UTALVANY 500 Ft' }).click();
            await chooseWholeReceipt(target('500'));
            const preview = page.getByRole('region', { name: copy.ux.voucherPreview, exact: true });
            await preview.waitFor();
            const money = amount => new Intl.NumberFormat(language, { style: 'currency', currency: 'HUF', minimumFractionDigits: 2 }).format(amount);
            assert.equal(await preview.locator('dl dd').nth(0).textContent(), money(withDeposit ? 4165 : 4115));
            assert.equal(await preview.locator('dl dd').nth(1).textContent(), money(1100));
            assert.equal(await preview.locator('dl dd').nth(2).textContent(), money(Number(total)));
            const choices = page.getByText(copy.ux.eligibleItems.replace('{{count}}', '4'), { exact: true });
            await choices.first().click();
            const eligibility = page.getByRole('group', { name: copy.ux.eligibilityFor
                .replace('{{description}}', 'CC UTALVANY 600 Ft').replace('{{amount}}', '-600'), exact: true });
            if (withDeposit) assert.equal(await eligibility.getByRole('checkbox', { name: 'Bottle fee', exact: true }).isChecked(), false);
            await eligibility.getByRole('checkbox', { name: 'Chocolate peanut bar', exact: true }).uncheck();
            assert.equal(await preview.locator('dl dd').nth(2).textContent(), money(Number(total)), 'Eligibility changes preserve the exact receipt total.');
            await eligibility.getByRole('checkbox', { name: 'Chocolate peanut bar', exact: true }).check();
            await page.getByRole('button', { name: copy.ux.applyDiscounts, exact: true }).click();
            await page.getByRole('button', { name: copy.ux.reassignDiscounts, exact: true }).click();
            const expectedAmounts = ['260', '260', '476', '2019', ...(withDeposit ? ['50'] : [])];
            if (width <= 600) {
                await page.getByRole('group', { name: copy.ux.mobileSections })
                    .getByRole('button', { name: copy.ux.allItemsTab }).click();
                const sheet = page.getByRole('dialog', { name: copy.ux.editItem, exact: true });
                const cards = page.locator('[data-receipt-item]');
                for (const [index, amount] of expectedAmounts.entries()) {
                    await cards.nth(index).getByRole('button', { name: copy.ux.edit, exact: true }).click();
                    assert.equal(await sheet.locator('input[id$="-amount"]').inputValue(), amount);
                    if (withDeposit && index === expectedAmounts.length - 1) {
                        const remember = sheet.getByRole('checkbox', { name: copy.rememberCategory, exact: true });
                        assert.equal(await remember.isVisible(), true);
                        assert.equal(await remember.isDisabled(), true, 'A deposit needs a category before remembering it.');
                        await sheet.getByRole('button', { name: 'Category', exact: true }).click();
                        await page.getByRole('dialog', { name: 'Category', exact: true }).getByRole('button', { name: /^Home/ }).click();
                    }
                    await sheet.getByRole('button', { name: copy.ux.done, exact: true }).click();
                }
            } else {
                await page.getByRole('button', { name: copy.ux.editAll, exact: true }).click();
                assert.deepEqual(await page.locator('input[id$="-amount"]').evaluateAll(inputs => inputs.map(input => input.value)),
                    expectedAmounts, 'Net item prices include vouchers exactly once.');
                if (withDeposit) {
                    await page.locator('[data-receipt-item]').nth(4).getByRole('button', { name: 'Category', exact: true }).click();
                    await page.getByRole('dialog', { name: 'Category', exact: true }).getByRole('button', { name: /^Home/ }).click();
                }
            }
            await page.getByTestId('receipt-account-select').click();
            await page.locator('[data-account-id="huf"]').click();
            await page.getByRole('checkbox', { name: copy.reviewConsent }).check();
            await page.getByRole('button', { name: copy.confirm, exact: true }).click();
            await page.getByRole('dialog', { name: copy.review, exact: true }).waitFor({ state: 'hidden' });
            assert.equal(posts.length, 1);
            assert.equal(posts[0].reviewedTotal, total);
            assert.equal(posts[0].transaction.items.length, withDeposit ? 5 : 4, 'Voucher rows never become negative expense items.');
            assert.deepEqual(posts[0].transaction.items.slice(0, 4).map(item => [item.amount, item.categoryId]),
                [['260', 'food'], ['260', 'food'], ['476', 'food'], ['2019', 'home']]);
            assert.deepEqual(errors, []);
        } finally { await page.close(); }
    }
}
