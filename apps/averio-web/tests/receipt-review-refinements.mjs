import assert from 'node:assert/strict';

export async function verifyReviewRefinements(browser, url, copy) {
    for (const width of [375, 1100]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(15000);
        const errors = [];
        let rejectSaves = false;
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
        const states = {};
        const scans = ['price', 'free'].map((id, i) => {
            const discount = i === 0 ? '-10' : '-100';
            states[id] = { version: 'r0', updatedAt: new Date().toISOString(), data: {
                schemaVersion: 1, accountId: 'bank', merchant: 'Shop', note: '', activityId: '', occurredOn: '2026-12-26',
                receiptCurrency: 'HUF', reviewedTotal: i === 0 ? '140' : '50', visibility: 'Household',
                selectedLabelIds: [], checkedItems: {}, discountTargets: { 0: 'first' }, discountEligibleItems: {},
                items: [{ key: 'first', receiptLineIndex: 0, canRememberCategory: true, rememberCategory: true,
                    description: 'Bread loaf', originalDescription: 'Bread loaf', categoryId: 'food',
                    originalAmount: '100', amount: i === 0 ? '90' : '0', discountAmount: discount,
                    productDiscountAmount: discount, receiptDiscountAmount: '', receiptDiscountIndices: [0], receiptLevelDiscountIndices: [], personalAmount: null },
                { key: 'second', description: 'Milk', categoryId: 'food', amount: '50', personalAmount: null }],
            } };
            return { id, version: 'v1', status: 'Ready', attempts: 1, createdAt: i === 0 ? '2026-12-26T09:00:00Z' : '2026-12-26T08:00:00Z',
                expiresAt: '2027-01-02T08:00:00Z', canManage: true, imageAvailable: false,
                draft: { merchant: 'Shop', date: '2026-12-26', currency: 'HUF', total: states[id].data.reviewedTotal, warnings: [],
                    lines: [{ kind: 'Item', description: 'Bread loaf', amount: '100', priceCheck: 'quantityMismatch', suggestedAmount: '150' }, { kind: 'Item', description: 'Milk', amount: '50' },
                        { kind: 'Discount', description: 'Bread loaf discount', amount: discount }] } };
        });
        await page.route('**/api/v1/**', route => {
            const req = route.request(), path = new URL(req.url()).pathname;
            const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
            if (path.endsWith('/security/csrf')) return json({ token: 'csrf' });
            if (path.endsWith('/receipt-scans/capabilities')) return json({ enabled: true, monthlyLimit: 10, monthlyUsed: 2, maxUploadBytes: 10485760 });
            if (path.endsWith('/receipt-scans/review-count')) return json(2);
            if (path.endsWith('/receipt-scans')) return json(scans);
            const id = path.includes('/price') ? 'price' : 'free';
            if (path.endsWith('/review')) {
                if (req.method() === 'PUT' && rejectSaves) return route.fulfill({ status: 409, contentType: 'application/problem+json', body: JSON.stringify({ status: 409, title: 'Review changed' }) });
                if (req.method() === 'PUT') states[id] = { version: 'r' + Date.now(), updatedAt: new Date().toISOString(), data: req.postDataJSON().data };
                return json(states[id]);
            }
            if (path.includes('/receipt-scans/')) return json(scans.find(scan => scan.id === id));
            if (path.endsWith('/billing')) return json({ premium: false });
            if (path.endsWith('/account-owner-options')) return json({ currentMemberId: 'member', members: [] });
            if (path.endsWith('/accounts')) return json([{ id: 'bank', name: 'Shared bank', currency: 'HUF', scope: 'Household', visibility: 'Household', status: 'Active', owners: [] }]);
            if (path.endsWith('/categories')) return json([{ id: 'food', name: 'Food', kind: 'Expense', isArchived: false }]);
            if (path.endsWith('/personal-money/me')) return route.fulfill({ status: 204 });
            return json([]);
        });
        try {
            await page.goto(url);
            await page.getByRole('button', { name: copy.review, exact: true }).first().click();
            const dialog = page.getByRole('dialog', { name: copy.review, exact: true });
            await dialog.locator('[data-review-next]').filter({ hasText: copy.guide.consent }).waitFor();
            await dialog.getByRole('button', { name: new RegExp(copy.guide.checklist) }).click();
            const checklist = page.getByRole('dialog', { name: copy.guide.checklist, exact: true });
            await checklist.getByText(copy.reviewLease.optionalInspection.replace('{{checked}}', '0').replace('{{total}}', '2')).waitFor();
            await page.keyboard.press('Escape');
            const card = page.locator('[data-receipt-item]').first();
            await card.getByRole('button', { name: copy.ux.edit, exact: true }).click();
            const editor = width <= 600 ? page.getByRole('dialog', { name: copy.ux.editItem, exact: true }) : card;
            await editor.getByText(copy.quantityMismatch, { exact: true }).waitFor();
            assert.equal(await editor.getByRole('button', { name: /use calculated price/i }).count(), 0);
            await editor.locator('input[id$="-amount"]').fill('190');
            await page.keyboard.press('Tab');
            await editor.getByRole('button', { name: copy.ux.done, exact: true }).click();
            await dialog.locator('[data-review-next]').filter({ hasText: copy.guide.prices }).click();
            await dialog.locator('[data-total-gap]:focus').waitFor();
            await dialog.getByText(copy.ux.correctTotal, { exact: true }).click();
            await dialog.getByLabel(copy.reviewedTotal, { exact: true }).fill('240');
            if (width <= 600) await page.getByRole('group', { name: copy.ux.mobileSections }).getByRole('button', { name: copy.ux.discountsTab.replace('{{count}}', '1') }).click();
            await dialog.getByRole('button', { name: copy.ux.reassignDiscounts, exact: true }).click();
            await page.keyboard.press('Escape');
            await dialog.waitFor({ state: 'hidden' });
            assert.equal(states.price.data.items[0].originalAmount, '100');
            assert.equal(states.price.data.items[0].reviewedGrossAmount, '200');
            assert.equal(states.price.data.items[0].amount, '190');
            await page.getByRole('button', { name: copy.review, exact: true }).first().click();
            await dialog.getByText(copy.ux.correctTotal, { exact: true }).click();
            rejectSaves = true;
            await dialog.getByLabel(copy.reviewedTotal, { exact: true }).fill('241');
            await dialog.getByRole('button', { name: copy.reviewLease.recover, exact: true }).click();
            const recovery = page.getByRole('dialog', { name: copy.reviewLease.recover, exact: true });
            const row = recovery.getByRole('row').filter({ hasText: copy.recovery.fields.reviewedTotal });
            await row.getByRole('cell', { name: '240', exact: true }).waitFor();
            await row.getByRole('cell', { name: '241', exact: true }).waitFor();
            assert.equal(await recovery.getByRole('textbox').count(), 0, 'Technical JSON stays collapsed.');
            await recovery.locator('summary').filter({ hasText: copy.recovery.advanced }).click();
            await recovery.getByRole('textbox', { name: copy.recovery.advanced, exact: true }).waitFor();
            await recovery.getByRole('button', { name: copy.autoSave.reopen, exact: true }).click();
            await dialog.waitFor({ state: 'hidden' });
            rejectSaves = false;
            await page.getByRole('button', { name: copy.review, exact: true }).nth(1).click();
            await page.locator('[data-receipt-item]').first().getByRole('button', { name: copy.ux.edit, exact: true }).click();
            const freeEditor = width <= 600 ? page.getByRole('dialog', { name: copy.ux.editItem, exact: true }) : page.locator('[data-receipt-item]').first();
            assert.equal(await freeEditor.getByRole('checkbox', { name: copy.rememberCategory, exact: true }).isDisabled(), true);
            assert.equal(await freeEditor.getByRole('checkbox', { name: copy.rememberCategory, exact: true }).isChecked(), false);
            await freeEditor.locator('p[role="status"]').filter({ hasText: copy.rememberCategoryZeroNet }).waitFor();
            assert.deepEqual(errors, []);
        } finally { await page.close(); }
    }
}
