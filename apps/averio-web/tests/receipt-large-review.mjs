import assert from 'node:assert/strict';
import path from 'node:path';

// Exercise receipt-sized lists, not just the single-item happy path.
export async function verifyLargeReceipt(browser, url, artifacts) {
    await verifyLayout(browser, url, artifacts, true);
    await verifyLayout(browser, url, artifacts, true, 1100);
    await verifyLayout(browser, url, artifacts, false);
}

async function verifyLayout(browser, url, artifacts, supermarket, width = 375) {
    const page = await browser.newPage({ viewport: { width, height: 667 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
        localStorage.setItem('i18nextLng', 'en');
        document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'));
    });
    const categories = [{ id: 'other', name: 'Other', kind: 'Expense', systemKey: 'uncategorized', isArchived: false },
        ...Array.from({ length: 180 }, (_, index) => ({
        id: `category-${index}`, name: `Category ${index}`, kind: 'Expense',
        parentId: index >= 20 ? `category-${index % 20}` : null,
        systemKey: null, icon: 'folder', isArchived: false, isPinned: false,
    }))];
    const receipt = { id: 'large', status: 'Ready', version: 'v1', attempts: 1,
        createdAt: '2026-11-01T08:00:00Z', expiresAt: '2026-11-08T08:00:00Z', imageAvailable: false,
        draft: { merchant: 'Weekly groceries', date: '2026-11-01', currency: 'EUR', total: '600', warnings: [],
            lines: Array.from({ length: 60 }, (_, index) => ({ description: `Product ${index + 1}`, amount: '10', kind: 'Item' })) } };
    if (supermarket) {
        receipt.imageAvailable = true;
        receipt.draft = { ...receipt.draft, merchant: 'TESCO', currency: 'HUF', total: '41503',
            lines: [
                ...Array.from({ length: width > 600 ? 100 : 21 }, (_, i) => ({ kind: 'Item', description: 'Groceries ' + i,
                    amount: width > 600 ? (i ? '400' : '4707') : (i ? '2100' : '2307'), suggestedCategoryId: 'category-1', categorySuggestionSource: 'Model' })),
                ...Array.from({ length: 11 }, (_, i) => ({ kind: 'Discount', description: 'Coupon ' + i, amount: i ? '-250' : '-304' })),
            ] };
    }
    const posts = [];
    let review = { version: null, data: null, updatedAt: null };
    await page.route('**/api/v1/**', route => {
        const pathname = new URL(route.request().url()).pathname;
        const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (pathname.endsWith('/receipt-scans/capabilities')) return json({ enabled: true, monthlyLimit: 100, monthlyUsed: 1, maxUploadBytes: 10485760 });
        if (pathname.endsWith('/receipt-scans')) return json([receipt]);
        if (pathname.endsWith('/receipt-scans/large/review')) {
            if (route.request().method() === 'PUT') {
                const request = route.request().postDataJSON();
                assert.equal(request.expectedVersion, review.version, 'Review saves use optimistic versioning.');
                review = { version: `review-${Date.now()}`, data: request.data, updatedAt: new Date().toISOString() };
            }
            return json(review);
        }
        if (pathname.endsWith('/receipt-scans/large')) return json(receipt);
        if (pathname.endsWith('/categories')) return json(categories);
        if (pathname.endsWith('/security/csrf')) return json({ token: 'csrf' });
        if (pathname.endsWith('/billing')) return json({ premium: false });
        if (pathname.endsWith('/accounts')) return json([{ id: 'bank', name: 'Shared bank', currency: receipt.draft.currency, scope: 'Household', visibility: 'Household', status: 'Active', owners: [] }]);
        if (pathname.endsWith('/receipt-scans/large/transaction')) {
            posts.push(route.request().postDataJSON());
            return json({ id: 'expense' });
        }
        if (pathname.endsWith('/account-owner-options')) return json({ currentMemberId: 'member', members: [] });
        if (pathname.endsWith('/personal-money/me')) return route.fulfill({ status: 204 });
        return json([]);
    });
    try {
        await page.goto(url);
        await page.getByRole('button', { name: 'Review receipt', exact: true }).click();
        await page.locator('[data-receipt-item]').first().waitFor();
        const cards = page.locator('[data-receipt-item]');
        assert.equal(await cards.count(), width > 600 ? 100 : supermarket ? 21 : 60);

        const footer = page.getByRole('dialog', { name: 'Review receipt', exact: true }).locator('footer');
        const second = await cards.nth(1).boundingBox();
        if (width <= 600) assert.ok(second.y + second.height <= (await footer.boundingBox()).y, 'Two complete items fit above the sticky footer.');
        if (supermarket) {
            await page.getByText('The pending discounts explain the full difference.', { exact: true }).waitFor();
            assert.equal(await footer.getByText(/Remaining tasks · 3/).count(), 1);
            if (width <= 600) {
                await page.screenshot({ path: path.join(artifacts, 'supermarket.png') });
                await page.getByRole('button', { name: /Apply.*21/ }).click();
                await page.getByRole('button', { name: 'Suggested checks (21)' }).click();
                assert.equal(await cards.count(), 21);
                await page.getByRole('button', { name: 'Needs attention (0)' }).click();
                await page.getByText(/No items need correction/).waitFor();
            }
            const next = footer.locator('[data-review-next]');
            const follow = async selector => {
                await next.click();
                await page.waitForFunction(selector => {
                    const el = document.activeElement;
                    const dialog = el.closest('dialog');
                    if (!dialog || !el.matches(selector)) return false;
                    const rect = el.getBoundingClientRect();
                    return rect.height > 0 && rect.top >= dialog.querySelector('header').getBoundingClientRect().bottom
                        && rect.bottom <= dialog.querySelector('footer').getBoundingClientRect().top;
                }, selector, { timeout: 5000 });
            };
            await follow('[data-testid="receipt-account-select"]');
            await page.keyboard.press('Enter');
            await page.locator('[data-account-id="bank"]').click();
            await footer.getByText('Review saved for your next visit', { exact: true }).waitFor();
            if (width > 600) {
                await follow('[data-selected-discount-target=""]');
                assert.equal(await page.locator('[data-selected-discount-target=""]').count(), 11);
                await page.screenshot({ path: path.join(artifacts, 'hundred-items.png') });
                return;
            }
            for (let i = 0; i < 11; i++) {
                await follow('[data-selected-discount-target=""]');
                await page.keyboard.press('Enter');
                const picker = page.getByRole('dialog', { name: 'Choose discount target' });
                await picker.locator('[data-discount-item-index="' + i + '"]').click();
                await picker.getByRole('button', { name: 'Select target' }).click();
                await picker.waitFor({ state: 'hidden' });
            }
            await follow('[data-apply-discounts]');
            await page.keyboard.press('Enter');
            await follow('[name="receipt-review-confirmation"]');
            assert.equal(posts.length, 0);
            await page.keyboard.press('Space');
            await footer.getByRole('button', { name: 'Confirm and record expense' }).click();
            await footer.waitFor({ state: 'hidden' });
            assert.equal(posts.length, 1);
            assert.equal(posts[0].transaction.items.length, 21);
            assert.equal(posts[0].transaction.items.reduce((sum, item) => sum + Number(item.amount), 0), 41503);
            assert.deepEqual(errors, []);
            return;
        }
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await cards.locator('input[id$="-amount"]').count(), 0, 'Compact items do not mount hidden editors.');
        assert.equal(await page.locator('[data-receipt-checked="true"]').count(), 0, 'Initially collapsed items have not been checked by the reviewer.');
        const sheet = page.getByRole('dialog', { name: 'Edit item', exact: true });
        const firstEdit = cards.nth(0).getByRole('button', { name: 'Edit', exact: true });
        const done = sheet.getByRole('button', { name: 'Done', exact: true });
        const description = sheet.locator('input[id$="-description"]');
        const amount = sheet.locator('input[id$="-amount"]');
        await firstEdit.click();
        await sheet.waitFor();
        await sheet.evaluate(dialog => Promise.all(dialog.getAnimations().map(animation => animation.finished)));
        assert.equal(await sheet.evaluate(dialog => dialog.getBoundingClientRect().bottom), 844, 'The mobile editor opens at the bottom of the viewport.');
        assert.equal(await page.locator('input[id$="-amount"]').count(), 1, 'Only the active item mounts its fields.');
        await sheet.getByText('Printed: Product 1', { exact: true }).waitFor();
        await description.fill('Edited groceries');
        const remember = sheet.getByRole('checkbox', { name: 'Remember this category for our household' });
        assert.equal(await remember.isDisabled(), true, 'A category must be chosen first.');
        await sheet.getByRole('button', { name: 'Category', exact: true }).click();
        const picker = page.getByRole('dialog', { name: 'Category', exact: true });
        await picker.locator('input[type="search"]').fill('Category 179');
        await picker.getByRole('button', { name: /Category 179/ }).click();
        assert.equal(await remember.isEnabled(), true, 'A manual selection can be remembered without an automatic suggestion.');
        await remember.check();
        await done.click();
        assert.equal(await cards.nth(0).getAttribute('data-receipt-checked'), 'true');
        assert.equal(await cards.nth(0).getByText('Checked', { exact: true }).isVisible(), true);
        assert.match(await cards.nth(0).innerText(), /Category 179/);
        assert.equal(await firstEdit.evaluate(button => button === document.activeElement), true, 'Closing the sheet returns focus to the edited row.');
        await page.getByRole('group', { name: 'Receipt review views' }).getByRole('button', { name: 'Needs attention (59)' }).click();
        assert.equal(await cards.count(), 59, 'Checked items leave the attention queue.');
        await page.getByRole('group', { name: 'Receipt review views' }).getByRole('button', { name: 'All items' }).click();
        const search = page.getByRole('searchbox', { name: 'Find an item' });
        await search.fill('Product 42');
        assert.equal(await cards.count(), 1, 'Search filters the long receipt without changing source row numbers.');
        assert.match(await cards.first().innerText(), /42\.\s*Product 42/);
        await cards.first().getByRole('button', { name: 'Edit', exact: true }).click();
        await description.fill('Temporarily renamed');
        assert.equal(await sheet.isVisible(), true, 'Editing a search result keeps its sheet mounted when its name changes.');
        await description.fill('Product 42');
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        await search.fill('');
        await cards.nth(1).getByRole('button', { name: 'Edit', exact: true }).click();
        assert.equal(await description.inputValue(), 'Product 2');
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        await firstEdit.click();
        assert.equal(await cards.nth(0).getAttribute('data-receipt-checked'), 'false');
        assert.equal(await description.inputValue(), 'Edited groceries');
        assert.equal(await remember.isChecked(), true);
        const bounds = await cards.evaluateAll(nodes => nodes.slice(0, 3).map(node => {
            const box = node.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, border: getComputedStyle(node).borderLeftWidth };
        }));
        assert.ok(bounds[1].top - bounds[0].bottom >= 12 && bounds[2].top - bounds[1].bottom >= 12, 'Adjacent items have clear space between their enclosing cards.');
        assert.ok(bounds.every(box => parseFloat(box.border) >= 3));
        // Measure input-to-next-paint with a larger list. Report timings rather
        // than enforce a hardware-dependent benchmark threshold in CI.
        const durations = await amount.evaluate(async input => {
            const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            const times = [];
            for (const value of ['1', '12', '12.', '12.5', '12.50']) {
                const start = performance.now();
                setValue.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                times.push(performance.now() - start);
            }
            return times;
        });
        assert.equal(await amount.inputValue(), '12.50');
        await amount.fill('0');
        await page.waitForFunction(() => document.querySelector('input[id$="-amount"]')?.getAttribute('aria-invalid') === 'true');
        assert.equal(await done.isDisabled(), true, 'An invalid item cannot be marked checked.');
        await amount.fill('12.50');
        await page.getByRole('dialog', { name: 'Review receipt', exact: true }).locator('footer').getByText(/602\.50/).waitFor();
        assert.match(await page.getByRole('dialog', { name: 'Review receipt', exact: true }).locator('footer').innerText(), /602\.50/, 'Typing updates React state and the exact total, not only the input DOM value.');
        console.log('Large receipt input-to-paint (60 items / 180 categories), ms:', durations.map(Math.round));
        await page.screenshot({ path: path.join(artifacts, 'large-receipt-item-sheet.png') });
        await done.click();
        await cards.nth(0).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, 'large-receipt-item-cards.png') });
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: 'Review receipt', exact: true }).waitFor({ state: 'hidden' });
        assert.equal(review.data.items[0].description, 'Edited groceries', 'Close flushes the review to the server.');
        await page.getByRole('button', { name: 'Review receipt', exact: true }).click();
        await cards.first().waitFor();
        assert.match(await cards.first().innerText(), /Edited groceries/, 'Reopening shows the saved item name.');
        assert.equal(await page.locator('[data-receipt-item]').count(), 60, 'Reopening restores the saved long review.');
        assert.deepEqual(errors, []);
    } finally { await page.close(); }
}
