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
    let leaseUntil = 0;
    let releaseCount = 0;
    let denyOwnerSave = false;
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
        await page.addInitScript(() => {
            localStorage.setItem('i18nextLng', 'en');
            const originalFetch = window.fetch;
            window.fetch = (input, init) => {
                if (String(input).includes('/review-presence') && init?.keepalive)
                    window.__receiptReleaseKeepalive = true;
                return originalFetch(input, init);
            };
        });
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
                if (lease && leaseUntil <= Date.now()) { lease = null; requestedBy = null; }
                if (request.method() === 'PUT') {
                    const { action } = request.postDataJSON();
                    if (action === 'acquire' && !lease && (!reservedFor || reservedFor === caller)) {
                        lease = { caller, token }; leaseUntil = Date.now() + 90_000; reservedFor = null;
                    }
                    if (action === 'renew' && lease?.caller === caller && lease?.token === token) leaseUntil = Date.now() + 90_000;
                    if (action === 'release' && lease?.caller === caller && lease?.token === token) {
                        lease = null; requestedBy = null; releaseCount++;
                    }
                    if (action === 'request' && lease && lease.token !== token && !requestedBy) requestedBy = caller;
                    if (action === 'handover' && lease?.caller === caller && lease?.token === token && requestedBy) {
                        reservedFor = requestedBy; requestedBy = null; lease = null;
                    }
                }
                return json({ reviewerMemberId: lease?.caller ?? null, expiresAt: lease ? new Date(leaseUntil).toISOString() : reservedFor ? new Date(Date.now() + 30_000).toISOString() : null,
                    requestedByMemberId: requestedBy, reservedForMemberId: reservedFor,
                    review: new URL(request.url()).searchParams.get('includeReview') === 'true' ? state : null,
                    canEdit: !!lease && lease.caller === caller && lease.token === token });
            }
            if (path.endsWith('/receipt-scans/shared-review/review')) {
                if (!isOwner && !shared) return fail(404);
                if (request.method() === 'PUT') {
                    if (isOwner && denyOwnerSave) return fail(503);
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
        const progressLabel = copy.reviewLease.overallProgress.replace('{{checked}}', '4').replace('{{total}}', '4');
        const overviewProgress = owner.getByRole('progressbar', { name: progressLabel, exact: true });
        await overviewProgress.waitFor();
        assert.equal(await overviewProgress.getAttribute('value'), '4');
        assert.equal(await overviewProgress.getAttribute('max'), '4');
        assert.match(await overviewProgress.getAttribute('class'), /bg-primary-500/);
        assert.equal(await overviewProgress.evaluate(el => getComputedStyle(el).appearance), 'none');

        // Both members open the same shared receipt; only the first receives
        // the edit lease. The second follows saved progress in read-only mode.
        await open(owner);
        await review(owner).getByText(copy.reviewLease.editing, { exact: true }).waitFor();
        await member.reload();
        await open(member);
        await review(member).getByText(copy.reviewLease.readOnly, { exact: true }).waitFor();
        const watcherProgress = review(member).getByRole('progressbar', { name: progressLabel, exact: true });
        await watcherProgress.waitFor();
        assert.equal(await watcherProgress.getAttribute('value'), '4');
        assert.match(await watcherProgress.getAttribute('class'), /bg-primary-500/);
        assert.equal(await review(member).getByRole('progressbar', { name: copy.reviewLease.leaseCountdown, exact: true }).count(), 0,
            'A healthy reviewer does not show a technical countdown.');
        await review(member).getByText(copy.reviewLease.watching.replace('{{name}}', 'Member A'), { exact: true }).waitFor();
        assert.equal(await member.locator('#transaction-editor').count(), 0, 'Watcher cannot edit or post');
        await owner.getByText(copy.ux.correctTotal, { exact: true }).click();
        await owner.getByLabel(copy.reviewedTotal, { exact: true }).fill('9.10');
        failOwnerPresence = true;
        await review(owner).getByText(copy.reviewLease.reconnecting, { exact: true }).waitFor({ timeout: 25_000 });
        await review(owner).getByText(copy.reviewLease.reconnecting, { exact: true }).waitFor({ state: 'hidden', timeout: 20_000 });
        assert.equal(await owner.getByLabel(copy.reviewedTotal, { exact: true }).inputValue(), '9.10', 'Temporary failure preserves review input');
        await review(member).getByText(new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(9.1), { exact: true }).waitFor();
        await review(member).getByText(copy.reviewLease.checksPending, { exact: true }).waitFor();
        await review(member).getByText(copy.reviewLease.totalDifference.replace('{{amount}}',
            new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(0.1)), { exact: true }).waitFor();
        // This fixture mocks HTTP, not SignalR. The editor normally polls
        // every 15 seconds; the old 15-second locator timeout raced the next
        // poll (and a heartbeat/cache update can defer that poll).
        // Verify the mutation and the editor's authoritative refresh separately
        // instead of assuming the request has reached both browser contexts.
        const isPresence = response => new URL(response.url()).pathname.endsWith('/receipt-scans/shared-review/review-presence');
        const [requestResponse, observedResponse] = await Promise.all([
            member.waitForResponse(response => isPresence(response)
                && response.request().method() === 'PUT' && response.request().postDataJSON()?.action === 'request'),
            owner.waitForResponse(async response => {
                if (!isPresence(response) || !response.ok() || !response.request().headers()['x-receipt-editor']) return false;
                const presence = await response.json();
                return presence.requestedByMemberId === 'member' && presence.canEdit === true;
            }, { timeout: 35_000 }),
            member.getByRole('button', { name: copy.reviewLease.request, exact: true }).click(),
        ]);
        assert.equal(requestResponse.status(), 200, 'Takeover request must succeed');
        assert.equal((await requestResponse.json()).requestedByMemberId, 'member');
        assert.equal((await observedResponse.json()).requestedByMemberId, 'member', 'Active editor receives the persisted request');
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

        // A dirty pagehide must not release ahead of an outstanding write.
        // Its recovery copy stays scoped to the current tab.
        // Reopening the editor collapses the total-correction disclosure.
        // Open it before interacting with its input, just like a real user.
        await review(owner).locator('summary').filter({ hasText: copy.ux.correctTotal }).click();
        denyOwnerSave = true;
        await owner.getByLabel(copy.reviewedTotal, { exact: true }).fill('8.80');
        await review(owner).getByText(copy.autoSave.failed, { exact: true }).waitFor();
        await owner.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))
            .some(key => {
                if (!key?.startsWith('averio:shared-receipt-emergency:v1:')) return false;
                const copy = JSON.parse(sessionStorage.getItem(key));
                return JSON.parse(copy.payload).reviewedTotal === '8.80';
            }));
        assert.equal(state.data.reviewedTotal, '8.90', 'Failed save leaves the server revision unchanged');
        const beforeDirtyRelease = releaseCount;
        await owner.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
        assert.equal(releaseCount, beforeDirtyRelease, 'Dirty review must retain lease rather than race a save');
        assert.equal(await owner.evaluate(() => !!window.__receiptReleaseKeepalive), false);
        denyOwnerSave = false;
        await review(owner).getByText(copy.autoSave.saved, { exact: true }).waitFor({ timeout: 20_000 });
        await owner.waitForFunction(() => !Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))
            .some(key => key?.startsWith('averio:shared-receipt-emergency:v1:')));
        assert.equal(state.data.reviewedTotal, '8.80');

        // Explicit auto-continuation waits for an authoritative free response.
        await open(member);
        assert.equal(await review(member).locator('[data-receipt-lease-countdown]').count(), 0);
        await member.getByLabel(copy.reviewLease.autoContinue, { exact: true }).check();
        const beforeRelease = releaseCount;
        await owner.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        assert.equal(releaseCount, beforeRelease, 'BFCache pagehide must not release');
        assert.equal(await owner.evaluate(() => !!window.__receiptReleaseKeepalive), false, 'BFCache must not schedule a keepalive release');
        await owner.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
        await owner.waitForFunction(() => window.__receiptReleaseKeepalive === true);
        await review(member).getByText(copy.reviewLease.editing, { exact: true }).waitFor({ timeout: 20_000 });
        assert.equal(releaseCount, beforeRelease + 1, 'Clean pagehide sends one release');
        assert.equal(lease.caller, 'member');
        assert.equal(state.data.reviewedTotal, '8.80');
        assert.deepEqual(errors, []);
        console.log('PASS saved review handoff between isolated household member browsers');
    } finally { await Promise.all([owner.close(), member.close()]); }
}
