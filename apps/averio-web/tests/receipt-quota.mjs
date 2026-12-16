import assert from 'node:assert/strict';

export async function verifyFailedReceiptQuota(browser, url) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15000);
    await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
    let failed = false, capabilitiesReads = 0;
    await page.route('**/api/v1/**', route => {
        const path = new URL(route.request().url()).pathname;
        const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (path.endsWith('/receipt-scans/capabilities')) {
            capabilitiesReads++;
            return json({ enabled: true, monthlyLimit: 1, monthlyUsed: failed ? 0 : 1, maxUploadBytes: 10485760,
                resetsAt: '2027-01-01T00:00:00Z', postedImageRetentionDays: 0 });
        }
        if (path.endsWith('/receipt-scans')) return json([{
            id: 'quota-scan', status: failed ? 'Failed' : 'Processing', version: 'v1', attempts: failed ? 3 : 1,
            createdAt: new Date().toISOString(), expiresAt: '2027-01-01T00:00:00Z',
            draft: null, failureCode: failed ? 'provider_unavailable' : null, imageAvailable: false,
        }]);
        return json([]);
    });
    try {
        await page.goto(url);
        await page.getByRole('button', { name: 'Scan receipt', exact: true }).click();
        await page.locator('#receipt-upload-panel').getByText('Household scans this month: 1 / 1', { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: 'Choose image', exact: true }).isDisabled(), true);
        const readsBeforeFailure = capabilitiesReads;
        failed = true;
        // Wait for the existing inbox poll; do not click Refresh or reload.
        await page.locator('#receipt-upload-panel').getByText('Household scans this month: 0 / 1', { exact: true }).waitFor();
        assert.ok(capabilitiesReads > readsBeforeFailure, 'Terminal status refreshes quota automatically.');
        assert.equal(await page.getByRole('button', { name: 'Choose image', exact: true }).isEnabled(), true,
            'A failed last scan restores the ability to select a replacement.');
    } finally { await page.close(); }
}

export async function verifyUnlimitedReceiptQuota(browser, url, copies) {
    for (const language of ['en', 'de', 'hu']) for (const width of [375, 1100]) {
        const copy = copies['receipts' + language.toUpperCase()];
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(15000);
        await page.addInitScript(language => localStorage.setItem('i18nextLng', language), language);
        let limit = null;
        const used = 100001;
        await page.route('**/api/v1/**', route => {
            const pathname = new URL(route.request().url()).pathname;
            const body = pathname.endsWith('/receipt-scans/capabilities')
                ? { enabled: true, monthlyLimit: limit, monthlyUsed: used, maxUploadBytes: 10485760,
                    resetsAt: '2027-01-01T00:00:00Z', postedImageRetentionDays: 0 }
                : [];
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        });
        try {
            await page.goto(url);
            await page.getByRole('button', { name: copy.capture, exact: true }).click();
            const panel = page.locator('#receipt-upload-panel');
            const unlimitedText = copy.quotaUnlimited.replace('{{used}}', String(used));
            await panel.getByText(unlimitedText, { exact: true }).waitFor();
            assert.equal(await panel.getByRole('button', { name: copy.chooseFile, exact: true }).isEnabled(), true,
                'Unlimited is not exhausted even beyond the old paid scan count.');
            limit = 10;
            await page.getByRole('button', { name: copy.refresh, exact: true }).click();
            await panel.getByText(copy.quotaExhausted, { exact: true }).waitFor();
            assert.equal(await panel.getByRole('button', { name: copy.chooseFile, exact: true }).isDisabled(), true,
                'Downgrade applies Free quota to existing monthly usage.');
        } finally { await page.close(); }
    }
}
