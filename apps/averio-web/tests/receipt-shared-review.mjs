import assert from 'node:assert/strict';

// Two isolated browser contexts use the same mocked receipt row. The persistence
// suite separately exercises the real authorization and PostgreSQL shared state.
export async function verifySharedReceiptReview(browser, url, copy) {
    const owner = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const member = await browser.newPage({ viewport: { width: 375, height: 667 } });
    const errors = [];
    let shared = false;
    let scanVersion = 'private-scan';
    let revision = 0;
    let lease = null;
    let requestedBy = null;
    let reservedFor = null;
    let failOwnerPresence = false;
    let state = { version: null, data: null, updatedAt: null };
    const scan = isOwner => ({
        id: 'shared-review', status: 'Ready', version: scanVersion, attempts: 1,
        createdAt: '2026-12-22T08:00:00Z', expiresAt: '2026-12-29T08:00:00Z',
        imageAvailable: false, sharedForReview: shared, canManage: isOwner,
        draft: { merchant: 'Synthetic shop', date: '2026-12-22', currency: 'EUR', total: '9', warnings: [],
            lines: [
                { kind: 'Item', description: 'Bread', amount: '8', suggestedCategoryId: 'food' },
                { kind: 'Item', description: 'Milk', amount: '2', suggestedCategoryId: 'food' },
                { kind: 'Discount', description: 'Coupon', amount: '-1' },
            ],
        },
    });
    for (const [page, isOwner] of [[owner, true], [member, false]]) {
        page.setDefaultTimeout(15000);
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
        await page.route('**/api/v1/**', route => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
            const fail = status => route.fulfill({ status, contentType: 'application/problem+json', body: JSON.stringify({ title: 'Review unavailable', status }) });
            if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 });
            if (path.endsWith('/security/csrf')) return json({ token: 'csrf' });
            if (path.endsWith('/receipt-scans/capabilities')) return json({ enabled: true, monthlyLimit: 10, monthlyUsed: 1, maxUploadBytes: 10485760 });
            if (path.endsWith('/receipt-scans/review-count')) return json(isOwner || shared ? 1 : 0);
            if (path.endsWith('/receipt-scans')) return json(isOwner || shared ? [scan(isOwner)] : []);
            if (path.endsWith('/receipt-scans/shared-review/review-presence')) {
                if (!shared) return fail(404);
                const token = request.headers()['x-receipt-editor'];
                if (isOwner && token && request.method() === 'GET' && failOwnerPresence) { failOwnerPresence = false; return fail(503); }
                const caller = isOwner ? 'owner' : 'member';
                if (request.method() === 'PUT') {
                    const { action } = request.postDataJSON();
                    if (action === 'acquire' && !lease && (!reservedFor || reservedFor === caller)) { lease = { caller, token }; reservedFor = null; }
                    if (action === 'release' && lease?.caller === caller && lease?.token === token) {
                        lease = null; requestedBy = null;
                    }
                    if (action === 'request' && lease && lease.token !== token && !requestedBy) requestedBy = caller;
                    if (action === 'handover' && lease?.caller === caller && lease?.token === token && requestedBy) {
                        reservedFor = requestedBy; requestedBy = null; lease = null;
                    }
                }
                return json({ reviewerMemberId: lease?.caller ?? null, expiresAt: lease ? new Date(Date.now() + 90_000).toISOString() : null,
                    requestedByMemberId: requestedBy, reservedForMemberId: reservedFor,
                    review: new URL(request.url()).searchParams.get('includeReview') === 'true' ? state : null,
                    canEdit: !!lease && lease.caller === caller && lease.token === token });
            }
            if (path.endsWith('/receipt-scans/shared-review/review')) {
                if (!isOwner && !shared) return fail(404);
                if (request.method() === 'PUT') {
                    const body = request.postDataJSON();
                    if (body.scanVersion !== scanVersion || body.expectedVersion !== state.version) return fail(409);
                    if (shared && (!lease || lease.caller !== (isOwner ? 'owner' : 'member')
                        || lease.token !== request.headers()['x-receipt-editor'])) return fail(409);
                    state = { version: 'review-' + ++revision, data: body.data, updatedAt: new Date().toISOString() };
                }
                return json(state);
            }
            if (path.endsWith('/receipt-scans/shared-review/sharing')) {
                if (!isOwner || request.postDataJSON().expectedVersion !== scanVersion) return fail(409);
                assert.equal(request.postDataJSON().shared, true);
                assert.equal(state.data.accountId, 'bank', 'Save the selected account before sharing.');
                assert.equal(state.data.reviewedTotal, '9.00');
                assert.equal(state.data.items[0].amount, '7');
                assert.equal(state.data.discountTargets[0], state.data.items[0].key);
                assert.ok(state.data.checkedItems[state.data.items[0].key]);
                shared = true; scanVersion = 'shared-scan';
                state = { ...state, version: 'review-' + ++revision };
                return json(scan(isOwner));
            }
            if (path.endsWith('/receipt-scans/shared-review')) return isOwner || shared ? json(scan(isOwner)) : fail(404);
            if (path.endsWith('/billing')) return json({ premium: false });
            if (path.endsWith('/account-owner-options')) return json({ currentMemberId: isOwner ? 'owner' : 'member', members: [{ householdMemberId: 'owner', displayName: 'Member A' }, { householdMemberId: 'member', displayName: 'Member B' }] });
            if (path.endsWith('/accounts')) return json([{ id: 'bank', name: 'Shared bank', currency: 'EUR',
                scope: 'Household', visibility: 'Household', includeInHouseholdReports: true, status: 'Active', owners: [] }]);
            if (path.endsWith('/categories')) return json([
                { id: 'other', name: 'Other', systemKey: 'uncategorized', kind: 'Expense', isArchived: false },
                { id: 'food', name: 'Food', kind: 'Expense', isArchived: false },
            ]);
            if (path.endsWith('/personal-money/me')) return route.fulfill({ status: 204 });
            return json([]);
        });
    }
    const review = page => page.getByRole('dialog', { name: copy.review, exact: true });
    const open = page => page.getByRole('button', { name: copy.review, exact: true }).click();
    try {
        await Promise.all([owner.goto(url), member.goto(url)]);
        await owner.getByText(copy.reviewPrivate, { exact: true }).waitFor();
        await member.getByRole('heading', { name: copy.overview.clear, exact: true }).waitFor();
        assert.equal(await member.getByRole('button', { name: copy.review, exact: true }).count(), 0, 'Unshared review stays private.');

        await open(owner);
        await owner.getByTestId('receipt-account-select').click();
        await owner.locator('[data-account-id="bank"]').click();
        await owner.getByRole('button', { name: copy.ux.applyCategories.replace('{{count}}', '2'), exact: true }).click();
        await owner.getByLabel(copy.ux.discountTarget.replace('{{description}}', 'Coupon').replace('{{amount}}', '-1'), { exact: true }).click();
        const picker = owner.getByRole('dialog', { name: copy.ux.discountPickerTitle, exact: true });
        await picker.locator('[data-discount-item-index="0"]').click();
        await picker.getByRole('button', { name: copy.ux.confirmDiscountTarget, exact: true }).click();
        await owner.getByRole('button', { name: copy.ux.applyDiscounts, exact: true }).click();
        const firstItem = owner.locator('[data-receipt-item]').first();
        const edit = firstItem.getByRole('button', { name: copy.ux.edit, exact: true });
        if (await edit.isVisible()) await edit.click();
        await firstItem.getByRole('button', { name: copy.ux.done, exact: true }).click();
        await owner.getByText(copy.ux.correctTotal, { exact: true }).click();
        await owner.getByLabel(copy.reviewedTotal, { exact: true }).fill('9.00');
        // Click immediately, without waiting for the debounce timer.
        await owner.getByRole('button', { name: copy.saveAndShareReview, exact: true }).click();
        const share = owner.getByRole('dialog', { name: copy.shareReview, exact: true });
        await share.getByRole('button', { name: copy.shareReview, exact: true }).click();
        await share.waitFor({ state: 'hidden' });
        await owner.getByRole('listitem').filter({ hasText: copy.reviewShared }).waitFor();
        const itemKey = state.data.items[0].key;

        // Both members open the same shared receipt; only the first receives
        // the edit lease. The second follows saved progress in read-only mode.
        await open(owner);
        await review(owner).getByText(copy.reviewLease.editing, { exact: true }).waitFor();
        await member.reload();
        await open(member);
        await review(member).getByText(copy.reviewLease.readOnly, { exact: true }).waitFor();
        await review(member).getByText(copy.reviewLease.watching.replace('{{name}}', 'Member A'), { exact: true }).waitFor();
        assert.equal(await member.locator('#transaction-editor').count(), 0, 'Watcher cannot edit or post');
        await owner.getByText(copy.ux.correctTotal, { exact: true }).click();
        await owner.getByLabel(copy.reviewedTotal, { exact: true }).fill('9.10');
        failOwnerPresence = true;
        await review(owner).getByText(copy.reviewLease.reconnecting, { exact: true }).waitFor({ timeout: 25_000 });
        await review(owner).getByText(copy.reviewLease.reconnecting, { exact: true }).waitFor({ state: 'hidden', timeout: 20_000 });
        assert.equal(await owner.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '9.10', 'Temporary failure preserves review input');
        await review(member).getByText(new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(9.1), { exact: true }).waitFor();
        await member.getByRole('button', { name: copy.reviewLease.request, exact: true }).click();
        await owner.getByText(copy.reviewLease.requestReceived.replace('{{name}}', 'Member B'), { exact: true }).waitFor();
        await owner.getByRole('button', { name: copy.reviewLease.handover, exact: true }).click();
        await review(owner).waitFor({ state: 'hidden' });
        await member.getByText(copy.reviewLease.reservedForYou, { exact: true }).waitFor();
        await member.getByRole('button', { name: copy.reviewLease.start, exact: true }).click();
        await review(member).getByText(copy.reviewLease.editing, { exact: true }).waitFor();
        await member.getByTestId('receipt-account-select').getByText('Shared bank · EUR', { exact: true }).waitFor();
        await member.getByRole('group', { name: copy.ux.mobileSections })
            .getByRole('button', { name: copy.ux.allItemsTab, exact: true }).click();
        const resumedItem = member.locator('[data-receipt-item="' + itemKey + '"]');
        assert.equal(await resumedItem.getAttribute('data-receipt-checked'), 'true');
        await member.getByText(copy.ux.correctTotal, { exact: true }).click();
        assert.equal(await member.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '9.10');
        await member.getByLabel(copy.reviewedTotal, { exact: true }).fill('8.90');
        await member.keyboard.press('Escape');
        await review(member).waitFor({ state: 'hidden' });

        await open(owner);
        await review(owner).getByText(copy.reviewLease.editing, { exact: true }).waitFor();
        assert.equal(await owner.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '8.90');
        assert.equal(state.data.discountTargets[0], itemKey);
        assert.deepEqual(errors, []);
        console.log('PASS saved review handoff between isolated household member browsers');
    } finally { await Promise.all([owner.close(), member.close()]); }
}
